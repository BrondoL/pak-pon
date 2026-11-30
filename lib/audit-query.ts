import { parseYmd } from './date';
import { wibDate } from './attendance';

export const AUDIT_PAGE_SIZE = 50;

export type AuditAction = 'insert' | 'update' | 'delete';
export type AuditTable = 'transactions' | 'transaction_items';

export type AuditFilters = {
  from: string;
  to: string;
  fromIso: string;
  toIso: string;
  actor: string | null;
  action: AuditAction | null;
  table: AuditTable | null;
  transactionId: string | null;
  page: number;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** Default: 7 hari terakhir (inklusif hari ini), waktu WIB. */
export function parseAuditFilters(
  input: Record<string, string | string[] | undefined>,
): AuditFilters {
  const today = wibDate(new Date());
  const sevenDaysAgo = wibDate(new Date(Date.now() - 6 * 24 * 3600 * 1000));

  const from = parseYmd(first(input.from) ?? '') ?? sevenDaysAgo;
  const to = parseYmd(first(input.to) ?? '') ?? today;
  const fromIso = new Date(`${from}T00:00:00+07:00`).toISOString();
  const toIso = new Date(new Date(`${to}T00:00:00+07:00`).getTime() + 24 * 3600 * 1000).toISOString();

  const actorRaw = (first(input.actor) ?? '').trim();
  const actionRaw = first(input.action);
  const tableRaw = first(input.table);
  const txRaw = (first(input.tx) ?? '').trim();
  const pageRaw = Number(first(input.page) ?? '1');

  return {
    from,
    to,
    fromIso,
    toIso,
    actor: actorRaw ? actorRaw.slice(0, 80) : null,
    action:
      actionRaw === 'insert' || actionRaw === 'update' || actionRaw === 'delete'
        ? actionRaw
        : null,
    table:
      tableRaw === 'transactions' || tableRaw === 'transaction_items'
        ? tableRaw
        : null,
    transactionId: UUID_RE.test(txRaw) ? txRaw : null,
    page: Number.isFinite(pageRaw) ? Math.min(Math.max(Math.trunc(pageRaw), 1), 10_000) : 1,
  };
}

export function auditSearchParams(filters: AuditFilters): URLSearchParams {
  const params = new URLSearchParams();
  params.set('from', filters.from);
  params.set('to', filters.to);
  if (filters.actor) params.set('actor', filters.actor);
  if (filters.action) params.set('action', filters.action);
  if (filters.table) params.set('table', filters.table);
  if (filters.transactionId) params.set('tx', filters.transactionId);
  return params;
}
