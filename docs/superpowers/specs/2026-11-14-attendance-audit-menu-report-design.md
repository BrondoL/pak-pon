# Absensi, Hapus Menu, Audit Log, Laporan Bulanan — Design Spec

**Tanggal:** 2026-11-14  
**Status:** Semua detail produk sudah dikonfirmasi, **belum diimplementasi**.  
**Paket komersial:** Rp 800.000 · estimasi 11 hari kerja  
**Dokumen penawaran:** `docs/proposal/2026-11-14-penawaran-fitur-baru.pdf`

## 1. Masalah

Aplikasi sekarang sudah punya multi-akun dan role dinamis, tapi belum punya:

1. **Absensi karyawan.** Kehadiran masih manual; owner tidak punya data telat per karyawan per bulan untuk bahan potongan gaji, dan tidak ada bukti foto/lokasi.
2. **Hapus menu permanen.** Menu hanya bisa dinonaktifkan (`is_active=false`). Menu salah input / duplikat menumpuk selamanya di master.
3. **Jejak audit transaksi.** Perubahan item dan penghapusan transaksi tidak meninggalkan catatan siapa melakukan apa. `print_history` hanya audit cetak, bukan audit data.
4. **Laporan bulanan lengkap.** `report_monthly` masih membatasi `top_items` ke 5 dan belum ada ekspor Excel.

## 2. Tujuan

- Karyawan bisa absen dari HP dengan selfie kamera depan + GPS.
- Admin bisa mengatur jam kerja, toleransi, hari kerja, lokasi, dan radius tanpa deploy.
- Owner bisa melihat rekap telat per karyawan per bulan: jumlah hari telat, total menit, tanggal.
- Karyawan bisa mengajukan koreksi lupa absen dan izin/sakit/cuti; admin menyetujui/menolak.
- Menu yang sudah nonaktif bisa dihapus permanen tanpa merusak riwayat transaksi.
- Perubahan transaksi dan item tercatat di audit log yang bisa dibaca dan diekspor.
- Laporan bulanan menampilkan semua menu dan bisa diekspor ke Excel 3 sheet.

## 3. Bukan tujuan (v1)

- Check-out / hitung jam kerja.
- Potongan gaji otomatis.
- Face recognition / liveness SDK.
- Anti-fake GPS tingkat perangkat.
- Multi-lokasi / multi-cabang.
- Reverse geocoding atau peta embed.
- Lampiran surat dokter.
- Audit untuk menu, user/role, printer, dan absensi.
- Notifikasi real-time saat item dihapus.
- Ekspor laporan harian.

## 4. Ringkasan keputusan

| Fitur | Route utama | Izin | Perubahan DB |
|---|---|---|---|
| Absensi | `/absen`, `/absen/admin`, `/setup/attendance` | `attendance.use`, `attendance.manage` | Tabel absensi + bucket `attendance` |
| Hapus menu | `/menu` | `menu.manage` / superadmin | Tidak ada migrasi; hard delete memanfaatkan FK yang sudah ada |
| Audit log | `/setup/audit` | `audit.view` | Tabel `audit_log` + trigger |
| Laporan bulanan | `/reports/monthly` | `reports.monthly.view` | Perluas `report_monthly_data` |

Keputusan lintas fitur:

- **Semua validasi bisnis di server**, bukan hanya menyembunyikan tombol.
- **Semua izin baru masuk katalog `lib/permissions.ts`** supaya bisa dicentang owner lewat `/setup/roles`.
- **Absensi memakai tanggal kalender WIB**, bukan `businessDate()` yang memakai cutoff 12:00. Shift pagi tidak boleh masuk ke hari sebelumnya.
- **Jam absensi memakai jam server**, bukan jam HP.
- **Foto selfie disimpan terpisah dari nota**, di bucket privat `attendance`, retensi 45 hari.
- **Audit ditulis oleh trigger DB**, bukan hanya oleh route handler, supaya perubahan lewat PostgREST tetap tercatat.
- **Hard delete menu aman untuk riwayat** karena `transaction_items` sudah menyimpan `menu_name_snapshot`, `unit_price_snapshot`, dan `applied_chips`.

---

## 5. Katalog izin

Tambahan di `lib/permissions.ts`:

| Kelompok | Kunci | Label | Menjaga |
|---|---|---|---|
| Absensi | `attendance.use` | Absen | Check-in, riwayat sendiri, ajukan koreksi/ketidakhadiran |
| Absensi | `attendance.manage` | Kelola absensi | Pengaturan, lihat semua, approve/reject, rekap bulanan |
| Transaksi | `audit.view` | Lihat audit | Halaman audit + ekspor CSV |

Perubahan tipe:

```ts
export type PermissionGroup =
  | 'Operasional'
  | 'Transaksi'
  | 'Laporan'
  | 'Menu'
  | 'Absensi'
  | 'Setup';
```

`components/setup/roles/roles-client.tsx` (atau path saat ini `app/(app)/setup/roles/roles-client.tsx`) harus menambahkan `'Absensi'` ke `GROUPS`.

Seed role baru di migrasi:

- `Karyawan Absensi` — hanya `attendance.use`.
- Role admin absensi tidak perlu di-seed; owner bisa membuat role sendiri dan mencentang `attendance.manage`.

Catatan:

- Superadmin otomatis punya semua izin; `can()` sudah menangani.
- `lib/permissions-usage.test.ts` akan gagal kalau kunci baru tidak dijaga kode mana pun. Setiap izin harus dipakai di `requirePermission()` / `guard()`.
- Jangan menambah izin `users.manage` / `roles.manage`; manajemen user/role tetap eksklusif superadmin.

---

## 6. Fitur 1 — Absensi karyawan

### 6.1 Alur karyawan

1. Login.
2. Jika akun hanya punya izin absensi (`attendance.use` dan/atau `attendance.manage`), `app/(app)/page.tsx` mengarahkan ke:
   - `/absen` kalau punya `attendance.use`;
   - `/absen/admin` kalau hanya `attendance.manage`.
