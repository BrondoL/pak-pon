import { parseYmd } from './date';
import { wibDate } from './attendance';

export type AuditRawRow = {
  id: number;
  occurred_at: string;
  actor_user_id: string | null;
  actor_name: string;
  action: 'insert' | 'update' | 'delete';
  table_name: string;
  row_pk: string;
  transaction_id: string | null;
  before: unknown;
  after: unknown;
  changed_fields: string[] | null;
};

export type AuditEventKind =
  | 'transaction_created'
  | 'transaction_confirmed'
  | 'transaction_updated'
  | 'transaction_deleted'
  | 'transaction_purged'
  | 'transaction_restored'
  | 'transaction_paid'
  | 'transaction_unpaid'
  | 'item_added'
  | 'item_updated'
  | 'item_deleted';

export type AuditItemChange = {
  kind: 'item_added' | 'item_updated' | 'item_deleted';
  menuName: string;
  menuNameBefore: string | null;
  menuNameAfter: string | null;
  qtyBefore: number | null;
  qtyAfter: number | null;
  unitPrice: number | null;
  unitPriceBefore: number | null;
  unitPriceAfter: number | null;
  notesBefore: string | null;
  notesAfter: string | null;
  chips: string[];
  changedFields: string[];
};

export type AuditFieldChange = {
  field: string;
  label: string;
  before: unknown;
  after: unknown;
};

export type AuditEvent = {
  id: string;
  occurred_at: string;
  actor_user_id: string | null;
  actor_name: string;
  transaction_id: string | null;
  transaction_label: string;
  customer_name: string | null;
  table_no: string | null;
  total: number | null;
  is_takeaway: boolean | null;
  kinds: AuditEventKind[];
  summary: string;
  items: AuditItemChange[];
  fields: AuditFieldChange[];
  raw: AuditRawRow[];
};

export type AuditEventKindFilter =
  | 'all'
  | 'created'
  | 'updated'
  | 'paid'
  | 'item_deleted'
  | 'transaction_deleted'
  | 'transaction_purged';

export type AuditTransactionMeta = {
  daily_seq: number | null;
  customer_name: string | null;
  table_no: string | null;
  handwritten_total: number | null;
  is_takeaway: boolean | null;
};

export type AuditEventFilters = {
  from: string;
  to: string;
  fromIso: string;
  toIso: string;
  actor: string | null;
  kind: AuditEventKindFilter;
  q: string | null;
  page: number;
};

