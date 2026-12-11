import Link from 'next/link';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { getSupabaseServer } from '@/lib/supabase/server';
import { requirePermission } from '@/lib/auth/session';
import { wibDate } from '@/lib/attendance';
import {
  auditEventSearchParams,
  auditPageNumbers,
  parseAuditEventFilters,
  type AuditEvent,
  type AuditEventFilters,
  type AuditEventKind,
  type AuditItemChange,
} from '@/lib/audit-events';
import { fetchAuditEventsPage } from '@/lib/audit-events-server';
import { formatRp } from '@/lib/currency';

export const dynamic = 'force-dynamic';

const WIB = 'Asia/Jakarta';

const KIND_META: Record<AuditEventKind, { label: string; className: string }> = {
  item_deleted: { label: 'Hapus item', className: 'bg-brick-faint text-brick-dark' },
  transaction_deleted: { label: 'Hapus transaksi', className: 'bg-brick-faint text-brick-dark' },
  transaction_purged: { label: 'Cleanup permanen', className: 'bg-brick-faint text-brick-dark' },
  item_updated: { label: 'Ubah item', className: 'bg-mustard-faint text-mustard' },
  transaction_updated: { label: 'Ubah transaksi', className: 'bg-mustard-faint text-mustard' },
  transaction_paid: { label: 'Lunas', className: 'bg-leaf/10 text-leaf' },
  transaction_unpaid: { label: 'Batal lunas', className: 'bg-mustard-faint text-mustard' },
  transaction_created: { label: 'Buat transaksi', className: 'bg-leaf/10 text-leaf' },
  transaction_confirmed: { label: 'Konfirmasi', className: 'bg-leaf/10 text-leaf' },
  transaction_restored: { label: 'Pulihkan', className: 'bg-leaf/10 text-leaf' },
  item_added: { label: 'Tambah item', className: 'bg-leaf/10 text-leaf' },
};

const PRIMARY_ORDER: AuditEventKind[] = [
  'transaction_purged',
  'item_deleted',
  'transaction_deleted',
  'item_updated',
  'transaction_confirmed',
  'transaction_updated',
  'transaction_unpaid',
  'transaction_paid',
  'transaction_restored',
  'transaction_created',
  'item_added',
];

