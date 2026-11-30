import { NextResponse, type NextRequest } from 'next/server';
import { getSupabaseServer } from '@/lib/supabase/server';
import { guard } from '@/lib/auth/session';
import { newEvent, tagStatus } from '@/lib/logger';
import { parseYmd } from '@/lib/date';
import { AbsenceCreateSchema } from '../_schemas';

export async function POST(request: NextRequest) {
  const evt = newEvent('POST /api/attendance/absences');
  try {
    const supabase = await getSupabaseServer();
    const g = await guard(evt, 'attendance.use');
    if (!g.ok) return g.response;

    const body = await request.json();
    const parsed = AbsenceCreateSchema.safeParse(body);
    if (!parsed.success) {
      tagStatus(evt, 400);
      evt.merge({ reject_reason: 'invalid_body', zod_issues: parsed.error.issues });
      return NextResponse.json(
        { error: 'invalid_body', details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const data = parsed.data;
    const start = parseYmd(data.start_date);
    const end = parseYmd(data.end_date);
    if (!start || !end) {
      tagStatus(evt, 400);
      evt.set('reject_reason', 'invalid_date');
      return NextResponse.json({ error: 'invalid_date' }, { status: 400 });
    }

    const { data: created, error } = await supabase
      .from('attendance_absences')
      .insert({
        user_id: g.actor.userId,
        start_date: start,
        end_date: end,
        type: data.type,
        reason: data.reason,
      })
      .select('*')
      .single();

    if (error) {
      tagStatus(evt, 500);
      evt.error(error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    evt.merge({ absence_id: created.id, type: data.type, start_date: start, end_date: end });
    tagStatus(evt, 201);
    return NextResponse.json({ absence: created }, { status: 201 });
  } catch (err) {
    tagStatus(evt, 500);
    evt.error(err);
    throw err;
  } finally {
    evt.emit();
  }
}
