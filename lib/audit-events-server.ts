import type { SupabaseServerClient } from './supabase/server';
import {
  AUDIT_EVENT_PAGE_SIZE,
  groupAuditEvents,
  matchesKind,
  matchesSearch,
  type AuditEvent,
  type AuditEventFilters,
  type AuditRawRow,
  type AuditTransactionMeta,
} from './audit-events';

const CHUNK = 1000;
const MAX_ROWS = 5000;
const MAX_TRANSACTION_ROWS = 500;

export type AuditEventSummary = {
  items_deleted: number;
  transactions_deleted: number;
  transactions_purged: number;
  transactions_updated: number;
  transactions_created: number;
  payments_changed: number;
};

export type AuditEventPayload = Omit<AuditEvent, 'raw'> & { raw?: AuditRawRow[] };

type TransactionRow = { id: string } & AuditTransactionMeta;

async function fetchTransactionMeta(
  supabase: SupabaseServerClient,
  ids: string[],
): Promise<Map<string, AuditTransactionMeta>> {
  const map = new Map<string, AuditTransactionMeta>();
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    const { data, error } = await supabase
      .from('transactions')
      .select('id, daily_seq, customer_name, table_no, handwritten_total, is_takeaway')
      .in('id', chunk);
    if (error) throw error;
    for (const row of (data ?? []) as TransactionRow[]) {
      map.set(row.id, {
        daily_seq: row.daily_seq,
        customer_name: row.customer_name,
        table_no: row.table_no,
        handwritten_total: row.handwritten_total,
        is_takeaway: row.is_takeaway,
      });
    }
  }
  return map;
}

/**
 * Riwayat satu transaksi untuk section collapsible di detail transaksi.
 * Tidak memakai filter tanggal global: semua baris transaksi ini ikut,
 * berapa pun umurnya selama masih dalam retensi 45 hari.
 */
export async function fetchAuditEventsForTransaction(
  supabase: SupabaseServerClient,
  transactionId: string,
): Promise<AuditEventPayload[]> {
  const { data, error } = await supabase
    .from('audit_log')
    .select('*')
    .eq('transaction_id', transactionId)
    .order('occurred_at', { ascending: true })
    .order('id', { ascending: true })
    .limit(MAX_TRANSACTION_ROWS);
  if (error) throw error;

  const rows = (data ?? []) as AuditRawRow[];
  if (rows.length === 0) return [];

  const txMeta = await fetchTransactionMeta(supabase, [transactionId]);
  return groupAuditEvents(rows, txMeta).map(({ raw: _raw, ...event }) => event);
}

export async function fetchAuditEventsPage(
  supabase: SupabaseServerClient,
  filters: AuditEventFilters,
  options: { pageSize?: number; includeRaw?: boolean } = {},
): Promise<{
  events: AuditEventPayload[];
  total: number;
  page: number;
  page_size: number;
  summary: AuditEventSummary;
  truncated: boolean;
  rows_scanned: number;
}> {
  const pageSize = options.pageSize ?? AUDIT_EVENT_PAGE_SIZE;
  const includeRaw = options.includeRaw ?? false;
  const rows: AuditRawRow[] = [];
  let offset = 0;
  let truncated = false;

  for (;;) {
    let query = supabase
      .from('audit_log')
      .select('*')
      .gte('occurred_at', filters.fromIso)
      .lt('occurred_at', filters.toIso)
      .order('occurred_at', { ascending: true })
      .order('id', { ascending: true });

    if (filters.actor) query = query.ilike('actor_name', `%${filters.actor}%`);

    const { data, error } = await query.range(offset, offset + CHUNK - 1);
    if (error) throw error;
    if (!data || data.length === 0) break;
    rows.push(...(data as AuditRawRow[]));
    if (data.length < CHUNK) break;
    offset += CHUNK;
    if (rows.length >= MAX_ROWS) {
      truncated = true;
      break;
    }
  }

  const txIds = Array.from(
    new Set(rows.map((r) => r.transaction_id).filter((id): id is string => Boolean(id))),
  );
  const txMeta = await fetchTransactionMeta(supabase, txIds);
  let events = groupAuditEvents(rows, txMeta);

  if (filters.kind !== 'all') {
    events = events.filter((event) => matchesKind(event, filters.kind));
  }
  const search = filters.q;
  if (search) {
    events = events.filter((event) => matchesSearch(event, search));
  }

  const summary: AuditEventSummary = {
    items_deleted: events.reduce(
      (n, e) => n + e.items.filter((i) => i.kind === 'item_deleted').length,
      0,
    ),
    transactions_deleted: events.filter((e) => e.kinds.includes('transaction_deleted')).length,
    transactions_purged: events.filter((e) => e.kinds.includes('transaction_purged')).length,
    transactions_updated: events.filter(
      (e) => e.kinds.includes('transaction_updated') || e.kinds.includes('item_updated'),
    ).length,
    transactions_created: events.filter((e) => e.kinds.includes('transaction_created')).length,
    payments_changed: events.filter(
      (e) => e.kinds.includes('transaction_paid') || e.kinds.includes('transaction_unpaid'),
    ).length,
  };

  const total = events.length;
  const start = (filters.page - 1) * pageSize;
  const pageEvents = events.slice(start, start + pageSize).map((event) => {
    if (includeRaw) return event;
    const { raw: _raw, ...rest } = event;
    return rest;
  });

  return {
    events: pageEvents,
    total,
    page: filters.page,
    page_size: pageSize,
    summary,
    truncated,
    rows_scanned: rows.length,
  };
}
