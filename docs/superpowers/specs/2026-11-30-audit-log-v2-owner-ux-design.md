# Audit Log v2 — Owner-Friendly UX — Design Spec

**Tanggal:** 2026-11-30  
**Status:** Diimplementasi & live di production 2026-11-30; UAT owner dengan Supri pending  
**Tujuan:** Membuat audit log bisa dipahami owner non-IT tanpa membuka JSON atau memahami istilah database.

## 1. Masalah

Audit log v1 sudah mencatat perubahan dengan benar, tetapi tampilannya masih untuk developer:

- Label `INSERT`, `UPDATE`, `DELETE`.
- Nama tabel `transaction_items`.
- `row 9d213c8d` dan UUID transaksi.
- `before / after` berupa JSON mentah.
- Satu transaksi dengan 4 item muncul sebagai **5 baris terpisah** (1 transaksi + 4 item).
- Filter utama meminta `ID transaksi` berupa UUID.

Owner tidak bisa menjawab pertanyaan sederhana dalam beberapa detik:

> “Siapa yang menghapus item di transaksi meja 3 tadi?”

## 2. Tujuan

- Satu kejadian transaksi = satu kartu yang bisa dibaca manusia.
- Item yang dihapus langsung terlihat, bukan tersembunyi di JSON.
- Owner bisa mencari berdasarkan nama pelanggan, nomor meja, atau nomor transaksi harian.
- Detail teknis tetap tersedia, tapi tidak mendominasi.
- Tidak mengubah data audit yang sudah dicatat; fokus v2 adalah **presentasi dan pengelompokan**.

## 3. Bukan tujuan

- Backfill audit sebelum migrasi 0050.
- Audit untuk menu, user/role, printer, atau absensi.
- Notifikasi real-time.
- Perubahan pada trigger audit atau tabel `audit_log`.
- Memperpanjang retensi 45 hari.

## 4. Prinsip UX

1. **Bahasa manusia dulu.** “Dibuat”, “Diubah”, “Dihapus”, “Ditandai lunas”.
2. **Grouping.** Row database digabung menjadi satu event per transaksi + pelaku + waktu.
3. **Ringkasan langsung terlihat.** Item yang dihapus/diubah tampil sebagai baris tersendiri di kartu.
4. **Detail teknis opsional.** JSON hanya di balik “Lihat detail teknis”.
5. **Filter yang dipakai owner.** Nama pelanggan, meja, nomor transaksi harian, nama pelaku, jenis aksi.
6. **Warna untuk risiko.** Merah = penghapusan, kuning = perubahan, hijau = pembuatan/pemulihan.

## 5. Bentuk tampilan

### 5.1 Ringkasan atas

```text
Riwayat perubahan transaksi
7 hari terakhir · 45 hari retensi

[ Hari ini ] [ 7 hari ] [ 30 hari ]
Pelaku: Semua orang ▾    Jenis: Semua perubahan ▾
Cari: nama pelanggan / meja / nomor transaksi

2 item dihapus · 1 transaksi dihapus · 5 transaksi diubah
```

Angka ringkasan dihitung dari filter yang sedang aktif.

### 5.2 Kartu event

Contoh item dihapus:

```text
[ HAPUS ITEM ]  20.25 · Admin
Transaksi #A-014 · Meja 3 · Budi · Rp 120.000

Menghapus 2 item:
  • Ayam goreng ×2 — Rp 38.000
  • Es teh ×1 — Rp 6.000

[ Buka transaksi ]   [ Lihat detail teknis ▾ ]
```

Contoh transaksi dibuat:

```text
[ BUAT TRANSAKSI ]  20.19 · Admin
Transaksi #A-014 · Meja 3 · Budi · Rp 120.000

Membuat transaksi dengan 4 item:
  • Nasi ×4 — Rp 28.000
  • Pecel Lele ×4 — Rp 64.000
  • Es Teh ×4 — Rp 24.000
  • Tahu Tempe ×2 — Rp 4.000
```

Contoh perubahan qty:

```text
[ UBAH ITEM ]  20.28 · Admin
Transaksi #A-014 · Meja 3 · Budi

Es Teh: qty 3 → 4
Total transaksi: Rp 114.000 → Rp 120.000
```

Contoh lunas:

