import Link from 'next/link';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { getSupabaseServer } from '@/lib/supabase/server';
import { requirePermission } from '@/lib/auth/session';
import {
  AUDIT_PAGE_SIZE,
  auditSearchParams,
  parseAuditFilters,
} from '@/lib/audit-query';

export const dynamic = 'force-dynamic';

const WIB = 'Asia/Jakarta';

type AuditRow = {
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

function timeLabel(iso: string): string {
  return new Date(iso).toLocaleString('id-ID', {
    timeZone: WIB,
    dateStyle: 'medium',
    timeStyle: 'medium',
  });
}

function actionClass(action: AuditRow['action']): string {
  if (action === 'delete') return 'bg-brick-faint text-brick-dark';
  if (action === 'insert') return 'bg-leaf/10 text-leaf';
  return 'bg-mustard-faint text-mustard';
}

function pretty(value: unknown): string {
  if (value === null || value === undefined) return '—';
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePermission('audit.view');
  const sp = await searchParams;
  const filters = parseAuditFilters(sp);
  const supabase = await getSupabaseServer();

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
  const events = (data ?? []) as AuditRow[];
  const total = count ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / AUDIT_PAGE_SIZE));

  const params = auditSearchParams(filters);
  const exportHref = `/api/audit/export?${params.toString()}`;
  const pageHref = (page: number) => {
    const p = new URLSearchParams(params);
    p.set('page', String(page));
    return `/setup/audit?${p.toString()}`;
  };

  return (
    <div className="space-y-6 md:space-y-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="max-w-2xl">
          <p className="font-body text-[11px] font-semibold uppercase tracking-[0.22em] text-clay">Setup</p>
          <h1 className="mt-2 font-display text-3xl leading-tight tracking-tight text-coal md:text-4xl">
            Audit <span className="italic">transaksi</span>
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-coal-soft">
            Siapa mengubah apa. Mencakup transaksi dan item; retensi 45 hari.
          </p>
        </div>
        <a href={exportHref}>
          <Button variant="secondary" size="sm">Unduh CSV</Button>
        </a>
      </div>

      <Card variant="paper" className="px-5 py-5">
        <form method="get" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5 lg:items-end">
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
            <Input id="actor" name="actor" defaultValue={filters.actor ?? ''} placeholder="Nama user" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="action">Aksi</Label>
            <select
              id="action"
              name="action"
              defaultValue={filters.action ?? ''}
              className="h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <option value="">Semua</option>
              <option value="insert">Insert</option>
              <option value="update">Update</option>
              <option value="delete">Delete</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tx">ID transaksi</Label>
            <Input id="tx" name="tx" defaultValue={filters.transactionId ?? ''} placeholder="uuid" />
          </div>
          <div className="sm:col-span-2 lg:col-span-5">
            <Button type="submit" size="sm">Terapkan filter</Button>
          </div>
        </form>
      </Card>

      {error && (
        <p className="rounded-md border border-brick/30 bg-brick-faint px-3 py-2 text-sm text-brick-dark" role="alert">
          Gagal memuat audit log: {error.message}
        </p>
      )}

      <div className="flex items-center justify-between gap-2 text-xs text-clay">
        <span>{total} catatan · halaman {filters.page} dari {totalPages}</span>
        <div className="flex gap-2">
          {filters.page > 1 && (
            <Link href={pageHref(filters.page - 1)} className="font-semibold text-brick hover:text-brick-dark">
              ‹ Sebelumnya
            </Link>
          )}
          {filters.page < totalPages && (
            <Link href={pageHref(filters.page + 1)} className="font-semibold text-brick hover:text-brick-dark">
              Berikutnya ›
            </Link>
          )}
        </div>
      </div>

      {events.length === 0 ? (
        <Card variant="paper" className="px-5 py-10 text-center">
          <p className="font-display text-xl italic text-coal">Tidak ada catatan di rentang ini.</p>
          <p className="mt-2 text-sm text-clay">Coba lebarkan tanggal atau hapus filter pelaku.</p>
        </Card>
      ) : (
        <ul className="space-y-3">
          {events.map((row) => (
            <li key={row.id}>
              <Card variant="paper" className="px-5 py-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase ${actionClass(row.action)}`}>
                        {row.action}
                      </span>
                      <span className="text-sm font-medium text-coal">{row.actor_name}</span>
                      <span className="text-xs text-clay">{timeLabel(row.occurred_at)} WIB</span>
                    </div>
                    <p className="mt-1 text-xs text-clay">
                      {row.table_name} · row {row.row_pk.slice(0, 8)}
                      {row.changed_fields && row.changed_fields.length > 0
                        ? ` · ${row.changed_fields.join(', ')}`
                        : ''}
                    </p>
                  </div>
                  {row.transaction_id && (
                    <Link
                      href={`/transactions/${row.transaction_id}`}
                      className="text-xs font-semibold text-brick hover:text-brick-dark"
                    >
                      Buka transaksi →
                    </Link>
                  )}
                </div>

                <details className="mt-3">
                  <summary className="cursor-pointer text-xs font-semibold text-clay hover:text-coal">
                    Lihat before / after
                  </summary>
                  <div className="mt-2 grid gap-3 lg:grid-cols-2">
                    <div>
                      <p className="mb-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-clay">Sebelum</p>
                      <pre className="max-h-72 overflow-auto rounded-md bg-cream/70 p-3 text-[11px] leading-relaxed text-coal-soft">{pretty(row.before)}</pre>
                    </div>
                    <div>
                      <p className="mb-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-clay">Sesudah</p>
                      <pre className="max-h-72 overflow-auto rounded-md bg-cream/70 p-3 text-[11px] leading-relaxed text-coal-soft">{pretty(row.after)}</pre>
                    </div>
                  </div>
                </details>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
