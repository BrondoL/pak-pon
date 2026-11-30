import { NextResponse, type NextRequest } from 'next/server';
import { getSupabaseServer } from '@/lib/supabase/server';
import { guard } from '@/lib/auth/session';
import { newEvent, tagStatus } from '@/lib/logger';
import { AUDIT_PAGE_SIZE, parseAuditFilters } from '@/lib/audit-query';

export async function GET(request: NextRequest) {
  const evt = newEvent('GET /api/audit');
  try {
    const supabase = await getSupabaseServer();
    const g = await guard(evt, 'audit.view');
    if (!g.ok) return g.response;

    const filters = parseAuditFilters(Object.fromEntries(request.nextUrl.searchParams));
    let query = supabase
      .from('audit_log')
      .select('*', { count: 'exact' })
      .gte('occurred_at', filters.fromIso)
      .lt('occurred_at', filters.toIso)
      .order('occurred_at', { ascending: false });

    if (filters.actor) query = query.ilike('actor_name', `%${filters.actor}%`);
    if (filters.action) query = query.eq('action', filters.action);
    if (filters.table) query = query.eq('table_name', filters.table);
    if (filters.transactionId) query = query.eq('transaction_id', filters.transactionId);

    const offset = (filters.page - 1) * AUDIT_PAGE_SIZE;
    const { data, count, error } = await query.range(offset, offset + AUDIT_PAGE_SIZE - 1);

    if (error) {
      tagStatus(evt, 500);
      evt.error(error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    evt.merge({
      total: count ?? 0,
      page: filters.page,
      returned: data?.length ?? 0,
      has_actor_filter: Boolean(filters.actor),
      action: filters.action,
    });
    tagStatus(evt, 200);
    return NextResponse.json({
      events: data ?? [],
      total: count ?? 0,
      page: filters.page,
      page_size: AUDIT_PAGE_SIZE,
    });
  } catch (err) {
    tagStatus(evt, 500);
    evt.error(err);
    throw err;
  } finally {
    evt.emit();
  }
}