3. Karyawan membuka `/absen`, menekan **Mulai selfie**.
4. Browser meminta izin lokasi. GPS wajib aktif; indikator langkah menunjukkan Lokasi → Selfie → Kirim.
5. Kamera depan live terbuka (`getUserMedia`, `facingMode: 'user'`) dan **preview dicerminkan** seperti selfie. Tidak ada input galeri.
6. Foto diambil ke canvas (hasil juga dicerminkan), dikompres di browser, lalu ditampilkan sebagai pratinjau.
7. Karyawan bisa **Ambil ulang** atau **Kirim absen**; baru setelah itu foto dikirim ke server bersama `lat`, `lng`, dan `accuracy`.
8. Server memakai `now()` dan zona Asia/Jakarta, memvalidasi jarak, mengunggah foto, dan menyimpan record.
9. UI menampilkan status: tepat waktu, terlambat N menit, atau ditolak karena di luar radius.
10. Karyawan bisa melihat riwayat sendiri per bulan, mengajukan koreksi, dan mengajukan ketidakhadiran.

### 6.2 Alur admin

- `/setup/attendance` — pengaturan jam masuk, toleransi, hari kerja, koordinat, radius.
- `/absen/admin` — riwayat absensi harian dengan pilih tanggal, hari sebelumnya/berikutnya, antrian koreksi, antrian ketidakhadiran, rekap bulanan.
- Tab Koreksi dan Ketidakhadiran menampilkan antrian **Menunggu** plus **Riwayat bulan ini** (disetujui/ditolak, alasan, catatan review).
- Admin **hanya menyetujui/menolak** pengajuan dan **dapat menghapus record absensi** lewat dialog konfirmasi; foto selfie ikut dihapus. Admin tidak mengedit record secara langsung.
- Rekap bulanan per karyawan hanya menampilkan ringkasan (hadir, telat, warning, total telat) + tombol **Lihat detail**.
- Halaman detail `/absen/admin/karyawan/[userId]?ym=` menampilkan absensi harian, koreksi kehadiran, dan ketidakhadiran bulan itu, beserta status/alasan/catatan review. Tombol kembali membuka tab **Rekap bulanan** pada bulan yang sama.
- Tidak ada perhitungan nominal potongan gaji.

### 6.3 Pengaturan (bukan hardcode)

Tabel `attendance_settings` singleton (`id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1)`):

| Kolom | Tipe | Default | Catatan |
|---|---|---|---|
| `shift_start` | `time NOT NULL` | `09:00` | Jam masuk WIB |
| `tolerance_minutes` | `int NOT NULL` | `10` | `CHECK >= 0` |
| `work_days` | `smallint[] NOT NULL` | `{1,2,3,4,5,6}` | 0=Minggu … 6=Sabtu |
| `latitude` | `double precision` | `NULL` | Harus diisi sebelum absen |
| `longitude` | `double precision` | `NULL` | Harus diisi sebelum absen |
| `radius_m` | `int NOT NULL` | `150` | `CHECK > 0` |
| `updated_by` | `uuid REFERENCES profiles(user_id)` | `NULL` | Siapa yang terakhir mengubah |
| `updated_at` | `timestamptz NOT NULL` | `now()` | Trigger `set_updated_at()` |

Jika `latitude`/`longitude` masih `NULL`, check-in ditolak dengan pesan “Lokasi warung belum diatur”.

### 6.4 Perhitungan telat

Aturan yang disepakati:

```text
menit_setelah_masuk = max(0, ceil((check_in - shift_start) / 1 menit))
telat               = menit_setelah_masuk > tolerance
menit_telat         = telat ? menit_setelah_masuk : 0
warning toleransi   = !telat && menit_setelah_masuk > 0
```

Contoh: shift 09:00, toleransi 10 menit.

- 09:05 → tidak telat, tapi muncul warning “5 menit setelah jam masuk, masih dalam toleransi”.
- 09:10 → tidak telat, warning “10 menit, masih dalam toleransi”.
- 09:12 → telat 12 menit (bukan 2 menit).
- 08:55 → tidak telat, tanpa warning.

Detail:

- `minutes_after_start` menyimpan `menit_setelah_masuk` untuk semua check-in, termasuk yang masih dalam toleransi.
- `late_minutes` hanya diisi kalau `is_late=true`; warning tidak dihitung sebagai telat.
- Warning toleransi hanya tampil di UI (hari ini/riwayat), tidak masuk rekap telat bulanan.
- Hanya dihitung pada `work_days`. Check-in di hari libur tetap dicatat, tapi `is_late=false` dan tanpa warning.
- `check_in` dikonversi ke WIB; tanggal absensi memakai tanggal kalender WIB, bukan `businessDate()`.
- Record menyimpan **snapshot** `shift_start_snapshot` dan `tolerance_minutes_snapshot` supaya perubahan setting di kemudian hari tidak mengubah status telat historis.
- `late_minutes` disimpan sebagai integer; UI menampilkan “X menit”.

### 6.5 GPS dan radius

- GPS wajib aktif. Jika izin lokasi ditolak / geolocation error → check-in ditolak.
- Jarak dihitung di server dengan formula Haversine.
- Toleransi akurasi:

```text
diizinkan jika distance <= radius + min(accuracy, 100 m)
```

- Jika diizinkan tetapi `accuracy > 100 m`, record disimpan dengan `needs_review = true`; admin melihat badge “perlu dicek”.
- Jika `distance > radius + min(accuracy, 100 m)` → check-in ditolak (HTTP 422) dengan jarak + akurasi di pesan.
- `accuracy` dan `distance` selalu disimpan.
- Tidak ada reverse geocoding. UI menampilkan koordinat, jarak, dan tautan Google Maps.

### 6.6 Selfie