```text
[ LUNAS ]  20.31 · Admin
Transaksi #A-014 · Meja 3 · Budi · Rp 120.000

Ditandai lunas.
```

### 5.3 Detail teknis

Di balik `<details>`:

- Nama tabel, row id, changed fields.
- JSON before/after.
- Actor user id.

Tidak ada UUID di tampilan default.

## 6. Pengelompokan event

Sumber data tetap `audit_log`. Tidak perlu migrasi baru.

### 6.1 Aturan grouping v2

Grouping dilakukan di server/API, bukan di SQL trigger:

- Kunci: `transaction_id` + `actor_user_id` + bucket waktu.
- Bucket waktu: **10 detik** (cukup untuk satu aksi simpan yang menulis header + beberapa item; tidak menggabungkan edit yang terpisah puluhan detik).
- Urutkan baris dalam grup berdasarkan `occurred_at` lalu `id`.
- Event types:
  - `transaction_created` — ada row `transactions` action `insert`.
  - `transaction_confirmed` — status `pending_review` → `confirmed` (review selesai).
  - `transaction_updated` — row `transactions` action `update` di luar field teknis/lifecycle (`status`, `daily_seq`, `confirmed_at`, `created_by`, scan image) dan di luar `paid_at`/`deleted_at` saja.
  - `transaction_paid` / `transaction_unpaid` — changed field `paid_at`.
  - `transaction_deleted` / `transaction_restored` — changed field `deleted_at`.
  - `item_added` — `transaction_items` insert.
  - `item_updated` — `transaction_items` update.
  - `item_deleted` — `transaction_items` delete.
- Satu grup bisa berisi beberapa event type; kartu menampilkan yang paling penting lebih dulu:
  1. item dihapus,
  2. transaksi dihapus,
  3. item diubah,
  4. konfirmasi,
  5. transaksi diubah,
  6. item ditambah,
  7. dibuat/dipulihkan/lunas.

### 6.2 Metadata transaksi

- Nomor transaksi: `daily_seq` → tampil `#A-014`; kalau NULL → `Draft`.
- Nama pelanggan/meja/total: ambil dari `before`/`after` audit, fallback ke tabel `transactions` saat ini.
- Untuk transaksi yang sudah dihapus, tetap tampil dari snapshot audit.

### 6.3 API

`GET /api/audit/events`

Query:

- `from`, `to`
- `actor` (nama atau user id)
- `kind` (`all`, `item_deleted`, `transaction_deleted`, `updated`, `created`, `paid`)
- `q` (nama pelanggan, meja, daily_seq)
- `page`, `page_size`

Response:

```json
{
  "events": [
    {
      "id": "group-...",
      "occurred_at": "...",
      "actor_name": "Admin",
      "transaction_id": "...",
      "transaction_label": "#A-014",
      "customer_name": "Budi",
      "table_no": "3",
      "total": 120000,
      "kinds": ["item_deleted", "transaction_updated"],
      "summary": "Menghapus 2 item dari transaksi #A-014",
      "changes": [
        {
          "kind": "item_deleted",
          "menu_name": "Ayam goreng",
          "qty": 2,
          "unit_price": 19000,
          "notes": null,
          "chips": []
        }
      ],
      "raw": { "...": "hanya dikirim kalau include_raw=1" }
    }
  ],
  "total_groups": 12,
  "page": 1,
  "page_size": 20,
  "summary": {
    "items_deleted": 2,
    "transactions_deleted": 1,
    "transactions_updated": 5
  }
}
```

- `include_raw=1` hanya dipakai saat user membuka “Detail teknis” (atau data raw sudah ada di response dengan ukuran kecil).
- CSV export tetap memakai `/api/audit/export` yang sudah ada.

## 7. Filter dan pencarian

- Preset: Hari ini, 7 hari, 30 hari.
- Pelaku: dropdown nama dari audit (bukan input UUID).
- Jenis: Semua perubahan, Item dihapus, Transaksi dihapus, Diubah, Dibuat, Lunas.
- Pencarian bebas: nama pelanggan, nomor meja, `daily_seq` (`A-014`, `14`, `#A-014`).
- Filter ID transaksi UUID dipindah ke “Filter lanjutan” dan tidak ditampilkan default.

## 8. Ringkasan sensitif

Di atas daftar, tampilkan angka dari filter aktif:

