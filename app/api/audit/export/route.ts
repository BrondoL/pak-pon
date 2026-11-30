import { NextResponse, type NextRequest } from 'next/server';
import { getSupabaseServer } from '@/lib/supabase/server';
import { guard } from '@/lib/auth/session';
import { newEvent, tagStatus } from '@/lib/logger';
import { parseAuditFilters } from '@/lib/audit-query';
import { toCsv } from '@/lib/audit-csv';

const CHUNK = 1000;

export async function GET(request: NextRequest) {
  const evt = newEvent('GET /api/audit/export');
  try {
    const supabase = await getSupabaseServer();
    const g = await guard(evt, 'audit.view');
    if (!g.ok) return g.response;

    const filters = parseAuditFilters(Object.fromEntries(request.nextUrl.searchParams));

    function buildQuery() {
      let query = supabase
        .from('audit_log')
        .select('*')
        .gte('occurred_at', filters.fromIso)
        .lt('occurred_at', filters.toIso)
        .order('occurred_at', { ascending: true });

      if (filters.actor) query = query.ilike('actor_name', `%${filters.actor}%`);
      if (filters.action) query = query.eq('action', filters.action);
      if (filters.table) query = query.eq('table_name', filters.table);
      if (filters.transactionId) query = query.eq('transaction_id', filters.transactionId);
      return query;
    }

    const rows: Array<Record<string, unknown>> = [];
    let offset = 0;
    for (;;) {
      const { data, error } = await buildQuery().range(offset, offset + CHUNK - 1);
      if (error) {
        tagStatus(evt, 500);
        evt.error(error);
        return NextResponse.json({ error: error.message }, { status: 500 });
      }
      if (!data || data.length === 0) break;
      rows.push(...data);
      if (data.length < CHUNK) break;
      offset += CHUNK;
    }

    const csv = toCsv(
      rows.map((row) => ({
        occurred_at: row.occurred_at
          ? new Date(String(row.occurred_at)).toLocaleString('id-ID', {
              timeZone: 'Asia/Jakarta',
              dateStyle: 'medium',
              timeStyle: 'medium',
            })
          : '',
        actor_name: row.actor_name,
        actor_user_id: row.actor_user_id,
        action: row.action,
        table_name: row.table_name,
        transaction_id: row.transaction_id,
        row_pk: row.row_pk,
        changed_fields: Array.isArray(row.changed_fields)
          ? row.changed_fields.join(' | ')
          : row.changed_fields,
        before: row.before,
        after: row.after,
      })),
      [
        { key: 'occurred_at', label: 'Waktu WIB' },
        { key: 'actor_name', label: 'Pelaku' },
        { key: 'actor_user_id', label: 'User ID' },
        { key: 'action', label: 'Aksi' },
        { key: 'table_name', label: 'Tabel' },
        { key: 'transaction_id', label: 'Transaksi' },
        { key: 'row_pk', label: 'Row ID' },
        { key: 'changed_fields', label: 'Field berubah' },
        { key: 'before', label: 'Sebelum' },
        { key: 'after', label: 'Sesudah' },
      ],
    );

    evt.merge({ rows: rows.length, from: filters.from, to: filters.to });
    tagStatus(evt, 200);
    return new NextResponse(`\uFEFF${csv}`, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="audit-log-${filters.from}-${filters.to}.csv"`,
      },
    });
  } catch (err) {
    tagStatus(evt, 500);
    evt.error(err);
    throw err;
  } finally {
    evt.emit();
  }
}
