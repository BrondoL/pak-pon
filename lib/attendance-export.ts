export type AttendanceExportCellCode = 'H' | 'I' | 'S' | 'C' | 'A';

export type AttendanceExportDayCell = {
  code: AttendanceExportCellCode;
  lateMinutes: number;
};

export type AttendanceExportCounts = {
  hadir: number;
  izin: number;
  sakit: number;
  cuti: number;
  alpha: number;
  lateDays: number;
  lateMinutes: number;
};

export type AttendanceExportEmployeeMonth = {
  days: Map<number, AttendanceExportDayCell>;
  counts: AttendanceExportCounts;
};

export type AttendanceExportRecord = {
  user_id: string;
  attendance_date: string;
  is_late: boolean;
  late_minutes: number;
};

export type AttendanceExportAbsence = {
  user_id: string;
  start_date: string;
  end_date: string;
  type: string;
  status: string;
};

const ABSENCE_CODE: Record<string, 'I' | 'S' | 'C'> = {
  izin: 'I',
  sakit: 'S',
  cuti: 'C',
  lainnya: 'I',
};

const ABSENCE_PRIORITY: Record<'I' | 'S' | 'C', number> = {
  I: 1,
  C: 2,
  S: 3,
};

function monthDayCount(ym: string): number {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function dateString(ym: string, day: number): string {
  return `${ym}-${String(day).padStart(2, '0')}`;
}

function dayOfWeek(ymd: string): number {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function addDay(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

function dayKey(userId: string, ymd: string): string {
  return `${userId}|${ymd}`;
}

/**
 * Bangun grid harian rekap absensi bulanan.
 *
 * Aturan sama dengan report_attendance_monthly:
 * - record absensi (termasuk hasil koreksi) = HADIR.
 * - izin/sakit/cuti approved yang menutup hari kerja = I/S/C.
 * - hari kerja sebelum hari ini tanpa catatan = A (tanpa keterangan).
 * - hari ini dan tanggal ke depan tidak pernah A.
 * - hari libur (di luar work_days) kosong, kecuali ada record = tetap HADIR.
 */
export function buildAttendanceMonthGrid(input: {
  ym: string;
  today: string;
  workDays: number[];
  employeeIds: string[];
  records: AttendanceExportRecord[];
  absences: AttendanceExportAbsence[];
}): Map<string, AttendanceExportEmployeeMonth> {
  const days = monthDayCount(input.ym);
  const monthStart = dateString(input.ym, 1);
  const monthEnd = dateString(input.ym, days);
  const workDays = new Set(input.workDays);

  const recordByDay = new Map<string, AttendanceExportRecord>();
  for (const record of input.records) {
    recordByDay.set(dayKey(record.user_id, record.attendance_date), record);
  }

  const leaveByDay = new Map<string, 'I' | 'S' | 'C'>();
  for (const absence of input.absences) {
    if (absence.status !== 'approved') continue;
    const code = ABSENCE_CODE[absence.type];
    if (!code) continue;

    let day = absence.start_date > monthStart ? absence.start_date : monthStart;
    const end = absence.end_date < monthEnd ? absence.end_date : monthEnd;
    while (day <= end) {
      if (day <= input.today && workDays.has(dayOfWeek(day))) {
        const key = dayKey(absence.user_id, day);
        if (!recordByDay.has(key)) {
          const previous = leaveByDay.get(key);
          if (!previous || ABSENCE_PRIORITY[code] > ABSENCE_PRIORITY[previous]) {
            leaveByDay.set(key, code);
          }
        }
      }
      day = addDay(day);
    }
  }

  const result = new Map<string, AttendanceExportEmployeeMonth>();
  for (const userId of new Set(input.employeeIds)) {
    const employeeDays = new Map<number, AttendanceExportDayCell>();
    const counts: AttendanceExportCounts = {
      hadir: 0,
      izin: 0,
      sakit: 0,
      cuti: 0,
      alpha: 0,
      lateDays: 0,
      lateMinutes: 0,
    };

    for (let dayNumber = 1; dayNumber <= days; dayNumber += 1) {
      const day = dateString(input.ym, dayNumber);
      const record = recordByDay.get(dayKey(userId, day));
      if (record) {
        const lateMinutes = record.is_late ? Math.max(0, record.late_minutes) : 0;
        employeeDays.set(dayNumber, { code: 'H', lateMinutes });
        counts.hadir += 1;
        if (record.is_late) {
          counts.lateDays += 1;
          counts.lateMinutes += lateMinutes;
        }
        continue;
      }

      const leave = leaveByDay.get(dayKey(userId, day));
      if (leave) {
        employeeDays.set(dayNumber, { code: leave, lateMinutes: 0 });
        if (leave === 'I') counts.izin += 1;
        else if (leave === 'S') counts.sakit += 1;
        else counts.cuti += 1;
        continue;
      }

      if (workDays.has(dayOfWeek(day)) && day < input.today) {
        employeeDays.set(dayNumber, { code: 'A', lateMinutes: 0 });
        counts.alpha += 1;
      }
    }

    result.set(userId, { days: employeeDays, counts });
  }

  return result;
}