- Kamera depan live; tidak menerima file dari galeri.
- Kompresi klien: sisi terpanjang maksimal 1024 px, kualitas ~0.7, target ± 300 KB.
- Bisa reuse `browser-image-compression` yang sudah dipakai `lib/compress.ts`, dengan fungsi baru `compressSelfie()`.
- Path storage: `attendance/<user_id>/<YYYY-MM-DD>.jpg`.
- Bucket privat; akses lewat signed URL.
- Retensi 45 hari; setelah itu file dihapus dan `photo_path` di-NULL-kan, record tetap ada.

### 6.7 Model data

Migrasi baru `0049_attendance.sql`.

Urutan pembuatan: `attendance_settings` → `attendance_corrections` → `attendance_absences` → `attendance_records`. `attendance_records.correction_id` mereferensikan tabel koreksi, jadi tabel koreksi harus dibuat lebih dulu (atau FK ditambahkan lewat `ALTER TABLE` setelahnya).

**`attendance_records`**

| Kolom | Tipe | Catatan |
|---|---|---|
| `id` | `uuid PK` | `gen_random_uuid()` |
| `user_id` | `uuid NOT NULL REFERENCES profiles(user_id) ON DELETE CASCADE` | Karyawan |
| `attendance_date` | `date NOT NULL` | Tanggal kalender WIB |
| `check_in_at` | `timestamptz NOT NULL` | Jam server |
| `latitude` | `double precision NOT NULL` | |
| `longitude` | `double precision NOT NULL` | |
| `accuracy_m` | `double precision` | |
| `distance_m` | `double precision NOT NULL` | Hasil Haversine |
| `photo_path` | `text` | Nullable setelah retensi |
| `is_late` | `boolean NOT NULL DEFAULT false` | |
| `minutes_after_start` | `int NOT NULL DEFAULT 0` | `CHECK >= 0`; diisi juga saat masih dalam toleransi |
| `late_minutes` | `int NOT NULL DEFAULT 0` | `CHECK >= 0`; 0 kalau belum lewat toleransi |
| `needs_review` | `boolean NOT NULL DEFAULT false` | Akurasi > 100 m |
| `shift_start_snapshot` | `time NOT NULL` | Snapshot setting |
| `tolerance_minutes_snapshot` | `int NOT NULL` | Snapshot setting |
| `source` | `text NOT NULL DEFAULT 'self'` | `self` / `correction` |
| `correction_id` | `uuid REFERENCES attendance_corrections(id) ON DELETE SET NULL` | |
| `created_at` | `timestamptz NOT NULL DEFAULT now()` | |

Constraint: `UNIQUE (user_id, attendance_date)` — satu check-in per hari.

**`attendance_corrections`**

| Kolom | Tipe | Catatan |
|---|---|---|
| `id` | `uuid PK` | |
| `user_id` | `uuid NOT NULL REFERENCES profiles(user_id) ON DELETE CASCADE` | |
| `attendance_date` | `date NOT NULL` | Tanggal yang dikoreksi |
| `requested_check_in_at` | `timestamptz NOT NULL` | Jam masuk yang benar |
| `reason` | `text NOT NULL` | |
| `status` | `text NOT NULL DEFAULT 'pending'` | `pending` / `approved` / `rejected` |
| `reviewed_by` | `uuid REFERENCES profiles(user_id)` | |
| `reviewed_at` | `timestamptz` | |
| `review_note` | `text` | |
| `created_at` | `timestamptz NOT NULL DEFAULT now()` | |

**`attendance_absences`**

| Kolom | Tipe | Catatan |
|---|---|---|
| `id` | `uuid PK` | |
| `user_id` | `uuid NOT NULL REFERENCES profiles(user_id) ON DELETE CASCADE` | |
| `start_date` | `date NOT NULL` | |
| `end_date` | `date NOT NULL` | `CHECK (end_date >= start_date)` |
| `type` | `text NOT NULL` | `izin` / `sakit` / `cuti` / `lainnya` |
| `reason` | `text NOT NULL` | |
| `status` | `text NOT NULL DEFAULT 'pending'` | `pending` / `approved` / `rejected` |
| `reviewed_by` | `uuid REFERENCES profiles(user_id)` | |
| `reviewed_at` | `timestamptz` | |
| `review_note` | `text` | |
| `created_at` | `timestamptz NOT NULL DEFAULT now()` | |

**Storage:** bucket privat `attendance`.

### 6.8 RLS dan keamanan

- `attendance_settings`: `SELECT` untuk `authenticated`; `INSERT/UPDATE` hanya `has_permission(auth.uid(), 'attendance.manage')` atau superadmin.
- `attendance_records`:
  - `SELECT`: baris sendiri, atau semua jika `attendance.manage`.
  - `INSERT`: hanya lewat route server dengan sesi user; policy `user_id = auth.uid()`.
  - `UPDATE/DELETE`: tidak ada untuk karyawan; koreksi yang disetujui dilakukan route dengan service-role? **Jangan** pakai service-role untuk user-facing. Gunakan RPC `attendance_approve_correction` yang `SECURITY DEFINER` + guard `attendance.manage`, atau route dengan sesi admin dan policy update khusus admin. Rekomendasi: RPC agar approve + upsert record atomik.
- `attendance_corrections` / `attendance_absences`:
  - `SELECT`: sendiri atau `attendance.manage`.
  - `INSERT`: `user_id = auth.uid()`.
  - `UPDATE`: hanya `attendance.manage` (approve/reject), dan hanya field `status`, `reviewed_by`, `reviewed_at`, `review_note`.
- Semua policy memakai `public.has_permission()`; **jangan** query `profiles` langsung di policy (rekursi RLS).
- Ambil nama karyawan untuk admin lewat RPC `attendance_employee_list()` (`SECURITY DEFINER`, guard `attendance.manage`) karena RLS `profiles` hanya mengizinkan baca sendiri/superadmin.
- Storage policy:
  - Insert/select untuk pemilik folder `<user_id>/...`.
  - Admin `attendance.manage` boleh select semua (untuk melihat foto).
  - Tidak ada akses `anon`.