export const AUDIT_EVENT_PAGE_SIZE = 20;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function objectOrNull(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function numberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function chipsOf(item: Record<string, unknown> | null): string[] {
  const raw = item?.applied_chips;
  if (!Array.isArray(raw)) return [];
  return raw
    .map((chip) => (objectOrNull(chip)?.label as string | undefined) ?? null)
    .filter((label): label is string => Boolean(label));
}

const FIELD_LABELS: Record<string, string> = {
  customer_name: 'Nama pelanggan',
  table_no: 'Meja',
  handwritten_total: 'Total nota',
  is_takeaway: 'Bungkus',
  paid_at: 'Lunas',
  payment_method: 'Metode bayar',
  deleted_at: 'Dihapus',
};

const ITEM_FIELDS: Record<string, true> = {
  qty: true,
  menu_name_snapshot: true,
  unit_price_snapshot: true,
  notes: true,
  applied_chips: true,
};

/**
 * Update item yang hanya menyentuh penanda cetak (atau kolom internal lain)
 * bukan perubahan isi pesanan. Jangan tampilkan sebagai kartu "Ubah item".
 */
function itemRowIsMeaningful(row: AuditRawRow): boolean {
  if (row.table_name !== 'transaction_items') return true;
  if (row.action !== 'update') return true;
  return (row.changed_fields ?? []).some((field) => ITEM_FIELDS[field]);
}

function itemChangeFromRow(row: AuditRawRow): AuditItemChange {
  const before = objectOrNull(row.before);
  const after = objectOrNull(row.after);
  const item = row.action === 'delete' ? before : after;
  const qtyBefore = numberOrNull(before?.qty);
  const qtyAfter = numberOrNull(after?.qty);
  const changed = row.changed_fields ?? [];

  return {
    kind:
      row.action === 'delete'
        ? 'item_deleted'
        : row.action === 'insert'
          ? 'item_added'
          : 'item_updated',
    menuName:
      stringOrNull(item?.menu_name_snapshot) ??
      stringOrNull(after?.menu_name_snapshot) ??
      stringOrNull(before?.menu_name_snapshot) ??
      'Item',
    menuNameBefore: stringOrNull(before?.menu_name_snapshot),
    menuNameAfter: stringOrNull(after?.menu_name_snapshot),
    qtyBefore,
    qtyAfter,
    unitPrice: numberOrNull(item?.unit_price_snapshot),
    unitPriceBefore: numberOrNull(before?.unit_price_snapshot),
    unitPriceAfter: numberOrNull(after?.unit_price_snapshot),
    notesBefore: stringOrNull(before?.notes),
    notesAfter: stringOrNull(after?.notes),
    chips: Array.from(new Set([...chipsOf(before), ...chipsOf(after)])),
    changedFields: changed.filter((f) => ITEM_FIELDS[f]),
  };
}

function transactionMeta(
  rows: AuditRawRow[],
  metaByTx: Map<string, AuditTransactionMeta> | undefined,
): AuditTransactionMeta {
  let fromAudit: AuditTransactionMeta = {
    daily_seq: null,
    customer_name: null,
    table_no: null,
    handwritten_total: null,
    is_takeaway: null,
  };

  for (const row of rows) {
    const value = row.action === 'delete' ? objectOrNull(row.before) : objectOrNull(row.after);
    if (!value || typeof value.daily_seq === 'undefined') continue;
    fromAudit = {
      daily_seq: numberOrNull(value.daily_seq),
      customer_name: stringOrNull(value.customer_name),
      table_no: stringOrNull(value.table_no),
      handwritten_total: numberOrNull(value.handwritten_total),
      is_takeaway: typeof value.is_takeaway === 'boolean' ? value.is_takeaway : null,
    };
    break;
  }

  const txId =
    rows.find((r) => r.transaction_id)?.transaction_id ??
    (rows[0]?.table_name === 'transactions' ? rows[0].row_pk : null);
  const external = txId ? metaByTx?.get(txId) : undefined;
  if (!external) return fromAudit;

  return {
    daily_seq: external.daily_seq ?? fromAudit.daily_seq,
    customer_name: external.customer_name ?? fromAudit.customer_name,
    table_no: external.table_no ?? fromAudit.table_no,
    handwritten_total: external.handwritten_total ?? fromAudit.handwritten_total,
    is_takeaway: external.is_takeaway ?? fromAudit.is_takeaway,
  };
}

function fieldChanges(rows: AuditRawRow[]): AuditFieldChange[] {
  const changes: AuditFieldChange[] = [];
  for (const row of rows) {
    if (row.table_name !== 'transactions' || row.action !== 'update') continue;
    const before = objectOrNull(row.before);
    const after = objectOrNull(row.after);
    for (const field of row.changed_fields ?? []) {
      if (!FIELD_LABELS[field]) continue;
      const b = before?.[field] ?? null;
      const a = after?.[field] ?? null;
      if (JSON.stringify(b) === JSON.stringify(a)) continue;
      changes.push({ field, label: FIELD_LABELS[field], before: b, after: a });
    }
  }
  return changes;
}

function kindsOf(rows: AuditRawRow[]): AuditEventKind[] {
  const kinds = new Set<AuditEventKind>();
  for (const row of rows) {
    if (row.table_name === 'transaction_items') {
      if (!itemRowIsMeaningful(row)) continue;
      kinds.add(
        row.action === 'insert'
          ? 'item_added'
          : row.action === 'delete'
            ? 'item_deleted'
            : 'item_updated',
      );
      continue;
    }
    if (row.action === 'insert') {
      kinds.add('transaction_created');
      continue;
    }
    if (row.action === 'delete') {
      kinds.add('transaction_purged');
      continue;
    }
    const changed = row.changed_fields ?? [];
    const beforeStatus = objectOrNull(row.before)?.status;
    const afterStatus = objectOrNull(row.after)?.status;
    if (beforeStatus === 'pending_review' && afterStatus === 'confirmed') {
      kinds.add('transaction_confirmed');
    }
    if (changed.includes('paid_at')) {
      const paid = Boolean(objectOrNull(row.after)?.paid_at);
      kinds.add(paid ? 'transaction_paid' : 'transaction_unpaid');
    }
    if (changed.includes('deleted_at')) {
      const deleted = Boolean(objectOrNull(row.after)?.deleted_at);
      kinds.add(deleted ? 'transaction_deleted' : 'transaction_restored');
    }
    if (
      beforeStatus !== afterStatus &&
      !(beforeStatus === 'pending_review' && afterStatus === 'confirmed')
    ) {
      kinds.add('transaction_updated');
    }
    const other = changed.filter(
      (f) =>
        f !== 'paid_at' &&
        f !== 'deleted_at' &&
        f !== 'updated_at' &&
        f !== 'status' &&
        f !== 'daily_seq' &&
        f !== 'confirmed_at' &&
        f !== 'created_by' &&
        f !== 'scan_image_path' &&
        f !== 'scan_image_purged_at' &&
        !(f === 'payment_method' && changed.includes('paid_at')),
    );
    if (other.length > 0) kinds.add('transaction_updated');
  }
  return Array.from(kinds);
}

function summaryOf(kinds: AuditEventKind[], items: AuditItemChange[], label: string): string {
  const deletedItems = items.filter((i) => i.kind === 'item_deleted').length;
  const updatedItems = items.filter((i) => i.kind === 'item_updated').length;
  const addedItems = items.filter((i) => i.kind === 'item_added').length;

  if (kinds.includes('transaction_purged')) {
    return deletedItems > 0
      ? `Cleanup otomatis menghapus permanen transaksi ${label} dan ${deletedItems} item`
      : `Cleanup otomatis menghapus permanen transaksi ${label}`;
  }
  if (deletedItems > 0) {
    return `Menghapus ${deletedItems} item dari transaksi ${label}`;
  }
  if (kinds.includes('transaction_deleted')) {
    return `Menghapus transaksi ${label} (bisa dipulihkan)`;
  }
  if (updatedItems > 0) {
    return `Mengubah ${updatedItems} item di transaksi ${label}`;
  }
  if (kinds.includes('transaction_paid')) {
    return `Menandai lunas transaksi ${label}`;
  }
  if (kinds.includes('transaction_unpaid')) {
    return `Membatalkan status lunas transaksi ${label}`;
  }
  if (kinds.includes('transaction_restored')) {
    return `Memulihkan transaksi ${label}`;
  }
  if (kinds.includes('transaction_confirmed')) {
    return `Mengonfirmasi transaksi ${label}`;
  }
  if (kinds.includes('transaction_updated')) {
    return `Mengubah transaksi ${label}`;
  }
  if (kinds.includes('transaction_created')) {
    return addedItems > 0
      ? `Membuat transaksi ${label} dengan ${addedItems} item`
      : `Membuat transaksi ${label}`;
  }
  if (addedItems > 0) {
    return `Menambah ${addedItems} item ke transaksi ${label}`;
  }
  return `Perubahan pada transaksi ${label}`;
}

/**
 * Gabungkan baris audit menjadi satu event per transaksi + pelaku + bucket 10 detik.
 * Bucket 10 detik cukup untuk satu aksi simpan, tapi tidak menelan edit yang jauh.
 */
export function groupAuditEvents(
  rows: AuditRawRow[],
  metaByTx?: Map<string, AuditTransactionMeta>,
): AuditEvent[] {
  const sorted = [...rows].sort(
    (a, b) => a.occurred_at.localeCompare(b.occurred_at) || a.id - b.id,
  );
  const groups = new Map<string, AuditRawRow[]>();

  for (const row of sorted) {
    const tx = row.transaction_id ?? row.row_pk;
    const actor = row.actor_user_id ?? row.actor_name;
    const bucket = Math.floor(new Date(row.occurred_at).getTime() / (10 * 1000));
    const key = `${tx}|${actor}|${bucket}`;
    const list = groups.get(key);
    if (list) list.push(row);
    else groups.set(key, [row]);
  }

  return Array.from(groups.entries())
    .map(([id, groupRows]) => {
      const meta = transactionMeta(groupRows, metaByTx);
      const label = meta.daily_seq !== null ? `#A-${String(meta.daily_seq).padStart(3, '0')}` : 'Draft';
      const items = groupRows
        .filter((r) => r.table_name === 'transaction_items' && itemRowIsMeaningful(r))
        .map(itemChangeFromRow);
      const kinds = kindsOf(groupRows);
      const first = groupRows[0];
      const last = groupRows[groupRows.length - 1];
      const transactionId =
        groupRows.find((r) => r.transaction_id)?.transaction_id ??
        (first.table_name === 'transactions' ? first.row_pk : null);

      return {
        id,
        occurred_at: last.occurred_at,
        actor_user_id: first.actor_user_id,
        actor_name: first.actor_name,
        transaction_id: transactionId,
        transaction_label: label,
        customer_name: meta.customer_name,
        table_no: meta.table_no,
        total: meta.handwritten_total,
        is_takeaway: meta.is_takeaway,
        kinds,
        summary: summaryOf(kinds, items, label),
        items,
        fields: fieldChanges(groupRows),
        raw: groupRows,
      } satisfies AuditEvent;
    })
    .filter((event) => event.kinds.length > 0 || event.items.length > 0 || event.fields.length > 0)
    .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));
}

