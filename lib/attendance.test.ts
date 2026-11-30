import { describe, it, expect } from 'vitest';
import {
  allowedDistanceMeters,
  attendanceLanding,
  computeAttendanceStatus,
  formatMinutes,
  combineWibDateTime,
  haversineMeters,
  isWithinAttendanceRadius,
  isValidLatitude,
  isValidLongitude,
  parseTimeToMinutes,
  wibDate,
  wibDayOfWeek,
  wibMonthRange,
} from './attendance';
import { resolveActor, type Actor, type ProfileRow } from './permissions';

/** 2026-11-14 09:00 WIB = 2026-11-14T02:00:00Z */
function wib(isoLocal: string): Date {
  return new Date(`${isoLocal}+07:00`);
}

function actor(permissions: string[], over: Partial<ProfileRow> = {}): Actor {
  const row: ProfileRow = {
    user_id: 'u1',
    display_name: 'Karyawan',
    is_superadmin: false,
    is_active: true,
    role_id: 'r1',
    roles: { name: 'Karyawan Absensi', role_permissions: permissions.map((p) => ({ permission_key: p })) },
    ...over,
  };
  const resolved = resolveActor(row);
  if (!resolved) throw new Error('actor expected');
  return resolved;
}

describe('parseTimeToMinutes', () => {
  it('parses HH:MM and HH:MM:SS', () => {
    expect(parseTimeToMinutes('09:00')).toBe(540);
    expect(parseTimeToMinutes('9:05')).toBe(545);
    expect(parseTimeToMinutes('09:12:30')).toBe(552.5);
  });

  it('rejects invalid time', () => {
    expect(() => parseTimeToMinutes('24:00')).toThrow();
    expect(() => parseTimeToMinutes('09:60')).toThrow();
    expect(() => parseTimeToMinutes('pagi')).toThrow();
  });
});

describe('WIB date helpers', () => {
  it('uses WIB calendar date, not UTC', () => {
    const ts = new Date('2026-11-13T18:30:00Z'); // 01:30 WIB, 14 Nov
    expect(wibDate(ts)).toBe('2026-11-14');
    expect(wibDayOfWeek(ts)).toBe(6); // Saturday
  });
});

describe('computeAttendanceStatus', () => {
  const base = {
    shiftStart: '09:00',
    toleranceMinutes: 10,
    workDays: [1, 2, 3, 4, 5, 6],
  };

  it('tepat waktu sebelum jam masuk', () => {
    const s = computeAttendanceStatus({ ...base, checkInAt: wib('2026-11-14T08:55:00') });
    expect(s.isLate).toBe(false);
    expect(s.lateMinutes).toBe(0);
    expect(s.minutesAfterStart).toBe(0);
    expect(s.withinToleranceWarning).toBe(false);
  });

  it('warning kalau lewat jam masuk tapi masih dalam toleransi', () => {
    const s = computeAttendanceStatus({ ...base, checkInAt: wib('2026-11-14T09:05:00') });
    expect(s.isLate).toBe(false);
    expect(s.lateMinutes).toBe(0);
    expect(s.minutesAfterStart).toBe(5);
    expect(s.withinToleranceWarning).toBe(true);
  });

  it('warning di batas toleransi', () => {
    const s = computeAttendanceStatus({ ...base, checkInAt: wib('2026-11-14T09:10:00') });
    expect(s.isLate).toBe(false);
    expect(s.minutesAfterStart).toBe(10);
    expect(s.withinToleranceWarning).toBe(true);
  });

  it('telat dihitung dari jam masuk, bukan kelebihan toleransi', () => {
    const s = computeAttendanceStatus({ ...base, checkInAt: wib('2026-11-14T09:12:00') });
    expect(s.isLate).toBe(true);
    expect(s.lateMinutes).toBe(12);
    expect(s.minutesAfterStart).toBe(12);
    expect(s.withinToleranceWarning).toBe(false);
  });

  it('detik ikut dibulatkan ke atas', () => {
    const s = computeAttendanceStatus({ ...base, checkInAt: wib('2026-11-14T09:11:01') });
    expect(s.minutesAfterStart).toBe(12);
    expect(s.lateMinutes).toBe(12);
  });

  it('hari libur tidak dihitung telat dan tanpa warning', () => {
    const s = computeAttendanceStatus({
      ...base,
      workDays: [1, 2, 3, 4, 5],
      checkInAt: wib('2026-11-14T09:30:00'), // Sabtu
    });
    expect(s.isWorkDay).toBe(false);
    expect(s.isLate).toBe(false);
    expect(s.lateMinutes).toBe(0);
    expect(s.withinToleranceWarning).toBe(false);
  });

  it('memakai tanggal WIB untuk absensi dini hari', () => {
    const s = computeAttendanceStatus({
      ...base,
      checkInAt: new Date('2026-11-13T23:30:00Z'), // 06:30 WIB 14 Nov
    });
    expect(s.date).toBe('2026-11-14');
  });
});

