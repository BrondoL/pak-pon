import { describe, expect, it } from 'vitest';
import { buildAttendanceMonthGrid } from './attendance-export';

const workDays = [1, 2, 3, 4, 5, 6];

describe('buildAttendanceMonthGrid', () => {
  it('mengisi H/I/S/C/A sampai hari ini dan mengosongkan hari libur', () => {
    const grid = buildAttendanceMonthGrid({
      ym: '2026-12',
      today: '2026-12-10',
      workDays,
      employeeIds: ['u1'],
      records: [
        {
          user_id: 'u1',
          attendance_date: '2026-12-10',
          is_late: true,
          late_minutes: 15,
        },
      ],
      absences: [
        {
          user_id: 'u1',
          start_date: '2026-12-07',
          end_date: '2026-12-08',
          type: 'sakit',
          status: 'approved',
        },
        {
          user_id: 'u1',
          start_date: '2026-12-09',
          end_date: '2026-12-09',
          type: 'cuti',
          status: 'approved',
        },
      ],
    });

    const employee = grid.get('u1')!;
    expect(employee.counts).toEqual({
      hadir: 1,
      izin: 0,
      sakit: 2,
      cuti: 1,
      alpha: 5,
      lateDays: 1,
      lateMinutes: 15,
    });
    expect(employee.days.get(1)?.code).toBe('A');
    expect(employee.days.get(5)?.code).toBe('A');
    expect(employee.days.get(6)).toBeUndefined(); // Minggu
    expect(employee.days.get(7)?.code).toBe('S');
    expect(employee.days.get(8)?.code).toBe('S');
    expect(employee.days.get(9)?.code).toBe('C');
    expect(employee.days.get(10)).toEqual({ code: 'H', lateMinutes: 15 });
    expect(employee.days.get(11)).toBeUndefined(); // besok
  });

  it('record menang atas izin, hari libur tetap H kalau masuk', () => {
    const grid = buildAttendanceMonthGrid({
      ym: '2026-12',
      today: '2026-12-10',
      workDays,
      employeeIds: ['u2'],
      records: [
        {
          user_id: 'u2',
          attendance_date: '2026-12-06',
          is_late: false,
          late_minutes: 0,
        },
        {
          user_id: 'u2',
          attendance_date: '2026-12-07',
          is_late: false,
          late_minutes: 0,
        },
      ],
      absences: [
        {
          user_id: 'u2',
          start_date: '2026-12-04',
          end_date: '2026-12-04',
          type: 'lainnya',
          status: 'approved',
        },
        {
          user_id: 'u2',
          start_date: '2026-12-07',
          end_date: '2026-12-07',
          type: 'izin',
          status: 'approved',
        },
        {
          user_id: 'u2',
          start_date: '2026-12-08',
          end_date: '2026-12-08',
          type: 'izin',
          status: 'approved',
        },
        {
          user_id: 'u2',
          start_date: '2026-12-09',
          end_date: '2026-12-09',
          type: 'izin',
          status: 'rejected',
        },
      ],
    });

    const employee = grid.get('u2')!;
    expect(employee.counts).toEqual({
      hadir: 2,
      izin: 2,
      sakit: 0,
      cuti: 0,
      alpha: 5,
      lateDays: 0,
      lateMinutes: 0,
    });
    expect(employee.days.get(4)?.code).toBe('I'); // lainnya → izin
    expect(employee.days.get(6)?.code).toBe('H'); // Minggu masuk
    expect(employee.days.get(7)?.code).toBe('H'); // record menang atas izin
    expect(employee.days.get(8)?.code).toBe('I');
    expect(employee.days.get(9)?.code).toBe('A'); // izin rejected tidak menutup alpha
  });
});
