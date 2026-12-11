import { describe, expect, it } from 'vitest';
import { Workbook } from 'exceljs';
import { buildAttendanceMonthGrid } from './attendance-export';
import { buildAttendanceWorkbook } from './attendance-export-xlsx';

const workDays = [1, 2, 3, 4, 5, 6];

async function buildSampleWorkbook() {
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

  const source = buildAttendanceWorkbook({
    ym: '2026-12',
    workDays,
    employees: [{ user_id: 'u1', display_name: 'Andi' }],
    grid,
  });
  const buffer = await source.xlsx.writeBuffer();
  const wb = new Workbook();
  await wb.xlsx.load(buffer);
  return wb;
}

describe('buildAttendanceWorkbook', () => {
  it('menulis header hari, kode harian, dan kolom rekap', async () => {
    const wb = await buildSampleWorkbook();
    const ws = wb.getWorksheet('DESEMBER 2026');
    expect(ws).toBeTruthy();
    if (!ws) return;

    expect(ws.getCell('A1').value).toBe('REKAP ABSENSI — DESEMBER 2026');
    expect(ws.getCell('A3').value).toBe('NO');
    expect(ws.getCell('B3').value).toBe('NAMA');
    expect(ws.getCell('C3').value).toBe(1);
    expect(ws.getCell('AG3').value).toBe(31);

    expect(ws.getCell('A4').value).toBe(1);
    expect(ws.getCell('B4').value).toBe('Andi');
    expect(ws.getCell('C4').value).toBe('A'); // 1 Des, hari kerja lewat
    expect(ws.getCell('G4').value).toBe('A'); // 5 Des, Sabtu
    expect(ws.getCell('H4').value).toBeNull(); // 6 Des, Minggu
    expect(ws.getCell('I4').value).toBe('S'); // 7 Des
    expect(ws.getCell('J4').value).toBe('S'); // 8 Des
    expect(ws.getCell('K4').value).toBe('C'); // 9 Des
    expect(ws.getCell('L4').value).toBe('H'); // 10 Des

    expect(ws.getCell('AH4').value).toBe(1); // hadir
    expect(ws.getCell('AI4').value).toBe(0); // izin
    expect(ws.getCell('AJ4').value).toBe(2); // sakit
    expect(ws.getCell('AK4').value).toBe(1); // cuti
    expect(ws.getCell('AL4').value).toBe(5); // alpha
    expect(ws.getCell('AM4').value).toBe(1); // hari telat
    expect(ws.getCell('AN4').value).toBe(15); // menit telat

    expect(ws.getCell('B6').value).toBe('KETERANGAN');
    expect(ws.getCell('B7').value).toBe('H');
    expect(ws.getCell('C7').value).toBe('HADIR');
    expect(ws.getCell('B11').value).toBe('A');
    expect(ws.getCell('C11').value).toBe('TANPA KETERANGAN');
  });

  it('menggabungkan header dan membekukan panel', async () => {
    const wb = await buildSampleWorkbook();
    const ws = wb.getWorksheet('DESEMBER 2026');
    expect(ws).toBeTruthy();
    if (!ws) return;

    expect(ws.model.merges).toContain('A2:A3');
    expect(ws.model.merges).toContain('B2:B3');
    expect(ws.model.merges).toContain('C2:AG2');
    expect(ws.model.merges).toContain('AH2:AH3');
    expect(ws.views?.[0]).toMatchObject({ state: 'frozen', xSplit: 2, ySplit: 3 });
  });
});