### 6.9 API dan halaman

Route handler (semua memakai `newEvent()`/`evt.emit()` dan Zod):

| Method | Route | Izin | Fungsi |
|---|---|---|---|
| `POST` | `/api/attendance/check-in` | `attendance.use` | Multipart foto + lat/lng/accuracy |
| `GET` | `/api/attendance/history?ym=` | `attendance.use` | Riwayat sendiri |
| `POST` | `/api/attendance/corrections` | `attendance.use` | Ajukan koreksi |
| `POST` | `/api/attendance/absences` | `attendance.use` | Ajukan izin/sakit/cuti |
| `GET` | `/api/attendance/admin/today` | `attendance.manage` | Absensi hari ini |
| `DELETE` | `/api/attendance/records/[id]` | `attendance.manage` | Hapus record absensi + selfie |
| `PATCH` | `/api/attendance/corrections/[id]` | `attendance.manage` | Approve/reject |
| `PATCH` | `/api/attendance/absences/[id]` | `attendance.manage` | Approve/reject |
| `GET` | `/api/attendance/report?ym=&user_id=` | `attendance.manage` | Rekap bulanan |
| `GET/PATCH` | `/api/attendance/settings` | `attendance.manage` | Baca/ubah setting |
| `GET` | `/api/attendance/employees` | `attendance.manage` | Daftar karyawan via RPC |

Halaman:

- `/absen` — check-in, status hari ini, riwayat sendiri, form koreksi/ketidakhadiran.
- `/absen/admin` — tab Hari Ini / Koreksi / Ketidakhadiran / Rekap.
- `/setup/attendance` — form setting.
- Navigasi:
  - `Absen` untuk `attendance.use`.
  - `Kelola Absensi` untuk `attendance.manage`.
  - `Pengaturan Absensi` di grup Setup untuk `attendance.manage`.

### 6.10 Rekap bulanan

Gunakan SQL RPC `report_attendance_monthly(p_start date, p_end date)` agar agregasi di DB dan tidak kena cap 1000 baris.

Return:

```json
{
  "employees": [
    {
      "user_id": "...",
      "display_name": "...",
      "late_days": 4,
      "late_minutes": 37,
      "late_dates": [
        { "date": "2026-11-03", "check_in_at": "...", "late_minutes": 12 }
      ],
      "absences": [
        { "type": "sakit", "start_date": "...", "end_date": "...", "status": "approved" }
      ]
    }
  ]
}
```

- `late_days` = jumlah record `is_late=true`.
- `late_minutes` = sum `late_minutes`.
- Record yang masih dalam toleransi (`minutes_after_start > 0` tetapi `is_late=false`) **tidak** dihitung sebagai telat; warning-nya hanya tampil di riwayat/hari ini.
- Hanya record yang tidak dihapus (tidak ada soft delete di absensi).
- Filter bulan memakai tanggal kalender WIB, bukan cutoff transaksi.
- RPC dijaga `attendance.manage` (atau `SECURITY INVOKER` + RLS; pilih yang lebih sederhana dan aman). Jika `SECURITY DEFINER`, tulis penjaga `RAISE` di awal body, bukan predikat `WHERE` — pelajaran migrasi 0043.

### 6.11 Retensi

Perpanjang `/api/cron/cleanup`:

- Hapus file `attendance` dengan `attendance_date < today - 45 days`.
- Set `attendance_records.photo_path = NULL` setelah file dihapus.
- Record absensi tetap disimpan.
- Batch loop seperti cleanup foto nota; jangan select tanpa limit.

### 6.12 Edge cases

- Sudah check-in hari ini → `409 already_checked_in` + tampilkan record.
- Lokasi belum diatur → `409 location_not_configured`.
- GPS ditolak / timeout → `400 gps_required`.
- Jarak di luar batas → `422 outside_radius` + jarak/akurasi.
- Upload foto gagal → jangan insert record; tampilkan error.
- Insert record gagal setelah upload → hapus foto (best effort).
- Setting berubah setelah absen → record lama memakai snapshot; tidak berubah.
- Karyawan dinonaktifkan → tidak bisa login (perilaku `resolveActor` existing).
- Koreksi untuk tanggal yang sudah punya record → update record setelah approval, `source='correction'`, `minutes_after_start`/`late_minutes` dihitung ulang dengan snapshot setting saat approval.
- Koreksi untuk tanggal tanpa record → insert record baru setelah approval.
- Izin/sakit/cuti tidak membuat record kehadiran; muncul terpisah di rekap.
- Check-in di atas jam masuk tetapi masih dalam toleransi → bukan telat, tetap muncul warning di UI dan tidak masuk rekap telat.
- Shift melewati tengah malam → **tidak terjadi**; warung buka sore dan tutup paling malam sekitar 20:00, jadi clock-in tidak melewati tengah malam. Tidak perlu dukungan shift overnight.

### 6.13 Kriteria selesai

- [ ] Akun hanya-absensi diarahkan ke `/absen` dan tidak bisa membuka halaman kasir/laporan.
- [ ] Check-in berhasil dengan selfie kamera depan + GPS; ditolak jika GPS mati atau jarak jelas di luar radius.
- [ ] Admin bisa mengubah jam masuk, toleransi, hari kerja, koordinat, radius dari UI.
- [ ] Check-in setelah jam masuk tetapi masih dalam toleransi menampilkan warning, bukan status telat.
- [ ] Rekap bulanan benar: jumlah hari telat, total menit, tanggal; warning toleransi tidak ikut dihitung.
- [ ] Koreksi dan ketidakhadiran bisa diajukan dan di-approve/reject admin.
- [ ] Foto selfie terhapus otomatis setelah 45 hari.
- [ ] Berjalan di Chrome Android dan Safari iOS terbaru.

---

## 7. Fitur 2 — Hapus permanen menu

### 7.1 Perubahan perilaku API

