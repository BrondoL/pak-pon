import { NextResponse, type NextRequest } from 'next/server';
import { getSupabaseServer } from '@/lib/supabase/server';
import { guard } from '@/lib/auth/session';
import { newEvent, tagStatus } from '@/lib/logger';
import { parseYmd } from '@/lib/date';
import { combineWibDateTime, wibDate } from '@/lib/attendance';
import { CorrectionCreateSchema } from '../_schemas';

export async function POST(request: NextRequest) {
  const evt = newEvent('POST /api/attendance/corrections');
  try {
    const supabase = await getSupabaseServer();
    const g = await guard(evt, 'attendance.use');
    if (!g.ok) return g.response;

    const body = await request.json();
    const parsed = CorrectionCreateSchema.safeParse(body);
    if (!parsed.success) {
      tagStatus(evt, 400);
      evt.merge({ reject_reason: 'invalid_body', zod_issues: parsed.error.issues });
      return NextResponse.json(
        { error: 'invalid_body', details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const data = parsed.data;
    const date = parseYmd(data.attendance_date);
    if (!date) {
      tagStatus(evt, 400);
      evt.set('reject_reason', 'invalid_date');
      return NextResponse.json({ error: 'invalid_date' }, { status: 400 });
    }
    if (date > wibDate(new Date())) {
      tagStatus(evt, 400);
      evt.set('reject_reason', 'future_date');
      return NextResponse.json({ error: 'future_date' }, { status: 400 });
    }

    const { data: pending } = await supabase
      .from('attendance_corrections')
      .select('id')
      .eq('user_id', g.actor.userId)
      .eq('attendance_date', date)
      .eq('status', 'pending')
      .maybeSingle();
    if (pending) {
      tagStatus(evt, 409);
      evt.set('reject_reason', 'correction_pending');
      return NextResponse.json({ error: 'correction_pending' }, { status: 409 });
    }

    const checkInAt = combineWibDateTime(date, data.check_in_time);
    const { data: created, error } = await supabase
      .from('attendance_corrections')
      .insert({
        user_id: g.actor.userId,
        attendance_date: date,
        requested_check_in_at: checkInAt.toISOString(),
        reason: data.reason,
      })
      .select('*')
      .single();

    if (error) {
      tagStatus(evt, 500);
      evt.error(error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    evt.merge({ correction_id: created.id, attendance_date: date });
    tagStatus(evt, 201);
    return NextResponse.json({ correction: created }, { status: 201 });
  } catch (err) {
    tagStatus(evt, 500);
    evt.error(err);
    throw err;
  } finally {
    evt.emit();
  }
}
