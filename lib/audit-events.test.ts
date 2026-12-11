import { describe, it, expect } from 'vitest';
import {
  auditPageNumbers,
  groupAuditEvents,
  matchesKind,
  matchesSearch,
  parseAuditEventFilters,
  type AuditRawRow,
} from './audit-events';

const occurred = '2026-11-30T13:19:27.654776+00:00';

function row(over: Partial<AuditRawRow>): AuditRawRow {
  return {
    id: 1,
    occurred_at: occurred,
    actor_user_id: 'admin-uuid',
    actor_name: 'Admin',
    action: 'insert',
    table_name: 'transactions',
    row_pk: 'tx-1',
    transaction_id: 'tx-1',
    before: null,
    after: null,
    changed_fields: null,
    ...over,
  };
}

const txAfter = {
  id: 'tx-1',
  daily_seq: 14,
  customer_name: 'Budi',
  table_no: '3',
  handwritten_total: 120000,
  is_takeaway: false,
  paid_at: null,
  deleted_at: null,
};

const itemAfter = {
  transaction_id: 'tx-1',
  menu_name_snapshot: 'Ayam goreng',
  qty: 2,
  unit_price_snapshot: 19000,
  notes: null,
  applied_chips: [],
};

const txMeta = new Map([
  ['tx-1', {
    daily_seq: 14,
    customer_name: 'Budi',
    table_no: '3',
    handwritten_total: 120000,
    is_takeaway: false,
  }],
]);

describe('groupAuditEvents', () => {
  it('menggabungkan transaksi + item menjadi satu kartu', () => {
    const events = groupAuditEvents([
      row({ id: 1, after: txAfter }),
      row({ id: 2, table_name: 'transaction_items', row_pk: 'item-1', after: itemAfter }),
      row({ id: 3, table_name: 'transaction_items', row_pk: 'item-2', after: itemAfter }),
    ]);

    expect(events).toHaveLength(1);
    expect(events[0].transaction_label).toBe('#A-014');
    expect(events[0].customer_name).toBe('Budi');
    expect(events[0].table_no).toBe('3');
    expect(events[0].items).toHaveLength(2);
    expect(events[0].summary).toBe('Membuat transaksi #A-014 dengan 2 item');
    expect(events[0].kinds).toContain('transaction_created');
    expect(events[0].kinds).toContain('item_added');
  });

  it('menampilkan item dihapus sebagai perubahan utama', () => {
    const events = groupAuditEvents([
      row({
        id: 1,
        action: 'delete',
        table_name: 'transaction_items',
        row_pk: 'item-1',
        before: itemAfter,
        after: null,
        transaction_id: 'tx-1',
      }),
    ], txMeta);

    expect(events[0].summary).toBe('Menghapus 1 item dari transaksi #A-014');
    expect(events[0].items[0].kind).toBe('item_deleted');
    expect(events[0].items[0].menuName).toBe('Ayam goreng');
    expect(events[0].items[0].qtyBefore).toBe(2);
  });

  it('membedakan cleanup permanen dari soft delete', () => {
    const events = groupAuditEvents([
      row({
        id: 1,
        action: 'delete',
        table_name: 'transactions',
        row_pk: 'tx-1',
        before: txAfter,
        after: null,
        transaction_id: 'tx-1',
      }),
      row({
        id: 2,
        action: 'delete',
        table_name: 'transaction_items',
        row_pk: 'item-1',
        before: itemAfter,
        after: null,
        transaction_id: 'tx-1',
      }),
    ], txMeta);

    expect(events).toHaveLength(1);
    expect(events[0].kinds).toContain('transaction_purged');
    expect(events[0].kinds).not.toContain('transaction_deleted');
    expect(events[0].summary).toBe(
      'Cleanup otomatis menghapus permanen transaksi #A-014 dan 1 item',
    );
  });

  it('soft delete tetap transaksi dihapus biasa', () => {
    const events = groupAuditEvents([
      row({
        id: 1,
        action: 'update',
        before: { ...txAfter, deleted_at: null },
        after: { ...txAfter, deleted_at: '2026-11-30T13:20:00Z' },
        changed_fields: ['deleted_at'],
      }),
    ], txMeta);

    expect(events[0].kinds).toContain('transaction_deleted');
    expect(events[0].kinds).not.toContain('transaction_purged');
    expect(events[0].summary).toBe('Menghapus transaksi #A-014 (bisa dipulihkan)');
  });

  it('mendeteksi perubahan qty item', () => {
    const events = groupAuditEvents([
      row({
        id: 1,
        action: 'update',
        table_name: 'transaction_items',
        row_pk: 'item-1',
        before: { ...itemAfter, qty: 2 },
        after: { ...itemAfter, qty: 3 },
        changed_fields: ['qty'],
        transaction_id: 'tx-1',
      }),
    ], txMeta);

    expect(events[0].summary).toBe('Mengubah 1 item di transaksi #A-014');
    expect(events[0].items[0].qtyBefore).toBe(2);
    expect(events[0].items[0].qtyAfter).toBe(3);
    expect(events[0].items[0].changedFields).toEqual(['qty']);
  });

  it('mengabaikan update item yang hanya menyentuh penanda cetak', () => {
    const events = groupAuditEvents([
      row({
        id: 1,
        action: 'update',
        table_name: 'transaction_items',
        row_pk: 'item-1',
        before: { ...itemAfter, printed_minuman_at: null },
        after: { ...itemAfter, printed_minuman_at: '2026-11-30T13:20:00Z' },
        changed_fields: ['printed_minuman_at'],
        transaction_id: 'tx-1',
      }),
    ], txMeta);

    expect(events).toEqual([]);
  });

  it('mendeteksi konfirmasi transaksi dari pending_review', () => {
    const events = groupAuditEvents([
      row({
        id: 1,
        action: 'update',
        before: {
          ...txAfter,
          status: 'pending_review',
          daily_seq: null,
          confirmed_at: null,
          created_by: null,
        },
        after: {
          ...txAfter,
          status: 'confirmed',
          confirmed_at: '2026-11-30T13:19:58Z',
          created_by: 'admin-uuid',
        },
        changed_fields: ['confirmed_at', 'created_by', 'daily_seq', 'status'],
      }),
    ], txMeta);

    expect(events[0].kinds).toContain('transaction_confirmed');
    expect(events[0].kinds).not.toContain('transaction_updated');
    expect(events[0].summary).toBe('Mengonfirmasi transaksi #A-014');
  });

  it('mendeteksi lunas dari paid_at', () => {
    const events = groupAuditEvents([
      row({
        id: 1,
        action: 'update',
        before: { ...txAfter, paid_at: null },
        after: { ...txAfter, paid_at: '2026-11-30T13:20:00Z' },
        changed_fields: ['paid_at'],
      }),
    ]);

    expect(events[0].kinds).toContain('transaction_paid');
    expect(events[0].summary).toBe('Menandai lunas transaksi #A-014');
  });

  it('memisahkan event dengan pelaku berbeda', () => {
    const events = groupAuditEvents([
      row({ id: 1, after: txAfter }),
      row({ id: 2, actor_user_id: 'other', actor_name: 'Siti', after: txAfter }),
    ]);
    expect(events).toHaveLength(2);
  });

  it('memakai label Draft kalau daily_seq belum ada', () => {
    const events = groupAuditEvents([
      row({ id: 1, after: { ...txAfter, daily_seq: null } }),
    ]);
    expect(events[0].transaction_label).toBe('Draft');
  });
});