Saat ini `DELETE /api/menus/[id]` hanya menjalankan `is_active=false`. Setelah fitur ini:

- **Nonaktifkan** → `PATCH /api/menus/[id]` dengan `{ is_active: false }`.
- **Hapus permanen** → `DELETE /api/menus/[id]`.

UI `components/menu-list-client.tsx` saat ini memanggil `DELETE` untuk nonaktifkan; ubah ke `PATCH`. Tidak ada pemanggil lain yang boleh memakai `DELETE` untuk nonaktifkan.

### 7.2 Syarat hard delete

`DELETE /api/menus/[id]`:

1. Guard `menu.manage` (superadmin otomatis lolos).
2. Baca menu; jika tidak ada → 404.
3. Jika `is_active=true` → `409 menu_still_active` dengan pesan “Nonaktifkan menu dulu”.
4. Hitung pemakaian di `transaction_items` yang terhubung ke `transactions.status='pending_review' AND deleted_at IS NULL`.
5. Jika ada draft → `409 menu_in_use_draft` + jumlah draft.
6. Hard delete: `.delete().eq('id', id).eq('is_active', false).select('id').single()`.
7. Return `{ ok: true }`.

Efek FK yang sudah ada:

- `transaction_items.menu_id` → `ON DELETE SET NULL`.
- `menu_chips.menu_id` → `ON DELETE CASCADE`.
- `transaction_items.menu_name_snapshot`, `unit_price_snapshot`, `applied_chips` tetap.
- Laporan yang memakai snapshot tidak berubah.

### 7.3 UI

- Menu aktif: tombol **Nonaktifkan** (PATCH).
- Menu nonaktif: tombol **Aktifkan** dan **Hapus permanen**.
- Dialog hapus menampilkan:
  - nama, kategori, harga;
  - jumlah chip yang ikut terhapus;
  - jumlah pemakaian di transaksi (dari `GET /api/menus/[id]/usage`);
  - peringatan “permanen, tidak bisa dikembalikan”.
- Tidak perlu mengetik nama menu.
- Jika 409 draft, tampilkan pesan yang menyebut jumlah draft.
- Setelah hapus, `router.refresh()`; POS yang masih memegang menu lama akan mendapat error dari server dan harus refresh.

### 7.4 API tambahan

`GET /api/menus/[id]/usage` — guard `menu.view` atau `menu.manage`:

```json
{
  "confirmed_items": 123,
  "pending_draft_items": 2,
  "pending_draft_transactions": 1
}
```

Query memakai count/agregat, bukan select semua row.

### 7.5 Edge cases

- Menu pernah dipakai transaksi confirmed → boleh dihapus; `menu_id` menjadi NULL, snapshot tetap.
- Menu dipakai draft `pending_review` → ditolak.
- Menu aktif → ditolak; harus nonaktif dulu.
- Dua admin menghapus bersamaan → yang kedua mendapat 404; UI refresh.
- Menu di keranjang POS client → POST/PATCH berikutnya gagal `unknown_menu_id`; UI menampilkan toast dan refresh.

### 7.6 Kriteria selesai

- [ ] Menu aktif tidak bisa dihapus.
- [ ] Menu nonaktif bisa dihapus permanen oleh `menu.manage`/superadmin.
- [ ] Menu yang masih dipakai draft tidak bisa dihapus.
- [ ] Riwayat transaksi confirmed tetap utuh.
- [ ] Menu yang dihapus tidak muncul lagi di master/POS.
- [ ] Nonaktifkan tetap berfungsi lewat PATCH.

---

## 8. Fitur 3 — Audit log transaksi

### 8.1 Cakupan v1

Hanya `transactions` dan `transaction_items`:

- transaksi dibuat (POS/OCR/confirm);
- transaksi diubah (customer, meja, total tulisan, bungkus, status, paid/unpaid);
- item ditambah;
- item diubah;
- item dihapus;
- transaksi soft-delete / restore;
- lunas / batal lunas.

Tidak mencakup menu, user/role, printer, absensi.

### 8.2 Model data

Migrasi `0050_audit_log.sql`:

**`audit_log`**

| Kolom | Tipe | Catatan |
|---|---|---|
| `id` | `bigserial PK` | |
| `occurred_at` | `timestamptz NOT NULL DEFAULT now()` | |
| `actor_user_id` | `uuid NULL` | `auth.uid()`; NULL untuk system |
| `actor_name` | `text NOT NULL` | Snapshot `profiles.display_name`; fallback `'Sistem'` |
| `action` | `text NOT NULL` | `insert` / `update` / `delete` |
| `table_name` | `text NOT NULL` | `transactions` / `transaction_items` |
| `row_pk` | `uuid NOT NULL` | PK row yang berubah |
| `transaction_id` | `uuid NULL` | Untuk item; untuk transaksi = `row_pk` |
| `before` | `jsonb NULL` | NULL untuk insert |
| `after` | `jsonb NULL` | NULL untuk delete |
| `changed_fields` | `text[] NULL` | Untuk update |
| `created_at` | `timestamptz NOT NULL DEFAULT now()` | |

Index: `(occurred_at DESC)`, `(transaction_id)`, `(actor_user_id)`.

### 8.3 Trigger

Fungsi generik `audit_row_change()`:

- `SECURITY DEFINER`, `SET search_path = public`.
- `auth.uid()` → actor; lookup `profiles.display_name`; fallback `'Sistem'`.
- `TG_OP`:
  - `INSERT`: `before=NULL`, `after=NEW`.
  - `UPDATE`: `before=OLD`, `after=NEW`, `changed_fields` = field yang berbeda. Kecualikan `updated_at` dari `changed_fields` supaya trigger `set_updated_at` tidak membuat setiap update terlihat mengubah field penting; `before/after` tetap menyimpan nilainya.
  - `DELETE`: `before=OLD`, `after=NULL`.