function timeLabel(iso: string): string {
  return new Date(iso).toLocaleString('id-ID', {
    timeZone: WIB,
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

function primaryKind(event: Pick<AuditEvent, 'kinds'>): AuditEventKind {
  return PRIMARY_ORDER.find((kind) => event.kinds.includes(kind)) ?? 'transaction_updated';
}

const MONTHS_ID = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

function dateRangeLabel(from: string, to: string): string {
  const [fy, fm, fd] = from.split('-').map(Number);
  const [ty, tm, td] = to.split('-').map(Number);
  if (!fy || !fm || !fd || !ty || !tm || !td) return `${from} – ${to}`;
  if (from === to) return `${fd} ${MONTHS_ID[fm - 1]} ${fy}`;
  if (fy === ty && fm === tm) return `${fd}–${td} ${MONTHS_ID[tm - 1]} ${ty}`;
  if (fy === ty) return `${fd} ${MONTHS_ID[fm - 1]} – ${td} ${MONTHS_ID[tm - 1]} ${ty}`;
  return `${fd} ${MONTHS_ID[fm - 1]} ${fy} – ${td} ${MONTHS_ID[tm - 1]} ${ty}`;
}

function valueLabel(field: string, value: unknown): string {
  if (field === 'paid_at') return value ? 'Lunas' : 'Belum lunas';
  if (field === 'deleted_at') return value ? 'Dihapus' : 'Aktif';
  if (field === 'is_takeaway') return value ? 'Bungkus' : 'Dine-in';
  if (field === 'payment_method') return value === 'qris' ? 'QRIS' : 'Cash';
  if (value === null || value === undefined || value === '') return '—';
  if (field === 'handwritten_total') {
    const n = Number(value);
    return Number.isFinite(n) ? formatRp(n) : String(value);
  }
  return String(value);
}

function itemLine(item: AuditItemChange): string {
  if (item.kind === 'item_deleted') {
    const total = item.unitPrice !== null && item.qtyBefore !== null
      ? item.unitPrice * item.qtyBefore
      : item.unitPrice;
    return `${item.menuName} ×${item.qtyBefore ?? '?'}${total !== null ? ` — ${formatRp(total)}` : ''}`;
  }
  if (item.kind === 'item_added') {
    const total = item.unitPrice !== null && item.qtyAfter !== null
      ? item.unitPrice * item.qtyAfter
      : item.unitPrice;
    return `${item.menuName} ×${item.qtyAfter ?? '?'}${total !== null ? ` — ${formatRp(total)}` : ''}`;
  }

  const parts: string[] = [];
  if (item.menuNameBefore && item.menuNameAfter && item.menuNameBefore !== item.menuNameAfter) {
    parts.push(`${item.menuNameBefore} → ${item.menuNameAfter}`);
  } else {
    parts.push(item.menuName);
  }
  if (item.qtyBefore !== null || item.qtyAfter !== null) {
    if (item.qtyBefore !== item.qtyAfter) {
      parts.push(`qty ${item.qtyBefore ?? '?'} → ${item.qtyAfter ?? '?'}`);
    }
  }
  if (item.unitPriceBefore !== item.unitPriceAfter) {
    const before = item.unitPriceBefore !== null ? formatRp(item.unitPriceBefore) : '—';
    const after = item.unitPriceAfter !== null ? formatRp(item.unitPriceAfter) : '—';
    parts.push(`harga ${before} → ${after}`);
  }
  if (item.notesBefore !== item.notesAfter) {
    parts.push(`catatan “${item.notesBefore ?? '—'}” → “${item.notesAfter ?? '—'}”`);
  }
  if (item.chips.length > 0) parts.push(`pilihan: ${item.chips.join(', ')}`);
  return parts.join(' · ');
}

function itemTone(item: AuditItemChange): string {
  if (item.kind === 'item_deleted') return 'border-brick/30 bg-brick-faint/60 text-brick-dark';
  if (item.kind === 'item_added') return 'border-leaf/20 bg-leaf/5 text-coal';
  return 'border-mustard/30 bg-mustard-faint/50 text-coal';
}

const SUMMARY_TONE = {
  brick: {
    box: 'border-brick/20 bg-brick-faint/70',
    label: 'text-brick-dark',
    value: 'text-brick-dark',
  },
  mustard: {
    box: 'border-mustard/30 bg-mustard-faint/70',
    label: 'text-mustard',
    value: 'text-mustard',
  },
  leaf: {
    box: 'border-leaf/20 bg-leaf/5',
    label: 'text-leaf',
    value: 'text-leaf',
  },
  neutral: {
    box: 'border-clay-soft bg-paper-soft',
    label: 'text-clay',
    value: 'text-coal',
  },
} as const;

type SummaryTone = keyof typeof SUMMARY_TONE;

function cardHref(filters: AuditEventFilters, page?: number): string {
  const p = auditEventSearchParams(filters);
  if (page && page > 1) p.set('page', String(page));
  return `/setup/audit?${p.toString()}`;
}

export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePermission('audit.view');
  const sp = await searchParams;
  const filters = parseAuditEventFilters(sp);
  const supabase = await getSupabaseServer();
  const result = await fetchAuditEventsPage(supabase, filters, {
    includeRaw: true,
  });
  const now = new Date();
  const today = wibDate(now);
  const sevenDaysAgo = wibDate(new Date(now.getTime() - 6 * 24 * 3600 * 1000));
  const thirtyDaysAgo = wibDate(new Date(now.getTime() - 29 * 24 * 3600 * 1000));
  const totalPages = Math.max(1, Math.ceil(result.total / result.page_size));
  const exportParams = new URLSearchParams({ from: filters.from, to: filters.to });
  if (filters.actor) exportParams.set('actor', filters.actor);

  const summaryCards: Array<{ key: string; label: string; value: number; tone: SummaryTone }> = [];
  if (filters.kind === 'all') {
    summaryCards.push(
      { key: 'items_deleted', label: 'Item dihapus', value: result.summary.items_deleted, tone: 'brick' },
      { key: 'transactions_deleted', label: 'Transaksi dihapus', value: result.summary.transactions_deleted, tone: 'brick' },
      { key: 'transactions_purged', label: 'Cleanup permanen', value: result.summary.transactions_purged, tone: 'brick' },
      { key: 'transactions_updated', label: 'Transaksi diubah', value: result.summary.transactions_updated, tone: 'mustard' },
      { key: 'transactions_created', label: 'Transaksi dibuat', value: result.summary.transactions_created, tone: 'leaf' },
      { key: 'payments_changed', label: 'Lunas / batal', value: result.summary.payments_changed, tone: 'neutral' },
    );
  } else {
    const card: { key: string; label: string; value: number; tone: SummaryTone } =
      filters.kind === 'item_deleted'
        ? { key: 'items_deleted', label: 'Item dihapus', value: result.summary.items_deleted, tone: 'brick' }
        : filters.kind === 'transaction_deleted'
          ? { key: 'transactions_deleted', label: 'Transaksi dihapus', value: result.summary.transactions_deleted, tone: 'brick' }
          : filters.kind === 'transaction_purged'
            ? { key: 'transactions_purged', label: 'Cleanup permanen', value: result.summary.transactions_purged, tone: 'brick' }
            : filters.kind === 'updated'
              ? { key: 'transactions_updated', label: 'Transaksi diubah', value: result.summary.transactions_updated, tone: 'mustard' }
              : filters.kind === 'created'
                ? { key: 'transactions_created', label: 'Transaksi dibuat', value: result.summary.transactions_created, tone: 'leaf' }
                : { key: 'payments_changed', label: 'Lunas / batal', value: result.summary.payments_changed, tone: 'neutral' };
    summaryCards.push(card, {
      key: 'matched',
      label: 'Kejadian cocok',
      value: result.total,
      tone: 'neutral',
    });
  }
  const summaryGridClass =
    filters.kind === 'all'
      ? 'grid gap-2 sm:grid-cols-3 lg:grid-cols-6'
      : 'grid gap-2 sm:grid-cols-2';

  return (
    <div className="space-y-6 md:space-y-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="max-w-2xl">
          <p className="font-body text-[11px] font-semibold uppercase tracking-[0.22em] text-clay">Setup</p>
          <h1 className="mt-2 font-display text-3xl leading-tight tracking-tight text-coal md:text-4xl">
            Riwayat <span className="italic">perubahan</span>
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-coal-soft">
            Siapa mengubah transaksi apa, dan item apa yang dihapus. Catatan disimpan 45 hari.
          </p>
        </div>
        <a href={`/api/audit/export?${exportParams.toString()}`}>
          <Button variant="secondary" size="sm">Unduh CSV untuk Excel</Button>
        </a>
      </div>

      <div className="space-y-2">
        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-clay">
          Ringkasan {dateRangeLabel(filters.from, filters.to)}{' '}
          <span className="font-normal normal-case tracking-normal text-coal-soft">· mengikuti filter aktif</span>
        </p>
        <div className={summaryGridClass}>
          {summaryCards.map((card) => {
            const tone = SUMMARY_TONE[card.tone];
            return (
              <div key={card.key} className={`rounded-xl border px-4 py-3 ${tone.box}`}>
                <div className={`text-[10px] uppercase tracking-[0.16em] ${tone.label}`}>
                  {card.label}
                </div>
                <div className={`mt-1 font-display text-2xl ${tone.value}`}>{card.value}</div>
              </div>
            );
          })}
        </div>
      </div>

      <Card variant="paper" className="px-5 py-5">
        <div className="flex flex-wrap gap-2">
          <Link href={cardHref({ ...filters, from: today, to: today, page: 1 })} className={`rounded-full px-3 py-1.5 text-xs font-semibold ${filters.from === today && filters.to === today ? 'bg-night text-ink' : 'border border-clay-soft bg-paper-soft text-coal-soft hover:text-coal'}`}>
            Hari ini
          </Link>
          <Link href={cardHref({ ...filters, from: sevenDaysAgo, to: today, page: 1 })} className={`rounded-full px-3 py-1.5 text-xs font-semibold ${filters.from === sevenDaysAgo && filters.to === today ? 'bg-night text-ink' : 'border border-clay-soft bg-paper-soft text-coal-soft hover:text-coal'}`}>
            7 hari
          </Link>
          <Link href={cardHref({ ...filters, from: thirtyDaysAgo, to: today, page: 1 })} className={`rounded-full px-3 py-1.5 text-xs font-semibold ${filters.from === thirtyDaysAgo && filters.to === today ? 'bg-night text-ink' : 'border border-clay-soft bg-paper-soft text-coal-soft hover:text-coal'}`}>
            30 hari
          </Link>
        </div>

        <form method="get" className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5 lg:items-end">
          <div className="space-y-1.5">
            <Label htmlFor="from">Dari</Label>
            <Input id="from" name="from" type="date" defaultValue={filters.from} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="to">Sampai</Label>
            <Input id="to" name="to" type="date" defaultValue={filters.to} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="actor">Pelaku</Label>
            <Input id="actor" name="actor" defaultValue={filters.actor ?? ''} placeholder="Nama pelaku" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="kind">Jenis</Label>
            <select
              id="kind"
              name="kind"
              defaultValue={filters.kind}
              className="h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <option value="all">Semua perubahan</option>
              <option value="item_deleted">Item dihapus</option>
              <option value="transaction_deleted">Transaksi dihapus</option>
              <option value="transaction_purged">Dihapus permanen (cleanup)</option>
              <option value="updated">Diubah</option>
              <option value="created">Dibuat</option>
              <option value="paid">Lunas / batal lunas</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="q">Cari</Label>
            <Input id="q" name="q" defaultValue={filters.q ?? ''} placeholder="Nama, meja, #A-014" />
          </div>
          <div className="sm:col-span-2 lg:col-span-5">
            <Button type="submit" size="sm">Terapkan filter</Button>
          </div>
        </form>
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-clay">
        <span>{result.total} kejadian</span>
        {totalPages > 1 && (
          <nav aria-label="Halaman riwayat perubahan" className="flex flex-wrap items-center gap-1">
            {auditPageNumbers(filters.page, totalPages).map((item, index) =>
              item === 'gap' ? (
                <span key={`gap-${index}`} aria-hidden className="px-1.5 text-clay-soft">
                  …
                </span>
              ) : item === filters.page ? (
                <span
                  key={item}
                  aria-current="page"
                  className="min-w-8 rounded-md bg-night px-2.5 py-1 text-center font-semibold text-ink"
                >
                  {item}
                </span>
              ) : (
                <Link
                  key={item}
                  href={cardHref(filters, item)}
                  className="min-w-8 rounded-md border border-clay-soft bg-paper-soft px-2.5 py-1 text-center font-semibold text-coal-soft hover:bg-cream hover:text-coal"
                >
                  {item}
                </Link>
              ),
            )}
          </nav>
        )}
      </div>

      {result.truncated && (
        <p className="rounded-md border border-mustard/40 bg-mustard-faint px-3 py-2 text-sm text-coal" role="alert">
          Data terlalu banyak untuk satu tampilan. Persempit rentang tanggal atau pakai pencarian.
        </p>
      )}

      {result.events.length === 0 ? (
        <Card variant="paper" className="px-5 py-10 text-center">
          <p className="font-display text-xl italic text-coal">Tidak ada perubahan di periode ini.</p>
          <p className="mt-2 text-sm text-clay">Coba lebarkan tanggal atau hapus filter.</p>
        </Card>
      ) : (
        <ul className="space-y-3">
          {result.events.map((event) => {
            const kind = primaryKind(event);
            const meta = KIND_META[kind];
            return (
              <li key={event.id}>
                <Card variant="paper" className="px-5 py-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase ${meta.className}`}>
                          {meta.label}
                        </span>
                        <span className="text-xs text-clay">{timeLabel(event.occurred_at)} WIB</span>
                        <span className="text-xs font-medium text-coal">
                          {event.actor_name}
                          {event.kinds.includes('transaction_purged') ? ' · cleanup otomatis' : ''}
                        </span>
                      </div>
                      <h2 className="mt-1 font-display text-xl italic text-coal">
                        Transaksi {event.transaction_label}
                        {event.customer_name && event.customer_name !== event.table_no
                          ? ` · ${event.customer_name}`
                          : ''}
                        {event.table_no ? ` · Meja ${event.table_no}` : ''}
                      </h2>
                      <p className="mt-0.5 text-sm text-coal-soft">{event.summary}</p>
                      {event.total !== null && (
                        <p className="mt-0.5 text-xs text-clay">Total nota {formatRp(event.total)}</p>
                      )}
                    </div>
                    {event.transaction_id && (
                      <Link
                        href={`/transactions/${event.transaction_id}`}
                        className="text-xs font-semibold text-brick hover:text-brick-dark"
                      >
                        Buka transaksi →
                      </Link>
                    )}
                  </div>

                  {event.items.length > 0 && (
                    <ul className="mt-3 space-y-1.5">
                      {event.items.map((item, idx) => (
                        <li
                          key={`${item.kind}-${idx}`}
                          className={`rounded-lg border px-3 py-2 text-sm ${itemTone(item)}`}
                        >
                          <span className="font-semibold">
                            {item.kind === 'item_deleted' ? '− ' : item.kind === 'item_added' ? '+ ' : ''}
                          </span>
                          {itemLine(item)}
                        </li>
                      ))}
                    </ul>
                  )}

                  {event.fields.length > 0 && (
                    <ul className="mt-3 space-y-1 text-sm text-coal-soft">
                      {event.fields.map((field) => (
                        <li key={field.field}>
                          {field.label}: <span className="font-medium text-coal">{valueLabel(field.field, field.before)}</span>
                          {' → '}
                          <span className="font-medium text-coal">{valueLabel(field.field, field.after)}</span>
                        </li>
                      ))}
                    </ul>
                  )}

                  {event.raw && (
                    <details className="mt-3">
                      <summary className="cursor-pointer text-xs font-semibold text-clay hover:text-coal">
                        Lihat detail teknis
                      </summary>
                      <pre className="mt-2 max-h-72 overflow-auto rounded-md bg-cream/70 p-3 text-[11px] leading-relaxed text-coal-soft">{JSON.stringify(event.raw, null, 2)}</pre>
                    </details>
                  )}
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
