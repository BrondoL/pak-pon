import { NextResponse, type NextRequest } from 'next/server';
import { getSupabaseServer } from '@/lib/supabase/server';
import { guard } from '@/lib/auth/session';
import { newEvent, tagStatus } from '@/lib/logger';
import { parseAuditEventFilters } from '@/lib/audit-events';
import { fetchAuditEventsPage } from '@/lib/audit-events-server';

export async function GET(request: NextRequest) {
  const evt = newEvent('GET /api/audit/events');
  try {
    const supabase = await getSupabaseServer();
    const g = await guard(evt, 'audit.view');
    if (!g.ok) return g.response;

    const searchParams = Object.fromEntries(request.nextUrl.searchParams);
    const filters = parseAuditEventFilters(searchParams);
    const includeRaw = searchParams.include_raw === '1';
    const result = await fetchAuditEventsPage(supabase, filters, { includeRaw });

    evt.merge({
      from: filters.from,
      to: filters.to,
      kind: filters.kind,
      has_actor: Boolean(filters.actor),
      has_search: Boolean(filters.q),
      total_groups: result.total,
      returned: result.events.length,
      rows_scanned: result.rows_scanned,
      truncated: result.truncated,
    });
    tagStatus(evt, 200);
    return NextResponse.json(result);
  } catch (err) {
    tagStatus(evt, 500);
    evt.error(err);
    throw err;
  } finally {
    evt.emit();
  }
}
