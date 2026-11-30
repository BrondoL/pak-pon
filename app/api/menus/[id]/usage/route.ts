import { NextResponse, type NextRequest } from 'next/server';
import { getSupabaseServer } from '@/lib/supabase/server';
import { guard } from '@/lib/auth/session';
import { newEvent, tagStatus } from '@/lib/logger';

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const evt = newEvent('GET /api/menus/[id]/usage', { menu_id: id });
  try {
    const supabase = await getSupabaseServer();
    const g = await guard(evt, 'menu.view');
    if (!g.ok) return g.response;

    const { data: menu, error: menuError } = await supabase
      .from('menus')
      .select('id')
      .eq('id', id)
      .maybeSingle();
    if (menuError) {
      tagStatus(evt, 500);
      evt.error(menuError);
      return NextResponse.json({ error: menuError.message }, { status: 500 });
    }
    if (!menu) {
      tagStatus(evt, 404);
      return NextResponse.json({ error: 'not_found' }, { status: 404 });
    }

    const { count: confirmedItems, error: confirmedError } = await supabase
      .from('transaction_items')
      .select('id, transactions!inner(status, deleted_at)', { count: 'exact', head: true })
      .eq('menu_id', id)
      .eq('transactions.status', 'confirmed')
      .is('transactions.deleted_at', null);
    if (confirmedError) {
      tagStatus(evt, 500);
      evt.error(confirmedError);
      return NextResponse.json({ error: confirmedError.message }, { status: 500 });
    }

    const { data: draftRows, error: draftError } = await supabase
      .from('transaction_items')
      .select('transaction_id, transactions!inner(status, deleted_at)')
      .eq('menu_id', id)
      .eq('transactions.status', 'pending_review')
      .is('transactions.deleted_at', null);
    if (draftError) {
      tagStatus(evt, 500);
      evt.error(draftError);
      return NextResponse.json({ error: draftError.message }, { status: 500 });
    }

    const draftIds = new Set((draftRows ?? []).map((row) => row.transaction_id));
    evt.merge({
      confirmed_items: confirmedItems ?? 0,
      pending_draft_items: draftRows?.length ?? 0,
      pending_draft_transactions: draftIds.size,
    });
    tagStatus(evt, 200);
    return NextResponse.json({
      confirmed_items: confirmedItems ?? 0,
      pending_draft_items: draftRows?.length ?? 0,
      pending_draft_transactions: draftIds.size,
    });
  } catch (err) {
    tagStatus(evt, 500);
    evt.error(err);
    throw err;
  } finally {
    evt.emit();
  }
}
