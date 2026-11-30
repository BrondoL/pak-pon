import { NextResponse, type NextRequest } from 'next/server';
import { getSupabaseServer } from '@/lib/supabase/server';
import { guard } from '@/lib/auth/session';
import { newEvent, tagStatus } from '@/lib/logger';
import {
  computeAttendanceStatus,
  haversineMeters,
  isWithinAttendanceRadius,
  isValidLatitude,
  isValidLongitude,
  wibDate,
} from '@/lib/attendance';

const STORAGE_BUCKET = 'attendance';
const MAX_PHOTO_BYTES = 2 * 1024 * 1024;

type AttendanceSettingsRow = {
  shift_start: string;
  tolerance_minutes: number;
  work_days: number[];
  latitude: number | null;
  longitude: number | null;
  radius_m: number;
};

export async function POST(request: NextRequest) {
  const evt = newEvent('POST /api/attendance/check-in');
  try {
    const supabase = await getSupabaseServer();
    const g = await guard(evt, 'attendance.use');
    if (!g.ok) return g.response;
    const actor = g.actor;

    const form = await request.formData();
    const photo = form.get('photo');
    if (!(photo instanceof File)) {
      tagStatus(evt, 400);
      evt.set('reject_reason', 'photo_missing');
      return NextResponse.json({ error: 'photo_missing' }, { status: 400 });
    }
    if (!photo.type.startsWith('image/')) {
      tagStatus(evt, 400);
      evt.set('reject_reason', 'not_an_image');
      return NextResponse.json({ error: 'not_an_image' }, { status: 400 });
    }
    if (photo.size <= 0 || photo.size > MAX_PHOTO_BYTES) {
      tagStatus(evt, 400);
      evt.merge({ reject_reason: 'photo_size_invalid', photo_bytes: photo.size });
      return NextResponse.json({ error: 'photo_size_invalid' }, { status: 400 });
    }

    const latitude = Number(form.get('latitude'));
    const longitude = Number(form.get('longitude'));
    const accuracyRaw = form.get('accuracy');
    const accuracy =
      typeof accuracyRaw === 'string' && accuracyRaw.trim() !== ''
        ? Number(accuracyRaw)
        : null;

    if (!isValidLatitude(latitude) || !isValidLongitude(longitude)) {
      tagStatus(evt, 400);
      evt.set('reject_reason', 'invalid_coordinates');
      return NextResponse.json({ error: 'invalid_coordinates' }, { status: 400 });
    }
    if (accuracy !== null && (!Number.isFinite(accuracy) || accuracy < 0)) {
      tagStatus(evt, 400);
      evt.set('reject_reason', 'invalid_accuracy');
      return NextResponse.json({ error: 'invalid_accuracy' }, { status: 400 });
    }

    const { data: settingsData, error: settingsError } = await supabase
      .from('attendance_settings')
      .select('shift_start, tolerance_minutes, work_days, latitude, longitude, radius_m')
      .eq('id', 1)
      .single();
    const settings = settingsData as AttendanceSettingsRow | null;

    if (settingsError || !settings) {
      tagStatus(evt, 500);
      evt.set('reject_reason', 'settings_unavailable').error(settingsError);
      return NextResponse.json({ error: 'settings_unavailable' }, { status: 500 });
    }
    if (settings.latitude === null || settings.longitude === null) {
      tagStatus(evt, 409);
      evt.set('reject_reason', 'location_not_configured');
      return NextResponse.json({ error: 'location_not_configured' }, { status: 409 });
    }

    const now = new Date();
    const late = computeAttendanceStatus({
      shiftStart: settings.shift_start,
      toleranceMinutes: settings.tolerance_minutes,
      checkInAt: now,
      workDays: settings.work_days,
    });

    const { data: existing, error: existingError } = await supabase
      .from('attendance_records')
      .select('*')
      .eq('user_id', actor.userId)
      .eq('attendance_date', late.date)
      .maybeSingle();
    if (existingError) {
      tagStatus(evt, 500);
      evt.error(existingError);
      return NextResponse.json({ error: existingError.message }, { status: 500 });
    }
    if (existing) {
      tagStatus(evt, 409);
      evt.set('reject_reason', 'already_checked_in');
      return NextResponse.json({ error: 'already_checked_in', record: existing }, { status: 409 });
    }

    const distanceM = haversineMeters(
      settings.latitude,
      settings.longitude,
      latitude,
      longitude,
    );
    const withinRadius = isWithinAttendanceRadius({
      distanceM,
      accuracyM: accuracy,
      radiusM: settings.radius_m,
    });

    evt.merge({
      attendance_date: late.date,
      distance_m: Math.round(distanceM),
      accuracy_m: accuracy,
      is_late: late.isLate,
      late_minutes: late.lateMinutes,
      needs_review: (accuracy ?? 0) > 100,
      within_radius: withinRadius,
    });

    if (!withinRadius) {
      tagStatus(evt, 422);
      evt.set('reject_reason', 'outside_radius');
      return NextResponse.json(
        {
          error: 'outside_radius',
          distance_m: Math.round(distanceM),
          accuracy_m: accuracy,
          radius_m: settings.radius_m,
        },
        { status: 422 },
      );
    }

    const storagePath = `${actor.userId}/${late.date}.jpg`;
    const imageBuffer = await photo.arrayBuffer();
    const { error: uploadError } = await supabase.storage
      .from(STORAGE_BUCKET)
      .upload(storagePath, imageBuffer, {
        contentType: 'image/jpeg',
        upsert: true,
      });
    if (uploadError) {
      tagStatus(evt, 500);
      evt.set('reject_reason', 'upload_failed').error(uploadError);
      return NextResponse.json(
        { error: 'upload_failed', details: uploadError.message },
        { status: 500 },
      );
    }

    const { data: record, error: insertError } = await supabase
      .from('attendance_records')
      .insert({
        user_id: actor.userId,
        attendance_date: late.date,
        check_in_at: now.toISOString(),
        latitude,
        longitude,
        accuracy_m: accuracy,
        distance_m: Math.round(distanceM * 10) / 10,
        photo_path: storagePath,
        is_late: late.isLate,
        minutes_after_start: late.minutesAfterStart,
        late_minutes: late.lateMinutes,
        needs_review: (accuracy ?? 0) > 100,
        shift_start_snapshot: settings.shift_start,
        tolerance_minutes_snapshot: settings.tolerance_minutes,
        source: 'self',
      })
      .select('*')
      .single();

    if (insertError) {
      await supabase.storage.from(STORAGE_BUCKET).remove([storagePath]);
      if (insertError.code === '23505') {
        tagStatus(evt, 409);
        evt.set('reject_reason', 'already_checked_in');
        return NextResponse.json({ error: 'already_checked_in' }, { status: 409 });
      }
      tagStatus(evt, 500);
      evt.error(insertError);
      return NextResponse.json({ error: insertError.message }, { status: 500 });
    }

    tagStatus(evt, 201);
    return NextResponse.json({
      record,
      within_tolerance_warning: late.withinToleranceWarning,
      today: wibDate(now),
    }, { status: 201 });
  } catch (err) {
    tagStatus(evt, 500);
    evt.error(err);
    throw err;
  } finally {
    evt.emit();
  }
}