- `transaction_id`: untuk `transaction_items` ambil `COALESCE(NEW.transaction_id, OLD.transaction_id)`; untuk `transactions` = `COALESCE(NEW.id, OLD.id)`.
- Trigger `AFTER INSERT OR UPDATE OR DELETE` di kedua tabel.
- `audit_log` tidak punya policy insert/update/delete untuk `authenticated`; trigger definer yang menulis. `SELECT` hanya `audit.view`.
- Revoke `anon` + `PUBLIC` dari fungsi trigger; jangan lupa `DEFAULT PRIVILEGES` Supabase (pelajaran migrasi 0047).

Catatan: trigger akan mencatat perubahan langsung lewat PostgREST juga. Perubahan lewat service role / SQL console tanpa JWT tercatat sebagai `Sistem`.

### 8.4 Semantic diff item — wajib

`app/api/transactions/[id]/route.ts` saat ini menghapus semua item lalu insert ulang (`replaceItems`). Audit mentah akan mencatat “semua item dihapus” pada setiap edit. Ubah `replaceItems` menjadi diff:

1. Ambil existing items (sudah ada di route).
2. `computeReplaceItems()` di `lib/transactions.ts` sudah mengembalikan `rows` dengan `id` preserved.
3. Bandingkan:
   - row dengan `id` yang ada di existing → `UPDATE` **hanya field yang berubah** (`menu_id`, `qty`, `notes`, `applied_chips`, `sort_order`, `unit_price_snapshot`, `confidence`); jangan menulis ulang `printed_dapur_at` / `printed_minuman_at`.
   - existing id yang tidak ada di requested → `DELETE`.
   - row tanpa `id` → `INSERT`.
4. Jangan mengubah `printed_dapur_at` / `printed_minuman_at` untuk item yang di-update; `computeReplaceItems` sudah membawa flag lama.
5. Perilaku dari sisi kasir tetap sama.

Konsekuensi:

- Audit mencatat item yang benar-benar berubah/dihapus.
- Trigger `mark_items_printed_*` tidak lagi melihat DELETE+INSERT massal.
- Perlu test unit untuk fungsi diff murni (`buildItemDiff`) agar tidak salah klasifikasi.

Buat helper murni `diffItems(existing, computedRows)` yang mengembalikan `{ updates, deletes, inserts }` dan test di `lib/transactions.test.ts`.

### 8.5 Halaman audit

- `/setup/audit` — server component `requirePermission('audit.view')`.
- Filter: date range (default 7 hari), aktor, aksi, ID transaksi.
- Daftar: waktu, aktor, aksi, tabel, transaksi, ringkasan perubahan.
- Detail: before/after per field; untuk item hapus tampilkan menu, qty, harga, chip, catatan.
- Tautan ke `/transactions/[id]`.
- Pagination dengan `.range()` + `count: 'exact'` (jangan mengandalkan default PostgREST).
- Ekspor CSV mengikuti filter; route `GET /api/audit/export` guard `audit.view`; escape koma/quote/newline.
- Tidak ada tombol hapus/edit audit.

### 8.6 Retensi

- Perpanjang `/api/cron/cleanup`: hapus `audit_log` dengan `occurred_at < now() - 45 days`.
- Index `occurred_at` untuk query cleanup.
- Tidak ada arsip; data hilang setelah 45 hari.

### 8.7 Edge cases

- Perubahan massal (edit 10 item) menghasilkan beberapa baris audit; UI mengelompokkan berdasarkan `transaction_id` + waktu.
- `replaceItems` bukan satu transaksi DB; jika gagal di tengah, audit mencatat perubahan parsial. Perilaku existing juga tidak atomik. Catat sebagai risiko, bukan blocker.
- `actor_name` adalah snapshot; rename user tidak mengubah histori.
- `before/after` menyimpan `scan_image_path` dan field transaksi lain; tidak ada foto di audit.
- Audit tidak menyimpan IP/user-agent.
- Tidak ada notifikasi real-time.

### 8.8 Kriteria selesai

- [ ] Ubah qty item → satu catatan “item diubah”, bukan “semua item dihapus”.
- [ ] Hapus satu item → catatan menyebut item tersebut.
- [ ] Lunas, hapus transaksi, restore tercatat dengan pelaku benar.
- [ ] `audit.view` bisa membuka halaman; tanpa izin 403.
- [ ] CSV mengikuti filter.
- [ ] Record audit hilang setelah 45 hari.

---

## 9. Fitur 4 — Laporan bulanan lengkap + Excel

### 9.1 Perubahan SQL

Perluas `report_monthly_data` (migrasi `0051_report_monthly_all_items.sql`):

- Pertahankan `total`, `count`, `by_day`, `top_items` (tetap 5).
- Tambah `all_items`:
  ```json
  [
    {
      "menu_id": "uuid|null",
      "menu_name": "Ayam goreng",
      "category": "makanan|null",
      "qty": 120,
      "revenue": 1440000,
      "unit_price_avg": 12000,
      "is_active": true
    }
  ]
  ```
- Tambah `by_category`:
  ```json
  [{ "category": "makanan", "qty": 300, "revenue": 3600000 }]
  ```
- `all_items` memuat:
  - semua menu aktif saat ini, termasuk yang qty=0;
  - menu nonaktif yang masih terjual di bulan itu;
  - menu yang sudah dihapus (menu_id NULL) yang masih punya snapshot di bulan itu, kategori `null`.
- Dedupe: menu yang masih ada di `menus` dihitung berdasarkan `menu_id`; menu yang sudah dihapus dihitung berdasarkan `menu_name_snapshot`.
- Urutkan `all_items` qty desc, revenue desc, nama asc. Rank dihitung di JS (atau SQL `row_number()`).
- Jangan memakai `LIMIT` untuk `all_items`.

⚠️ `report_monthly` adalah wrapper `SECURITY DEFINER` yang memanggil `report_monthly_data`. Saat `CREATE OR REPLACE FUNCTION report_monthly_data`, ACL lama dipertahankan; tetap jalankan `REVOKE` dari `PUBLIC`, `anon`, `authenticated` dan biarkan wrapper yang di-grant. Jangan mengubah wrapper tanpa alasan.