describe('filter event', () => {
  const events = groupAuditEvents([
    row({ id: 1, after: txAfter }),
    row({
      id: 2,
      action: 'delete',
      table_name: 'transaction_items',
      row_pk: 'item-1',
      before: itemAfter,
      transaction_id: 'tx-1',
    }),
  ]);

  it('matchesKind item_deleted', () => {
    expect(matchesKind(events[0], 'item_deleted')).toBe(true);
    expect(matchesKind(events[0], 'paid')).toBe(false);
  });

  it('cleanup permanen tidak cocok dengan filter transaksi dihapus', () => {
    const [purge] = groupAuditEvents([
      row({
        id: 1,
        action: 'delete',
        table_name: 'transactions',
        row_pk: 'tx-1',
        before: txAfter,
        after: null,
        transaction_id: 'tx-1',
      }),
    ], txMeta);
    expect(matchesKind(purge, 'transaction_purged')).toBe(true);
    expect(matchesKind(purge, 'transaction_deleted')).toBe(false);
  });

  it('mencari nama pelanggan, meja, label, dan item', () => {
    expect(matchesSearch(events[0], 'Budi')).toBe(true);
    expect(matchesSearch(events[0], 'meja 3')).toBe(true);
    expect(matchesSearch(events[0], '3')).toBe(true);
    expect(matchesSearch(events[0], '#A-014')).toBe(true);
    expect(matchesSearch(events[0], 'Ayam goreng')).toBe(true);
    expect(matchesSearch(events[0], 'tidak ada')).toBe(false);
  });
});

describe('parseAuditEventFilters', () => {
  it('default 7 hari dan kind all', () => {
    const filters = parseAuditEventFilters({});
    expect(filters.kind).toBe('all');
    expect(filters.page).toBe(1);
    expect(filters.from <= filters.to).toBe(true);
  });

  it('membaca kind dan q', () => {
    const filters = parseAuditEventFilters({ kind: 'item_deleted', q: 'budi' });
    expect(filters.kind).toBe('item_deleted');
    expect(filters.q).toBe('budi');
  });

  it('kind tidak dikenal kembali ke all', () => {
    expect(parseAuditEventFilters({ kind: 'hack' }).kind).toBe('all');
  });

  it('membaca filter cleanup permanen', () => {
    expect(parseAuditEventFilters({ kind: 'transaction_purged' }).kind).toBe(
      'transaction_purged',
    );
  });
});

describe('auditPageNumbers', () => {
  it('satu halaman hanya menampilkan nomor 1', () => {
    expect(auditPageNumbers(1, 1)).toEqual([1]);
  });

  it('di awal menampilkan 1–3 lalu lompat ke halaman terakhir', () => {
    expect(auditPageNumbers(1, 10)).toEqual([1, 2, 3, 'gap', 10]);
  });

  it('di tengah menampilkan tetangga halaman aktif', () => {
    expect(auditPageNumbers(5, 10)).toEqual([1, 'gap', 4, 5, 6, 'gap', 10]);
  });

  it('di akhir menampilkan tiga halaman terakhir', () => {
    expect(auditPageNumbers(10, 10)).toEqual([1, 'gap', 8, 9, 10]);
  });

  it('halaman di luar rentang dijepit ke halaman terakhir', () => {
    expect(auditPageNumbers(99, 10)).toEqual([1, 'gap', 8, 9, 10]);
  });
});