describe('jarak dan radius', () => {
  it('Haversine memberi jarak wajar', () => {
    // Monas (-6.175392, 106.827153) → Bundaran HI (-6.1944, 106.8229) ± 2.1 km
    const d = haversineMeters(-6.175392, 106.827153, -6.1944, 106.8229);
    expect(d).toBeGreaterThan(2000);
    expect(d).toBeLessThan(2300);
  });

  it('akurasi buruk melebarkan radius maksimal 100 m', () => {
    expect(allowedDistanceMeters(150, 0)).toBe(150);
    expect(allowedDistanceMeters(150, 50)).toBe(200);
    expect(allowedDistanceMeters(150, 500)).toBe(250);
    expect(allowedDistanceMeters(150, null)).toBe(150);
  });

  it('menolak jarak di luar radius + akurasi', () => {
    expect(isWithinAttendanceRadius({ distanceM: 200, accuracyM: 50, radiusM: 150 })).toBe(true);
    expect(isWithinAttendanceRadius({ distanceM: 201, accuracyM: 50, radiusM: 150 })).toBe(false);
    expect(isWithinAttendanceRadius({ distanceM: 250, accuracyM: 500, radiusM: 150 })).toBe(true);
    expect(isWithinAttendanceRadius({ distanceM: 251, accuracyM: 500, radiusM: 150 })).toBe(false);
  });

  it('validasi koordinat', () => {
    expect(isValidLatitude(-6.2)).toBe(true);
    expect(isValidLatitude(91)).toBe(false);
    expect(isValidLongitude(106.8)).toBe(true);
    expect(isValidLongitude(181)).toBe(false);
  });
});

describe('combineWibDateTime & wibMonthRange', () => {
  it('combines date and time as WIB', () => {
    const ts = combineWibDateTime('2026-11-14', '09:12');
    expect(ts.toISOString()).toBe('2026-11-14T02:12:00.000Z');
  });

  it('builds an inclusive-start exclusive-end month range', () => {
    expect(wibMonthRange('2026-11')).toEqual({ start: '2026-11-01', end: '2026-12-01' });
    expect(wibMonthRange('2026-12')).toEqual({ start: '2026-12-01', end: '2027-01-01' });
  });
});

describe('formatMinutes', () => {
  it('formats minutes and hours', () => {
    expect(formatMinutes(0)).toBe('0 menit');
    expect(formatMinutes(37)).toBe('37 menit');
    expect(formatMinutes(60)).toBe('1 jam');
    expect(formatMinutes(75)).toBe('1 jam 15 menit');
  });
});

describe('attendanceLanding', () => {
  it('karyawan hanya attendance.use → /absen', () => {
    expect(attendanceLanding(actor(['attendance.use']))).toBe('/absen');
  });

  it('hanya attendance.manage → /absen/admin', () => {
    expect(attendanceLanding(actor(['attendance.manage']))).toBe('/absen/admin');
  });

  it('punya izin lain → beranda', () => {
    expect(attendanceLanding(actor(['attendance.use', 'pos.use']))).toBeNull();
  });

  it('superadmin → beranda', () => {
    expect(attendanceLanding(actor(['attendance.use'], { is_superadmin: true }))).toBeNull();
  });
});