### 9.2 Halaman

- `/reports/monthly`:
  - Top 5 tetap sebagai highlight.
  - Tambah kartu metrik: total omzet, transaksi, total qty, rata-rata omzet/hari, rata-rata per transaksi, hari terbaik.
  - Tambah perbandingan bulan sebelumnya (omzet, transaksi, qty, delta %). Ambil dengan memanggil RPC bulan ini + bulan sebelumnya (dua panggilan), bukan mengubah signature RPC.
  - Tambah breakdown kategori.
  - Tambah tabel semua menu: rank, menu, kategori, qty, omzet, kontribusi %, harga rata-rata.
  - Tombol **Unduh Excel**.
- `components/monthly-chart.tsx` diperluas dengan props `allItems`, `byCategory`, `previous`, `exportHref`. Bisa juga dipecah menjadi komponen tabel baru agar chart tetap fokus.

### 9.3 Ekspor Excel

Route `GET /api/reports/monthly/export?ym=YYYY-MM`:

- Guard `reports.monthly.view`.
- Validasi `ym` dengan `parseYm`.
- Ambil RPC bulan ini + bulan sebelumnya.
- Generate `.xlsx` dengan `exceljs` (tambahkan dependency).
- Response:
  - `Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`
  - `Content-Disposition: attachment; filename="laporan-bulanan-YYYY-MM.xlsx"`
- Sheet:
  1. **Ringkasan** — bulan, total omzet, transaksi, qty, rata-rata/hari, rata-rata/transaksi, hari terbaik, perbandingan bulan sebelumnya, breakdown kategori.
  2. **Harian** — tanggal, transaksi, omzet.
  3. **Menu** — rank, menu, kategori, qty, omzet, kontribusi %, harga rata-rata.
- Angka memakai integer rupiah; format kolom omzet `#,##0`.
- Tidak ada ekspor laporan harian.

### 9.4 Edge cases

- Bulan tanpa transaksi → file tetap bisa diunduh? Rekomendasi: tombol tetap ada, file berisi nol dan daftar menu aktif qty 0.
- Menu aktif tanpa penjualan → muncul qty 0.
- Menu dihapus → nama snapshot + kategori “Tanpa kategori”.
- Menu diganti nama di tengah bulan → bisa muncul dua baris (snapshot lama & nama baru) untuk menu_id yang sama; ini diterima dan diberi catatan di UI.
- PostgREST row cap tidak relevan karena agregasi SQL; `all_items` mungkin >1000? Jaga tetap <1000 atau gunakan JSON agregat (satu row).
- Akses export tanpa izin → 403.
- `exceljs` gagal → 500 + wide-event.

### 9.5 Kriteria selesai

- [ ] Halaman menampilkan semua menu, bukan hanya 5.
- [ ] Menu aktif qty 0 dan menu nonaktif yang terjual ikut.
- [ ] Top 5 tetap ada.
- [ ] File Excel 3 sheet bisa diunduh dan angkanya sama dengan halaman.
- [ ] Tidak ada data terpotong.
- [ ] Hanya laporan bulanan yang punya ekspor.

---

## 10. Perubahan lintas fitur

### 10.1 Navigasi dan redirect

- `lib/nav-links.ts`:
  - `NAV_LINKS`: tambah `{ href: '/absen', label: 'Absen', permission: 'attendance.use' }` dan `{ href: '/absen/admin', label: 'Kelola Absensi', permission: 'attendance.manage' }`.
  - Urutan final: operasional (Scan, POS, Monitor, History, Laporan, Menu) dulu; Absensi di ujung kanan karena fitur pendukung.
  - `SETUP_LINKS`: tambah `{ href: '/setup/attendance', label: 'Pengaturan Absensi', permission: 'attendance.manage' }` dan `{ href: '/setup/audit', label: 'Audit Log', permission: 'audit.view' }`.
  - Pengaturan dikelompokkan (Absensi, Transaksi, Sistem, Akses); user + keluar ada di dropdown akun.
- `app/(app)/page.tsx`: sebelum render beranda, jika actor hanya punya izin absensi:
  - `attendance.use` → `redirect('/absen')`;
  - hanya `attendance.manage` → `redirect('/absen/admin')`.
- Jangan ubah `proxy.ts` untuk query DB; redirect izin di server component (pola existing).

### 10.2 Cron cleanup

`app/api/cron/cleanup/route.ts` diperluas:

- Foto absensi > 45 hari → hapus storage + NULL `photo_path`.
- `audit_log` > 45 hari → delete.
- Tetap batch loop dan wide-event counters.

### 10.3 Logging

Semua route baru mengikuti `docs/logging.md`:

- `newEvent()` di awal.
- `tagStatus()`.
- `evt.error()` untuk error.
- `evt.emit()` di `finally`.
- Jangan log foto/koordinat mentah di wide-event; cukup status, jarak, akurasi, late_minutes.

### 10.4 Migrasi dan ACL

- Nomor migrasi baru setelah `0048`.
- Setiap fungsi baru:
  - `REVOKE` dari `PUBLIC` **dan** `anon` (Supabase default privileges memberi `anon` EXECUTE per-role; pelajaran migrasi 0047).
  - Grant hanya ke role yang perlu.
- `SECURITY DEFINER` wajib `SET search_path = public`.
- Policy baru memakai `public.has_permission()`; jangan query `profiles` langsung di policy.
- Storage bucket baru `attendance` privat; policy tidak untuk `anon`.

### 10.5 Test

- Unit test murni:
  - Haversine / `computeDistanceMeters()`.
  - `computeLateMinutes(shiftStart, tolerance, checkIn, workDay)`.
  - `isAttendanceOnly(actor)`.
  - `diffItems()`.
  - CSV escape.
