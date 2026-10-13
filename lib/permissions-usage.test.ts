import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PERMISSION_KEYS } from './permissions';

/**
 * Izin hantu = kunci yang bisa dicentang owner di /setup/roles tapi tidak dijaga
 * kode mana pun. Owner mengira dia membatasi sesuatu, padahal tidak.
 *
 * Yang DIBUKTIKAN test ini: tiap kunci di katalog muncul sebagai argumen literal
 * di pemanggilan salah satu fungsi gerbang (`guard`/`guardSuperadmin`/
 * `requirePermission`/`requireAnyPermission`/`can`/`canAny`) di `app`, `lib`,
 * atau `components` — bukan cuma disebut di suatu tempat. Sekadar disebut
 * (misal jadi `permission:` field yang cuma dipakai buat sembunyikan tautan/tile,
 * atau nongol di komentar/tipe) TIDAK cukup — itu filter tampilan, bukan gerbang.
 * `lib/nav-links.ts` dan `components/home-tiles.tsx` sengaja tidak diperlakukan
 * istimewa: keduanya cuma menyimpan kunci di field `permission:` lalu meneruskan
 * *variabel* ke `can`/`canAny`, jadi regex gerbang-verb di bawah otomatis tidak
 * pernah cocok di sana walau kedua file itu tidak di-skip secara eksplisit.
 *
 * Yang TIDAK dibuktikan test ini: bahwa gerbangnya benar dipasang di jalur yang
 * tepat (halaman yang tepat, method HTTP yang tepat), atau bahwa hasil `can()`
 * benar-benar dipakai untuk memblokir (bisa saja hasilnya dihitung lalu diabaikan).
 * Itu domain code review + test perilaku per fitur, bukan test generik ini.
 *
 * Sumber kebenaran katalog ada di lib/permissions.ts, jadi file itu sendiri
 * dikecualikan dari pencarian. `lib/permissions.test.ts` juga dikecualikan:
 * dia memanggil `can()`/`canAny()` langsung dengan kunci literal untuk menguji
 * fungsi itu sendiri, yang kalau ikut dihitung akan membuat kunci tampak
 * "terjaga" semata-mata karena diuji unit, bukan karena ada pemanggil gerbang
 * nyata di kode aplikasi.
 *
 * ⚠️ Jebakan regex: alternasi verb gerbang WAJIB dipagari batas identifier
 * (`(?<![A-Za-z0-9_$])` di depan). Tanpa itu, `can(`/`guard(` cocok sebagai
 * akhiran nama fungsi lain — `scan(actor, 'scan.use')` atau
 * `runScan(actor, 'scan.use')` ikut lolos, padahal `runScan()` bukan gerbang
 * izin. Ini bukan teori: `runScan(` beneran ada di repo ini dan `scan.use`
 * beneran kunci asli, cuma kebetulan belum pernah satu pemanggilan — jangan
 * pernah hapus lookbehind itu untuk "menyederhanakan" regex-nya.
 */

// (?<![A-Za-z0-9_$]) di depan alternasi verb = jaga batas identifier. Tanpa ini
// "scan(actor, 'scan.use')" atau "runScan(actor, 'scan.use')" ikut cocok cuma
// karena diakhiri huruf "can"/"guard" — false positive nyata di repo ini:
// runScan() beneran ada dan scan.use beneran kunci asli, cuma kebetulan belum
// pernah ketemu di pemanggilan yang sama. Jangan hapus lookbehind ini.
const GATE_CALL = /(?<![A-Za-z0-9_$])(guardSuperadmin|guard|requireAnyPermission|requirePermission|canAny|can)\s*\([^)]*['"]KEY['"]/;

function filesMentioning(key: string): string[] {
  try {
    const out = execFileSync(
      'grep',
      ['-rl', '--include=*.ts', '--include=*.tsx', '--fixed-strings', key, 'app', 'lib', 'components'],
      { encoding: 'utf8' },
    );
    return out.split('\n').filter(Boolean);
  } catch {
    return []; // grep keluar dengan kode 1 kalau tidak ada yang cocok
  }
}

/** File yang isinya sudah pasti bukan bukti gerbang nyata — lihat komentar di atas. */
const IGNORED = new Set([
  'lib/permissions.ts',
  'lib/permissions.test.ts',
  'lib/permissions-usage.test.ts',
]);

function isGatedIn(filePath: string, key: string): boolean {
  const content = readFileSync(filePath, 'utf8');
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(GATE_CALL.source.replace('KEY', escaped));
  return pattern.test(content);
}

describe('tidak ada izin hantu', () => {
  it.each(PERMISSION_KEYS)('%s dijaga setidaknya satu pemanggilan gerbang', (key) => {
    const candidates = filesMentioning(key).filter((f) => !IGNORED.has(f));
    const gatedIn = candidates.filter((f) => isGatedIn(f, key));
    expect(
      gatedIn.length,
      `izin "${key}" tidak pernah jadi argumen guard()/requirePermission()/requireAnyPermission()/can()/canAny() di kode aplikasi (kandidat file yang menyebutnya: ${candidates.join(', ') || '(tidak ada)'})`,
    ).toBeGreaterThan(0);
  });
});

/**
 * `proxy.ts` sengaja TIDAK menyentuh `/api/**` (lihat catatan di
 * `config.matcher`-nya): Proxy default Next 16 jalan di runtime Node dan
 * dibilling sebagai Fluid Active CPU per invocation, jadi membiarkannya ikut
 * menjaga /api berarti satu invocation + satu auth round-trip ekstra untuk
 * SETIAP request API — mahal untuk endpoint yang di-polling terus-menerus.
 *
 * Konsekuensinya: satu-satunya penjaga route API adalah route itu sendiri.
 * Test ini yang menjaga invarian itu, supaya route baru yang lupa memasang
 * gerbangnya tidak lolos ke produksi dalam keadaan terbuka.
 */
const API_DIR = 'app/api';

/** Penjaga yang dihitung: gerbang izin, pemeriksaan identitas, atau CRON_SECRET. */
const API_SELF_GUARD =
  /(?<![A-Za-z0-9_$])(guardSuperadmin|guard)\s*\(|auth\.getUser\s*\(|CRON_SECRET/;

function apiRouteFiles(): string[] {
  return readdirSync(API_DIR, { recursive: true, encoding: 'utf8' })
    .map((entry) => join(API_DIR, entry))
    .filter((entry) => entry.split(/[\\/]/).pop() === 'route.ts');
}

describe('setiap route API menjaga dirinya sendiri', () => {
  const routes = apiRouteFiles();

  it('menemukan route untuk diperiksa', () => {
    expect(routes.length).toBeGreaterThan(0);
  });

  it.each(routes)('%s memasang penjaganya sendiri', (file) => {
    expect(
      API_SELF_GUARD.test(readFileSync(file, 'utf8')),
      `${file} tidak memanggil guard()/guardSuperadmin()/auth.getUser()/CRON_SECRET — proxy tidak lagi menyentuh /api, jadi route ini tidak punya penjaga sama sekali`,
    ).toBe(true);
  });
});
