import { can, type Actor } from './permissions';

const WIB_OFFSET_MS = 7 * 3600 * 1000;

export type AttendanceLateResult = {
  /** Tanggal kalender WIB, "YYYY-MM-DD". */
  date: string;
  /** 0=Minggu ... 6=Sabtu, dalam WIB. */
  dayOfWeek: number;
  isWorkDay: boolean;
  /** Sudah lewat jam masuk berapa menit (dibulatkan ke atas). 0 kalau belum. */
  minutesAfterStart: number;
  isLate: boolean;
  /** 0 kalau masih dalam toleransi. */
  lateMinutes: number;
  /** Check-in setelah jam masuk tapi belum lewat toleransi. */
  withinToleranceWarning: boolean;
};

/**
 * Parse "HH:MM" atau "HH:MM:SS" ke menit sejak tengah malam.
 * Nilai detik ikut dihitung sebagai pecahan menit.
 */
export function parseTimeToMinutes(value: string): number {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(value.trim());
  if (!m) throw new Error(`invalid_time: ${value}`);
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  const second = Number(m[3] ?? '0');
  if (hour > 23 || minute > 59 || second > 59) {
    throw new Error(`invalid_time: ${value}`);
  }
  return hour * 60 + minute + second / 60;
}

/** Tanggal kalender WIB dari sebuah timestamp. */
export function wibDate(ts: Date): string {
  return new Date(ts.getTime() + WIB_OFFSET_MS).toISOString().slice(0, 10);
}

/** Hari WIB: 0=Minggu ... 6=Sabtu. */
export function wibDayOfWeek(ts: Date): number {
  return new Date(ts.getTime() + WIB_OFFSET_MS).getUTCDay();
}

/**
 * Hitung status telat. Aturan final:
 * - menit_setelah_masuk = ceil(check_in - shift_start), minimal 0
 * - telat kalau menit_setelah_masuk > toleransi
 * - menit_telat = menit_setelah_masuk kalau telat, kalau tidak 0
 * - warning kalau sudah lewat jam masuk tapi masih dalam toleransi
 *
 * Hari libur tidak dihitung telat dan tidak memunculkan warning.
 */
export function computeAttendanceStatus(input: {
  shiftStart: string;
  toleranceMinutes: number;
  checkInAt: Date;
  workDays: number[];
}): AttendanceLateResult {
  const shiftMinutes = parseTimeToMinutes(input.shiftStart);
  const wib = new Date(input.checkInAt.getTime() + WIB_OFFSET_MS);
  const dayOfWeek = wib.getUTCDay();
  const minutesOfDay =
    wib.getUTCHours() * 60 + wib.getUTCMinutes() + wib.getUTCSeconds() / 60;
  const isWorkDay = input.workDays.includes(dayOfWeek);
  const raw = isWorkDay ? minutesOfDay - shiftMinutes : 0;
  const minutesAfterStart = raw > 0 ? Math.ceil(raw) : 0;
  const isLate = input.toleranceMinutes >= 0 && minutesAfterStart > input.toleranceMinutes;

  return {
    date: wib.toISOString().slice(0, 10),
    dayOfWeek,
    isWorkDay,
    minutesAfterStart,
    isLate,
    lateMinutes: isLate ? minutesAfterStart : 0,
    withinToleranceWarning: isWorkDay && !isLate && minutesAfterStart > 0,
  };
}

/** Jarak dua koordinat dalam meter (Haversine). */
export function haversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const earthRadiusM = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * earthRadiusM * Math.asin(Math.sqrt(a));
}

/**
 * Toleransi akurasi GPS: akurasi buruk boleh melebarkan radius, tapi maksimal
 * 100 m. Di luar itu tetap dianggap di luar radius.
 */
export function allowedDistanceMeters(radiusM: number, accuracyM: number | null | undefined): number {
  const accuracy = Number.isFinite(accuracyM) ? Math.max(0, accuracyM as number) : 0;
  return radiusM + Math.min(accuracy, 100);
}

export function isWithinAttendanceRadius(input: {
  distanceM: number;
  accuracyM: number | null | undefined;
  radiusM: number;
}): boolean {
  return input.distanceM <= allowedDistanceMeters(input.radiusM, input.accuracyM);
}

export function formatMinutes(totalMinutes: number): string {
  const n = Math.max(0, Math.trunc(totalMinutes));
  if (n < 60) return `${n} menit`;
  const h = Math.floor(n / 60);
  const m = n % 60;
  return m === 0 ? `${h} jam` : `${h} jam ${m} menit`;
}

export function isValidLatitude(v: number): boolean {
  return Number.isFinite(v) && v >= -90 && v <= 90;
}

export function isValidLongitude(v: number): boolean {
  return Number.isFinite(v) && v >= -180 && v <= 180;
}

/** Gabungkan tanggal + jam WIB menjadi Date. */
export function combineWibDateTime(date: string, time: string): Date {
  const ts = new Date(`${date}T${time}:00+07:00`);
  if (Number.isNaN(ts.getTime())) throw new Error(`invalid_wib_datetime: ${date} ${time}`);
  return ts;
}

/** Rentang tanggal kalender [start, end) untuk "YYYY-MM". */
export function wibMonthRange(ym: string): { start: string; end: string } {
  const [yStr, mStr] = ym.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  if (!Number.isInteger(y) || !Number.isInteger(m) || m < 1 || m > 12) {
    throw new Error(`invalid_ym: ${ym}`);
  }
  const next = new Date(Date.UTC(y, m, 1));
  return { start: `${ym}-01`, end: next.toISOString().slice(0, 10) };
}

/**
 * Akun yang hanya punya izin absensi tidak perlu melihat beranda.
 * - punya attendance.use → /absen
 * - hanya attendance.manage → /absen/admin
 * - punya izin lain atau superadmin → null (beranda biasa)
 */
export function attendanceLanding(actor: Actor | null): '/absen' | '/absen/admin' | null {
  if (!actor || actor.isSuperadmin) return null;
  const canUse = can(actor, 'attendance.use');
  const canManage = can(actor, 'attendance.manage');
  if (!canUse && !canManage) return null;

  const hasOther = Array.from(actor.permissions).some(
    (key) => key !== 'attendance.use' && key !== 'attendance.manage',
  );
  if (hasOther) return null;
  return canUse ? '/absen' : '/absen/admin';
}