- `lib/permissions-usage.test.ts` harus tetap lulus; setiap izin baru dipakai.
- Tidak ada test integrasi DB di repo ini; verifikasi manual Supabase untuk RLS/trigger.
- `npm run test` dan `npm run lint` setelah implementasi.

---

## 11. Rencana implementasi (garis besar)

Tidak dikerjakan sekarang. Urutan yang disarankan:

1. **Fondasi izin + absensi core** — katalog izin, role seed, migrasi `attendance_settings`/`records`, halaman `/absen`, API check-in, kompresi selfie, redirect/nav.
2. **Workflow absensi** — koreksi, ketidakhadiran, approve/reject, `/absen/admin`, rekap bulanan, pengaturan `/setup/attendance`.
3. **Hapus menu** — PATCH nonaktifkan, DELETE hard delete, usage API, dialog UI.
4. **Audit log** — migrasi `audit_log` + trigger, diff `replaceItems`, halaman `/setup/audit`, CSV, cron retention.
5. **Laporan bulanan** — RPC `all_items`/`by_category`, UI tabel + metrik, route export Excel, dependency `exceljs`.

Estimasi total 11 hari kerja; absensi 5 hari, audit 3 hari, laporan 2 hari, hapus menu 1 hari.

---

## 12. Risiko dan keputusan yang diterima

| Risiko | Mitigasi / keputusan |
|---|---|
| GPS dalam ruangan meleset | Radius 150 m + toleransi akurasi; `needs_review` untuk akurasi > 100 m |
| Fake GPS | Tidak bisa dicegah penuh di browser; validasi server hanya koordinat/akurasi/radius |
| Selfie bukan live | Paksa `getUserMedia`; tidak ada input galeri. Determined user tetap bisa memalsukan kamera |
| Karyawan lupa absen | Koreksi + approval admin |
| Absensi dobel | Unique `(user_id, attendance_date)` + 409 |
| Setting berubah mengubah histori | Snapshot shift/tolerance di record |
| Item edit menghapus semua | Refactor `replaceItems` jadi diff |
| Audit trigger membanjiri log | Diff + UI grouping; retensi 45 hari |
| `replaceItems` tidak atomik | Sama seperti existing; audit bisa parsial jika gagal di tengah |
| RLS `profiles` tidak bisa dibaca admin absensi | RPC `attendance_employee_list()` SECURITY DEFINER + guard |
| Menu dihapus saat masih di keranjang POS | Server menolak `unknown_menu_id`; UI refresh |
| Karyawan bisa insert absensi langsung lewat PostgREST | RLS absensi sengaja permisif seperti `transactions`; validasi UI ada di server. Kalau ingin ditutup total, pindahkan insert ke RPC `SECURITY DEFINER` |
| Hard delete menu menghapus chip | Disengaja; chip snapshot di transaksi tetap |
| `report_monthly_data` ACL | REVOKE eksplisit dari PUBLIC/anon/authenticated; wrapper tetap |
| Excel dependency baru | `exceljs`; server-side agar bundle client tidak membesar |

---

## 13. Keputusan final

Semua pertanyaan produk sudah dijawab.

| # | Keputusan |
|---:|---|
| 1 | **Izin/sakit/cuti butuh approval admin.** Admin hanya approve/reject; tidak mengedit record. |
| 2 | **GPS di luar radius:** tolak kalau jelas di luar `radius + toleransi akurasi`. Akurasi buruk yang masih di dalam radius tetap diterima dan ditandai `needs_review`. |
| 3 | **Menit telat dihitung dari jam masuk, termasuk toleransi.** Ada warning kalau check-in di atas jam masuk tetapi masih dalam toleransi; warning bukan telat dan tidak masuk rekap. Contoh: 09:05 → warning 5 menit; 09:12 → telat 12 menit. |
| 4 | **Rentang tanggal koreksi bebas.** Admin yang memutuskan lewat approval. |
| 5 | **Lampiran surat dokter belum di v1.** Hanya teks alasan. |
| 6 | **Tidak ada shift melewati tengah malam.** Warung buka sore dan tutup paling malam sekitar 20:00; clock-in tidak melewati tengah malam. |

---

## 14. File yang akan tersentuh

Perkiraan, bukan daftar final:

**Baru**

- `supabase/migrations/0049_attendance.sql`
- `supabase/migrations/0050_audit_log.sql`
- `supabase/migrations/0051_report_monthly_all_items.sql`
- `app/(app)/absen/page.tsx`
- `app/(app)/absen/absen-client.tsx`
- `app/(app)/absen/admin/page.tsx`
- `app/(app)/absen/admin/admin-client.tsx`
- `app/(app)/setup/attendance/page.tsx`
- `app/(app)/setup/attendance/attendance-settings-form.tsx`
- `app/(app)/setup/audit/page.tsx`
- `app/(app)/setup/audit/audit-client.tsx`
- `app/api/attendance/**`
- `app/api/audit/**`
- `app/api/reports/monthly/export/route.ts`
- `lib/attendance.ts` (fungsi murni: Haversine, late, attendance-only)
- `lib/audit-csv.ts`
- `components/attendance/**`
- `components/audit/**`
- `components/monthly-menu-table.tsx`

**Diubah**

- `lib/permissions.ts`
- `lib/permissions-usage.test.ts`
- `lib/nav-links.ts`
- `lib/transactions.ts` + `lib/transactions.test.ts`
- `app/(app)/page.tsx`
- `app/(app)/reports/monthly/page.tsx`
- `components/monthly-chart.tsx`
- `app/api/transactions/[id]/route.ts`
- `app/api/menus/[id]/route.ts`
- `app/api/menus/_schemas.ts` (jika perlu)
- `app/(app)/menu/menu-list-client.tsx`
- `app/(app)/setup/roles/roles-client.tsx`
- `app/api/cron/cleanup/route.ts`
- `package.json` (`exceljs`)
- `docs/tasks.md` (setelah implementasi)
