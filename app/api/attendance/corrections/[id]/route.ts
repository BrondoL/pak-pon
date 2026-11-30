import { NextResponse, type NextRequest } from 'next/server';
import { getSupabaseServer } from '@/lib/supabase/server';
import { guard } from '@/lib/auth/session';
import { newEvent, tagStatus } from '@/lib/logger';
import { computeAttendanceStatus } from '@/lib/attendance';
import { ReviewSchema } from '../../_schemas';

const NOT_FOUND_CODE = 'PGRST116';

type Settings = {
  shift_start: string;
  tolerance_minutes: number;
  work_days: number[];
  latitude: number | null;
  longitude: number | null;
};

type Correction = {
  id: string;
  user_id: string;
  attendance_date: string;
  requested_check_in_at: string;
  status: 'pending' | 'approved' | 'rejected';
};

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const evt = newEvent('PATCH /api/attendance/corrections/[id]', { correction_id: id });
  try {
    const supabase = await getSupabaseServer();
    const g = await guard(evt, 'attendance.manage');
    if (!g.ok) return g.response;

    const body = await request.json();
    const parsed = ReviewSchema.safeParse(body);
    if (!parsed.success) {
      tagStatus(evt, 400);
      evt.merge({ reject_reason: 'invalid_body', zod_issues: parsed.error.issues });
      return NextResponse.json(
        { error: 'invalid_body', details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const { data: correctionData, error: readError } = await supabase
      .from('attendance_corrections')
      .select('id, user_id, attendance_date, requested_check_in_at, status')
      .eq('id', id)
      .single();
    const correction = correctionData as Correction | null;
    if (readError) {
      if (readError.code === NOT_FOUND_CODE) {
        tagStatus(evt, 404);
        return NextResponse.json({ error: 'not_found' }, { status: 404 });
      }
      tagStatus(evt, 500);
      evt.error(readError);
      return NextResponse.json({ error: readError.message }, { status: 500 });
    }
    if (!correction || correction.status !== 'pending') {
      tagStatus(evt, 409);
      evt.set('reject_reason', 'not_pending');
      return NextResponse.json({ error: 'not_pending' }, { status: 409 });
    }

    if (parsed.data.status === 'approved') {
      const { data: settingsData, error: settingsError } = await supabase
        .from('attendance_settings')
        .select('shift_start, tolerance_minutes, work_days, latitude, longitude')
        .eq('id', 1)
        .single();
      const settings = settingsData as Settings | null;
      if (settingsError || !settings) {
        tagStatus(evt, 500);
        evt.error(settingsError);
        return NextResponse.json({ error: 'settings_unavailable' }, { status: 500 });
      }

      const late = computeAttendanceStatus({
        shiftStart: settings.shift_start,
        toleranceMinutes: settings.tolerance_minutes,
        checkInAt: new Date(correction.requested_check_in_at),
        workDays: settings.work_days,
      });

      const { data: existing } = await supabase
        .from('attendance_records')
        .select('id, photo_path, latitude, longitude, distance_m, accuracy_m')
        .eq('user_id', correction.user_id)
        .eq('attendance_date', correction.attendance_date)
        .maybeSingle();

      if (existing) {
        const { error: updateRecordError } = await supabase
          .from('attendance_records')
          .update({
            check_in_at: correction.requested_check_in_at,
            is_late: late.isLate,
            minutes_after_start: late.minutesAfterStart,
            late_minutes: late.lateMinutes,
            shift_start_snapshot: settings.shift_start,
            tolerance_minutes_snapshot: settings.tolerance_minutes,
            source: 'correction',
            correction_id: correction.id,
          })
          .eq('id', existing.id);
        if (updateRecordError) {
          tagStatus(evt, 500);
          evt.error(updateRecordError);
          return NextResponse.json({ error: updateRecordError.message }, { status: 500 });
        }
      } else {
        if (settings.latitude === null || settings.longitude === null) {
          tagStatus(evt, 409);
          evt.set('reject_reason', 'location_not_configured');
          return NextResponse.json({ error: 'location_not_configured' }, { status: 409 });
        }
        const { error: insertRecordError } = await supabase
          .from('attendance_records')
          .insert({
            user_id: correction.user_id,
            attendance_date: correction.attendance_date,
            check_in_at: correction.requested_check_in_at,
            latitude: settings.latitude,
            longitude: settings.longitude,
            accuracy_m: null,
            distance_m: 0,
            photo_path: null,
            is_late: late.isLate,
            minutes_after_start: late.minutesAfterStart,
            late_minutes: late.lateMinutes,
            needs_review: false,
            shift_start_snapshot: settings.shift_start,
            tolerance_minutes_snapshot: settings.tolerance_minutes,
            source: 'correction',
            correction_id: correction.id,
          });
        if (insertRecordError) {
          tagStatus(evt, 500);
          evt.error(insertRecordError);
          return NextResponse.json({ error: insertRecordError.message }, { status: 500 });
        }
      }
      evt.merge({ user_id: correction.user_id, is_late: late.isLate, late_minutes: late.lateMinutes });
    }

    const { data: updated, error: updateError } = await supabase
      .from('attendance_corrections')
      .update({
        status: parsed.data.status,
        reviewed_by: g.actor.userId,
        reviewed_at: new Date().toISOString(),
        review_note: parsed.data.review_note ?? null,
      })
      .eq('id', id)
      .eq('status', 'pending')
      .select('*')
      .single();

    if (updateError) {
      tagStatus(evt, updateError.code === NOT_FOUND_CODE ? 409 : 500);
      evt.error(updateError);
      return NextResponse.json(
        { error: updateError.code === NOT_FOUND_CODE ? 'not_pending' : updateError.message },
        { status: updateError.code === NOT_FOUND_CODE ? 409 : 500 },
      );
    }

    tagStatus(evt, 200);
    return NextResponse.json({ correction: updated });
  } catch (err) {
    tagStatus(evt, 500);
    evt.error(err);
    throw err;
  } finally {
    evt.emit();
  }
}