- `item dihapus`
- `transaksi dihapus`
- `transaksi diubah`
- `transaksi dibuat`

Ini menjawab kekhawatiran owner tanpa harus membaca setiap kartu.

## 9. Acceptance criteria

- [ ] Satu transaksi dengan 4 item muncul sebagai **satu kartu**, bukan 5 baris.
- [ ] Item yang dihapus terlihat di badan kartu tanpa membuka detail.
- [ ] Tidak ada `INSERT/UPDATE/DELETE`, `transaction_items`, UUID, atau JSON di tampilan default.
- [ ] Owner bisa mencari transaksi lewat nama pelanggan, meja, atau `#A-014`.
- [ ] Filter preset Hari ini/7 hari/30 hari berfungsi.
- [ ] Ringkasan “item dihapus” akurat untuk filter aktif.
- [ ] Detail teknis tetap tersedia di balik expand.
- [ ] Ekspor CSV tetap berfungsi.
- [ ] Retensi 45 hari tetap berlaku.

## 10. Uji pemahaman owner

Minta owner membuka satu kartu dan jawab:

1. “Siapa yang melakukan?”
2. “Transaksi mana?”
3. “Apa yang dihapus?”
4. “Kapan?”

Target: keempat jawaban terlihat tanpa membuka detail teknis dan tanpa bertanya ke developer.

## 11. Implementasi (2026-11-30)

1. ✅ Helper murni `groupAuditEvents()` + test (grouping, summary, item extraction).
2. ✅ API `/api/audit/events`; halaman server memakai helper yang sama.
3. ✅ Kartu event + filter baru di `/setup/audit`; JSON di balik “Lihat detail teknis”.
4. ✅ CSV tetap lewat `/api/audit/export`.
5. ✅ Penanda cetak (`printed_dapur_at`, `printed_minuman_at`) tidak diaudit — bukan perubahan isi pesanan.
6. ✅ Timeline “Riwayat perubahan” collapsible di detail transaksi, khusus `audit.view`.
7. ⏳ UAT owner dengan akun Supri (superadmin sementara), lalu kembalikan role Supri.

Catatan deploy 2026-11-30:

- Baris audit lama dari `replaceItems` delete-all + insert-all sudah dihapus
  (490 baris sebelum deploy).
- Update yang hanya menyentuh penanda cetak (`printed_dapur_at`,
  `printed_minuman_at`) tidak lagi diaudit lewat migrasi `0052`; 18 baris
  print-only lama juga dihapus.
- 95 baris setelah deploy dipertahankan sebagai riwayat bersih.
- Konsekuensi: aksi cetak tidak muncul di audit. Kalau nanti dibutuhkan, buat
  event cetak terpisah, bukan “Ubah item”.

## 12. Risiko

| Risiko | Mitigasi |
|---|---|
| Dua edit berbeda oleh orang sama dalam 10 detik tergabung | Tampilkan detail perubahan di dalam kartu; bucket bisa diperkecil |
| Metadata transaksi berubah setelah audit | Prioritaskan `before`/`after` snapshot audit |
| `daily_seq` NULL untuk draft | Tampilkan “Draft” + id pendek, bukan UUID penuh |
| Response grouping besar | Batasi page size dan kirim raw hanya saat diminta |
| Audit lama sebelum 0050 tidak ada | Jelaskan retensi & mulai audit; tidak ada backfill |

## 13. Catatan terpisah: logout akun

Ini **bukan** bagian audit log v2, tetapi ditemukan saat investigasi:

- Log Supabase Auth 24 jam terakhir menunjukkan:
  - `POST /token` 400 `refresh_token_not_found` (5 kejadian).
  - `GET /user` 403 `session_not_found` (18 kejadian).
- Pola ini konsisten dengan refresh token yang sudah dipakai/dirotasi lalu dipakai lagi, atau sesi yang tidak tersimpan.
- Kemungkinan pemicu: beberapa tab/perangkat memakai akun yang sama, login bergantian di browser yang sama, atau request paralel yang memicu refresh bersamaan.
- Perbaikan auth harus menjadi pekerjaan terpisah; jangan dicampur dengan audit log v2.
- Supri saat ini superadmin sementara; kembalikan ke `Karyawan Absensi` setelah UAT.
