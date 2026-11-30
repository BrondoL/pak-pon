'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { formatRp } from '@/lib/currency';
import { MenuForm, type MenuFormValues } from '@/components/menu-form';

type MenuChip = {
  id: string;
  label: string;
  price_delta: number;
  mutex_group: string | null;
  sort_order: number;
};

type Menu = {
  id: string;
  name: string;
  category: 'makanan' | 'nasi' | 'minuman';
  price: number;
  sort_order: number;
  is_active: boolean;
  chips?: MenuChip[];
};

const CATEGORY_LABEL: Record<Menu['category'], string> = {
  makanan: 'Makanan',
  nasi: 'Nasi & Side',
  minuman: 'Minuman',
};

export function MenuListClient({
  initialMenus,
  canManage,
}: {
  initialMenus: Menu[];
  canManage: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<Partial<MenuFormValues> | null>(null);
  const [pending, startTransition] = useTransition();
  const [mutationError, setMutationError] = useState<string | null>(null);

  // Inline confirmation: hold the id of the row showing a "Yakin?" confirmation,
  // instead of using window.confirm() browser dialog.
  const [confirmingDeactivate, setConfirmingDeactivate] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<Menu | null>(null);
  const [deleteUsage, setDeleteUsage] = useState<{
    confirmed_items: number;
    pending_draft_items: number;
    pending_draft_transactions: number;
  } | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const grouped = (['makanan', 'nasi', 'minuman'] as const).map((cat) => ({
    cat,
    items: initialMenus.filter((m) => m.category === cat),
  }));
  const isFullyEmpty = initialMenus.length === 0;

  function refresh() {
    setEditing(null);
    setMutationError(null);
    setConfirmingDeactivate(null);
    startTransition(() => router.refresh());
  }

  async function performDeactivate(id: string) {
    setMutationError(null);
    try {
      const res = await fetch(`/api/menus/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_active: false }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail ?? data.error ?? 'delete-failed');
      toast.success('Menu dinonaktifkan');
      refresh();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'delete-failed';
      setMutationError('Gagal menonaktifkan menu. Coba lagi.');
      toast.error('Gagal menonaktifkan menu', { description: message });
      setConfirmingDeactivate(null);
    }
  }

  async function openDelete(menu: Menu) {
    setDeleteTarget(menu);
    setDeleteUsage(null);
    setDeleteError(null);
    try {
      const res = await fetch(`/api/menus/${menu.id}/usage`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? 'usage-failed');
      setDeleteUsage(data);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Gagal memuat pemakaian menu.');
    }
  }

  async function performDelete() {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      const res = await fetch(`/api/menus/${deleteTarget.id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail ?? data.error ?? 'delete-failed');
      toast.success('Menu dihapus permanen');
      setDeleteTarget(null);
      setDeleteUsage(null);
      refresh();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Gagal menghapus menu.');
    } finally {
      setDeleteBusy(false);
    }
  }

  async function handleReactivate(id: string) {
    setMutationError(null);
    try {
      const res = await fetch(`/api/menus/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_active: true }),
      });
      if (!res.ok) throw new Error('reactivate-failed');
      refresh();
    } catch {
      setMutationError('Gagal mengaktifkan menu. Coba lagi.');
    }
  }

  return (
    <div className="space-y-8">
      {/* Editorial-style page header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="max-w-2xl">
          <p className="font-body text-[11px] font-medium uppercase tracking-[0.22em] text-clay">
            Menu Master
          </p>
          <h1 className="mt-2 font-display text-3xl leading-tight tracking-tight text-coal md:text-4xl">
            Daftar <span className="italic">menu</span>
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-coal-soft">
            Sumber kebenaran harga & nama menu. Dipakai OCR untuk mencocokkan item dari nota.
          </p>
        </div>
        {canManage && (
          <Button onClick={() => setEditing({ category: 'makanan', sort_order: 0, chips: [] })}>
            + Menu baru
          </Button>
        )}
      </div>

      {canManage && (
        <Dialog
          open={editing !== null}
          onOpenChange={(open) => { if (!open) setEditing(null); }}
        >
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>
                {editing?.id ? 'Edit menu' : 'Menu baru'}
              </DialogTitle>
              <DialogDescription className="sr-only">
                Form untuk {editing?.id ? 'mengubah' : 'menambah'} menu master.
              </DialogDescription>
            </DialogHeader>
            {editing && (
              <MenuForm
                initial={editing}
                onSaved={refresh}
                onCancel={() => setEditing(null)}
              />
            )}
          </DialogContent>
        </Dialog>
      )}

      <Dialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open && !deleteBusy) {
            setDeleteTarget(null);
            setDeleteUsage(null);
            setDeleteError(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Hapus permanen menu?</DialogTitle>
            <DialogDescription>
              Menu nonaktif akan dihapus dari database. Riwayat transaksi tetap aman karena memakai snapshot.
            </DialogDescription>
          </DialogHeader>

          {deleteTarget && (
            <div className="space-y-3 text-sm">
              <div className="rounded-lg border border-clay-soft bg-cream/60 px-3 py-2">
                <p className="font-medium text-coal">{deleteTarget.name}</p>
                <p className="mt-0.5 text-xs text-clay">
                  {CATEGORY_LABEL[deleteTarget.category]} · {formatRp(deleteTarget.price)} ·{' '}
                  {(deleteTarget.chips ?? []).length} pilihan
                </p>
              </div>

              {deleteError && (
                <p className="rounded-md border border-brick/30 bg-brick-faint px-3 py-2 text-sm text-brick-dark" role="alert">
                  {deleteError}
                </p>
              )}

              {!deleteUsage && !deleteError && (
                <p className="text-sm text-clay">Memuat pemakaian menu…</p>
              )}

              {deleteUsage && (
                <div className="space-y-2">
                  <p className="text-sm text-coal-soft">
                    Dipakai di <strong>{deleteUsage.confirmed_items}</strong> item transaksi confirmed.
                  </p>
                  {deleteUsage.pending_draft_transactions > 0 ? (
                    <p className="rounded-md border border-mustard/40 bg-mustard-faint px-3 py-2 text-sm text-coal" role="alert">
                      Masih dipakai di {deleteUsage.pending_draft_transactions} transaksi draft. Selesaikan atau hapus draft itu dulu.
                    </p>
                  ) : (
                    <p className="text-xs text-clay">
                      Tidak ada draft pending yang memakai menu ini. Hapus permanen tidak bisa dibatalkan.
                    </p>
                  )}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={deleteBusy}
                  onClick={() => {
                    setDeleteTarget(null);
                    setDeleteUsage(null);
                    setDeleteError(null);
                  }}
                >
                  Batal
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  disabled={
                    deleteBusy ||
                    !deleteUsage ||
                    deleteUsage.pending_draft_transactions > 0
                  }
                  onClick={performDelete}
                >
                  {deleteBusy ? 'Menghapus…' : 'Hapus permanen'}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {mutationError && (
        <p
          className="rounded-md border border-brick/30 bg-brick-faint px-3 py-2 text-sm text-brick-dark"
          role="alert"
        >
          {mutationError}
        </p>
      )}

      {isFullyEmpty && !editing && (
        <Card variant="paper" className="px-6 py-12 text-center">
          <p className="font-display text-2xl italic leading-snug text-coal">
            Belum ada menu sama sekali.
          </p>
          <p className="mx-auto mt-3 max-w-md text-sm text-coal-soft">
            Tambah menu pertama biar OCR bisa mencocokkan item nota — mulai
            dari yang paling sering dijual.
          </p>
          {canManage && (
            <div className="mt-6">
              <Button onClick={() => setEditing({ category: 'makanan', sort_order: 0, chips: [] })}>
                + Tambah menu pertama
              </Button>
            </div>
          )}
        </Card>
      )}

      <div className="space-y-8">
        {grouped.map(({ cat, items }) => (
          <section key={cat}>
            <div className="mb-3 flex items-baseline gap-3">
              <h2 className="font-display text-xl italic text-coal">
                {CATEGORY_LABEL[cat]}
              </h2>
              <span className="text-[11px] uppercase tracking-[0.16em] text-clay">
                {items.length} item
              </span>
            </div>

            <Card variant="paper" className="overflow-hidden">
              <ul className="divide-y divide-clay-soft/60">
                {items.length === 0 && (
                  <li className="px-5 py-8 text-center text-sm text-clay">
                    Belum ada menu di kategori ini.
                  </li>
                )}

                {items.map((m) => {
                  const isConfirming = confirmingDeactivate === m.id;
                  return (
                    <li
                      key={m.id}
                      className={[
                        'flex items-center justify-between gap-4 px-5 py-3.5 transition-colors',
                        isConfirming ? 'bg-brick-faint' : '',
                        !m.is_active ? 'opacity-55' : '',
                      ].join(' ')}
                    >
                      <div className="flex-1 min-w-0">
                        <div className="flex items-baseline gap-2">
                          <span className="font-medium text-coal truncate">{m.name}</span>
                          {!m.is_active && (
                            <span className="rounded-sm bg-clay-mist px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-coal-soft">
                              nonaktif
                            </span>
                          )}
                          {m.chips && m.chips.length > 0 && (
                            <span className="rounded-full bg-cream px-2 py-0.5 text-[10px] text-clay">
                              {m.chips.length} pilihan
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 flex items-center gap-2 text-xs text-clay">
                          <span className="font-display text-sm tracking-tight text-coal-soft">
                            {formatRp(m.price)}
                          </span>
                          <span className="text-clay-soft">·</span>
                          <span>urutan {m.sort_order}</span>
                        </div>
                      </div>

                      {/* Inline confirmation — replaces window.confirm() */}
                      {canManage && (isConfirming ? (
                        <div className="flex items-center gap-2">
                          <span className="hidden text-xs italic text-coal-soft sm:inline">
                            Yakin nonaktifkan?
                          </span>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => setConfirmingDeactivate(null)}
                          >
                            Batal
                          </Button>
                          <Button
                            size="sm"
                            variant="destructive"
                            onClick={() => performDeactivate(m.id)}
                          >
                            Ya, nonaktifkan
                          </Button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setEditing({
                              id: m.id,
                              name: m.name,
                              category: m.category,
                              price: m.price,
                              sort_order: m.sort_order,
                              is_active: m.is_active,
                              chips: (m.chips ?? []).map((c) => ({
                                id: c.id,
                                label: c.label,
                                price_delta: c.price_delta,
                                mutex_group: c.mutex_group ?? '',
                                sort_order: c.sort_order,
                              })),
                            })}
                          >
                            Edit
                          </Button>
                          {m.is_active ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => setConfirmingDeactivate(m.id)}
                            >
                              Nonaktifkan
                            </Button>
                          ) : (
                            <>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => handleReactivate(m.id)}
                              >
                                Aktifkan
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="text-brick hover:bg-brick-faint hover:text-brick-dark"
                                onClick={() => openDelete(m)}
                              >
                                Hapus permanen
                              </Button>
                            </>
                          )}
                        </div>
                      ))}
                    </li>
                  );
                })}
              </ul>
            </Card>
          </section>
        ))}
      </div>

      {pending && (
        <div className="text-center text-xs uppercase tracking-[0.16em] text-clay">
          Memuat ulang…
        </div>
      )}
    </div>
  );
}