export function matchesKind(event: AuditEvent, kind: AuditEventKindFilter): boolean {
  if (kind === 'all') return true;
  if (kind === 'item_deleted') return event.kinds.includes('item_deleted');
  if (kind === 'transaction_deleted') return event.kinds.includes('transaction_deleted');
  if (kind === 'transaction_purged') return event.kinds.includes('transaction_purged');
  if (kind === 'created') {
    return event.kinds.includes('transaction_created') || event.kinds.includes('item_added');
  }
  if (kind === 'updated') {
    return (
      event.kinds.includes('transaction_updated') ||
      event.kinds.includes('item_updated')
    );
  }
  if (kind === 'paid') {
    return (
      event.kinds.includes('transaction_paid') ||
      event.kinds.includes('transaction_unpaid')
    );
  }
  return true;
}

export function matchesSearch(event: AuditEvent, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const haystack = [
    event.transaction_label,
    event.customer_name,
    event.table_no,
    event.table_no ? `meja ${event.table_no}` : null,
    event.actor_name,
    ...event.items.map((i) => i.menuName),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return haystack.includes(q);
}

export function parseAuditEventFilters(
  input: Record<string, string | string[] | undefined>,
): AuditEventFilters {
  const today = wibDate(new Date());
  const sevenDaysAgo = wibDate(new Date(Date.now() - 6 * 24 * 3600 * 1000));
  const from = parseYmd(first(input.from) ?? '') ?? sevenDaysAgo;
  const to = parseYmd(first(input.to) ?? '') ?? today;
  const fromIso = new Date(`${from}T00:00:00+07:00`).toISOString();
  const toIso = new Date(new Date(`${to}T00:00:00+07:00`).getTime() + 24 * 3600 * 1000).toISOString();
  const actorRaw = (first(input.actor) ?? '').trim();
  const qRaw = (first(input.q) ?? '').trim();
  const kindRaw = first(input.kind);
  const pageRaw = Number(first(input.page) ?? '1');
  const kind: AuditEventKindFilter =
    kindRaw === 'created' ||
    kindRaw === 'updated' ||
    kindRaw === 'paid' ||
    kindRaw === 'item_deleted' ||
    kindRaw === 'transaction_deleted' ||
    kindRaw === 'transaction_purged'
      ? kindRaw
      : 'all';

  return {
    from,
    to,
    fromIso,
    toIso,
    actor: actorRaw ? actorRaw.slice(0, 80) : null,
    kind,
    q: qRaw ? qRaw.slice(0, 80) : null,
    page: Number.isFinite(pageRaw) ? Math.min(Math.max(Math.trunc(pageRaw), 1), 10_000) : 1,
  };
}

export function auditEventSearchParams(filters: AuditEventFilters): URLSearchParams {
  const params = new URLSearchParams();
  params.set('from', filters.from);
  params.set('to', filters.to);
  if (filters.actor) params.set('actor', filters.actor);
  if (filters.kind !== 'all') params.set('kind', filters.kind);
  if (filters.q) params.set('q', filters.q);
  return params;
}

export type AuditPageNumber = number | 'gap';

/**
 * Nomor halaman untuk navigasi audit: selalu 1 dan halaman terakhir, tetangga
 * halaman aktif, plus pengisi di ujung supaya tidak langsung bolong.
 * `'gap'` berarti elipsis.
 */
export function auditPageNumbers(current: number, total: number): AuditPageNumber[] {
  const totalPages = Math.max(1, Math.trunc(total));
  const page = Math.min(Math.max(Math.trunc(current), 1), totalPages);
  const wanted = new Set<number>([1, totalPages, page]);

  for (let p = page - 1; p <= page + 1; p += 1) {
    if (p >= 1 && p <= totalPages) wanted.add(p);
  }
  if (page <= 3) {
    for (const p of [2, 3]) if (p <= totalPages) wanted.add(p);
  }
  if (page >= totalPages - 2) {
    for (const p of [totalPages - 2, totalPages - 1]) {
      if (p >= 1) wanted.add(p);
    }
  }

  const pages = [...wanted].sort((a, b) => a - b);
  const items: AuditPageNumber[] = [];
  for (const p of pages) {
    const prev = items[items.length - 1];
    if (typeof prev === 'number') {
      if (p - prev === 2) items.push(prev + 1);
      else if (p - prev > 2) items.push('gap');
    }
    items.push(p);
  }
  return items;
}
