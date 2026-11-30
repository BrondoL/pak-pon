import { NextResponse, type NextRequest } from 'next/server';
import { getSupabaseServer } from '@/lib/supabase/server';
import { guard } from '@/lib/auth/session';
import { newEvent, tagStatus } from '@/lib/logger';
import { AttendanceSettingsSchema } from '../_schemas';

export async function GET() {
  const evt = newEvent('GET /api/attendance/settings');
  try {
    const supabase = await getSupabaseServer();
    const g = await guard(evt, 'attendance.manage');
    if (!g.ok) return g.response;

    const { data, error } = await supabase
      .from('attendance_settings')
      .select('*')
      .eq('id', 1)
      .single();
    if (error) {
      tagStatus(evt, 500);
      evt.error(error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    tagStatus(evt, 200);
    return NextResponse.json({ settings: data });
  } catch (err) {
    tagStatus(evt, 500);
    evt.error(err);
    throw err;
  } finally {
    evt.emit();
  }
}

export async function PATCH(request: NextRequest) {
  const evt = newEvent('PATCH /api/attendance/settings');
  try {
    const supabase = await getSupabaseServer();
    const g = await guard(evt, 'attendance.manage');
    if (!g.ok) return g.response;

    const body = await request.json();
    const parsed = AttendanceSettingsSchema.safeParse(body);
    if (!parsed.success) {
      tagStatus(evt, 400);
      evt.merge({ reject_reason: 'invalid_body', zod_issues: parsed.error.issues });
      return NextResponse.json(
        { error: 'invalid_body', details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const { data, error } = await supabase
      .from('attendance_settings')
      .update({
        shift_start: parsed.data.shift_start,
        tolerance_minutes: parsed.data.tolerance_minutes,
        work_days: parsed.data.work_days,
        latitude: parsed.data.latitude,
        longitude: parsed.data.longitude,
        radius_m: parsed.data.radius_m,
        updated_by: g.actor.userId,
      })
      .eq('id', 1)
      .select('*')
      .single();

    if (error) {
      tagStatus(evt, 500);
      evt.error(error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    evt.merge({
      shift_start: parsed.data.shift_start,
      tolerance_minutes: parsed.data.tolerance_minutes,
      work_days: parsed.data.work_days.length,
      radius_m: parsed.data.radius_m,
      has_location: parsed.data.latitude !== null && parsed.data.longitude !== null,
    });
    tagStatus(evt, 200);
    return NextResponse.json({ settings: data });
  } catch (err) {
    tagStatus(evt, 500);
    evt.error(err);
    throw err;
  } finally {
    evt.emit();
  }
}
