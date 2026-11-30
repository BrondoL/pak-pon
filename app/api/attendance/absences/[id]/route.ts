import { NextResponse, type NextRequest } from 'next/server';
import { getSupabaseServer } from '@/lib/supabase/server';
import { guard } from '@/lib/auth/session';
import { newEvent, tagStatus } from '@/lib/logger';
import { ReviewSchema } from '../../_schemas';

const NOT_FOUND_CODE = 'PGRST116';

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const evt = newEvent('PATCH /api/attendance/absences/[id]', { absence_id: id });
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

    const { data: updated, error } = await supabase
      .from('attendance_absences')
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

    if (error) {
      if (error.code === NOT_FOUND_CODE) {
        tagStatus(evt, 409);
        evt.set('reject_reason', 'not_pending');
        return NextResponse.json({ error: 'not_pending' }, { status: 409 });
      }
      tagStatus(evt, 500);
      evt.error(error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    evt.merge({ status: parsed.data.status });
    tagStatus(evt, 200);
    return NextResponse.json({ absence: updated });
  } catch (err) {
    tagStatus(evt, 500);
    evt.error(err);
    throw err;
  } finally {
    evt.emit();
  }
}
