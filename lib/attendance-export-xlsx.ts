import { Workbook, type Worksheet } from 'exceljs';
import type { AttendanceExportEmployeeMonth } from './attendance-export';

const MONTH_NAMES = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

const DAY_START_COL = 3; // C
const DAY_COUNT = 31;
const SUMMARY_START_COL = DAY_START_COL + DAY_COUNT; // AH
const LAST_COL = SUMMARY_START_COL + 6; // AN
const HEADER_ROW = 2;
const DAY_ROW = 3;
const DATA_START_ROW = 4;

const HEADER_FILL = 'FF2D251F';
const SUBHEADER_FILL = 'FFF3E9DD';
const OFF_DAY_FILL = 'FFF3F4F6';
const OUT_OF_MONTH_FILL = 'FFE5E7EB';
const BORDER_THIN = { style: 'thin' as const, color: { argb: 'FFD1D5DB' } };

const CODE_STYLE: Record<string, { fill: string; font: string }> = {
  H: { fill: 'FFE8F5E9', font: 'FF1F6B32' },
  I: { fill: 'FFFFF4D6', font: 'FF8A6A00' },
  S: { fill: 'FFFDE2E2', font: 'FF9B1C1C' },
  C: { fill: 'FFE0F2FE', font: 'FF075985' },
  A: { fill: 'FFFEF2F2', font: 'FFB91C1C' },
};

const LATE_STYLE = { fill: 'FFFFE0B2', font: 'FF9A3412' };
const SUMMARY_HEADERS = ['H', 'I', 'S', 'C', 'A', 'TELAT', 'MENIT'];

function monthLabel(ym: string): string {
  const [y, m] = ym.split('-');
  return `${MONTH_NAMES[Number(m) - 1]} ${y}`;
}

function dayColumn(day: number): number {
  return DAY_START_COL + day - 1;
}

function styleHeaderCell(
  ws: Worksheet,
  row: number,
  col: number,
  opts: { fill: string; color: string } = { fill: HEADER_FILL, color: 'FFFFFFFF' },
) {
  const cell = ws.getCell(row, col);
  cell.font = { bold: true, color: { argb: opts.color }, size: 10 };
  cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: opts.fill } };
  cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  cell.border = { top: BORDER_THIN, left: BORDER_THIN, bottom: BORDER_THIN, right: BORDER_THIN };
}

function styleDataCell(
  ws: Worksheet,
  row: number,
  col: number,
  opts: { fill?: string; font?: string; bold?: boolean; align?: 'left' | 'center' | 'right' },
) {
  const cell = ws.getCell(row, col);
  if (opts.fill) {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: opts.fill } };
  }
  cell.font = {
    color: { argb: opts.font ?? 'FF2D251F' },
    bold: opts.bold ?? false,
    size: 10,
  };
  cell.alignment = { horizontal: opts.align ?? 'center', vertical: 'middle' };
  cell.border = { top: BORDER_THIN, left: BORDER_THIN, bottom: BORDER_THIN, right: BORDER_THIN };
}

export type AttendanceExportEmployee = {
  user_id: string;
  display_name: string;
};

/**
 * Bangun workbook rekap absensi bulanan. Satu worksheet per bulan, mengikuti
 * template `ABSEN KARYAWAN.xlsx`: NO, NAMA, tanggal 1–31, lalu kolom rekap.
 */
export function buildAttendanceWorkbook(input: {
  ym: string;
  workDays: number[];
  employees: AttendanceExportEmployee[];
  grid: Map<string, AttendanceExportEmployeeMonth>;
}): Workbook {
  const { ym, workDays, employees, grid } = input;
  const [year, month] = ym.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();

  const wb = new Workbook();
  wb.creator = 'Pecel Lele Pak Pon';
  wb.created = new Date();

  const ws = wb.addWorksheet(monthLabel(ym).toUpperCase());
  ws.views = [{ state: 'frozen', xSplit: 2, ySplit: 3 }];
  ws.pageSetup = {
    orientation: 'landscape',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    paperSize: 9,
    margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 },
  };

  ws.getColumn(1).width = 5;
  ws.getColumn(2).width = 24;
  for (let day = 1; day <= DAY_COUNT; day += 1) {
    ws.getColumn(dayColumn(day)).width = 3.4;
  }
  for (let col = SUMMARY_START_COL; col <= LAST_COL; col += 1) {
    ws.getColumn(col).width = 7.5;
  }

  ws.mergeCells(1, 1, 1, LAST_COL);
  const title = ws.getCell(1, 1);
  title.value = `REKAP ABSENSI — ${monthLabel(ym).toUpperCase()}`;
  title.font = { bold: true, size: 15, color: { argb: 'FFFFFFFF' } };
  title.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } };
  title.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(1).height = 28;

  ws.mergeCells(HEADER_ROW, 1, DAY_ROW, 1);
  ws.mergeCells(HEADER_ROW, 2, DAY_ROW, 2);
  ws.mergeCells(HEADER_ROW, DAY_START_COL, HEADER_ROW, dayColumn(DAY_COUNT));
  ws.getCell(HEADER_ROW, 1).value = 'NO';
  ws.getCell(HEADER_ROW, 2).value = 'NAMA';
  ws.getCell(HEADER_ROW, DAY_START_COL).value = 'TANGGAL';

  for (let i = 0; i < SUMMARY_HEADERS.length; i += 1) {
    const col = SUMMARY_START_COL + i;
    ws.mergeCells(HEADER_ROW, col, DAY_ROW, col);
    ws.getCell(HEADER_ROW, col).value = SUMMARY_HEADERS[i];
  }

  for (let col = 1; col <= LAST_COL; col += 1) {
    styleHeaderCell(ws, HEADER_ROW, col);
    styleHeaderCell(ws, DAY_ROW, col, {
      fill: col >= DAY_START_COL && col < SUMMARY_START_COL ? SUBHEADER_FILL : HEADER_FILL,
      color: col >= DAY_START_COL && col < SUMMARY_START_COL ? 'FF2D251F' : 'FFFFFFFF',
    });
  }
  for (let day = 1; day <= DAY_COUNT; day += 1) {
    ws.getCell(DAY_ROW, dayColumn(day)).value = day;
  }
  ws.getRow(HEADER_ROW).height = 22;
  ws.getRow(DAY_ROW).height = 22;

  employees.forEach((employee, index) => {
    const row = DATA_START_ROW + index;
    const employeeMonth = grid.get(employee.user_id);
    ws.getRow(row).height = 18;

    ws.getCell(row, 1).value = index + 1;
    ws.getCell(row, 2).value = employee.display_name;
    styleDataCell(ws, row, 1, {});
    styleDataCell(ws, row, 2, { align: 'left', bold: true });

    for (let day = 1; day <= DAY_COUNT; day += 1) {
      const col = dayColumn(day);
      const cell = ws.getCell(row, col);
      const dayCell = employeeMonth?.days.get(day);
      const date = `${ym}-${String(day).padStart(2, '0')}`;
      const dayOfWeek = new Date(`${date}T00:00:00Z`).getUTCDay();

      if (dayCell) {
        cell.value = dayCell.code;
        const style =
          dayCell.code === 'H' && dayCell.lateMinutes > 0
            ? LATE_STYLE
            : CODE_STYLE[dayCell.code];
        styleDataCell(ws, row, col, { fill: style.fill, font: style.font, bold: true });
      } else if (day > daysInMonth) {
        styleDataCell(ws, row, col, { fill: OUT_OF_MONTH_FILL, font: 'FF9CA3AF' });
      } else if (!workDays.includes(dayOfWeek)) {
        styleDataCell(ws, row, col, { fill: OFF_DAY_FILL });
      } else {
        styleDataCell(ws, row, col, {});
      }
    }

    const counts = employeeMonth?.counts;
    const summaryValues = counts
      ? [
          counts.hadir,
          counts.izin,
          counts.sakit,
          counts.cuti,
          counts.alpha,
          counts.lateDays,
          counts.lateMinutes,
        ]
      : [0, 0, 0, 0, 0, 0, 0];
    summaryValues.forEach((value, i) => {
      const col = SUMMARY_START_COL + i;
      ws.getCell(row, col).value = value;
      styleDataCell(ws, row, col, {
        align: 'right',
        bold: i === 4 && Number(value) > 0,
        font: i === 4 && Number(value) > 0 ? 'FFB91C1C' : 'FF2D251F',
      });
    });
  });

  const dataEndRow = DATA_START_ROW + employees.length - 1;
  const legendRow = Math.max(dataEndRow + 2, DATA_START_ROW + 1);
  ws.getCell(legendRow, 2).value = 'KETERANGAN';
  ws.getCell(legendRow, 2).font = { bold: true, size: 10, color: { argb: 'FF2D251F' } };

  const legend: Array<[string, string, string]> = [
    ['H', 'HADIR', CODE_STYLE.H.fill],
    ['I', 'IZIN', CODE_STYLE.I.fill],
    ['S', 'SAKIT', CODE_STYLE.S.fill],
    ['C', 'CUTI', CODE_STYLE.C.fill],
    ['A', 'TANPA KETERANGAN', CODE_STYLE.A.fill],
  ];
  legend.forEach(([code, label, fill], i) => {
    const row = legendRow + 1 + i;
    ws.getCell(row, 2).value = code;
    styleDataCell(ws, row, 2, { fill, font: CODE_STYLE[code].font, bold: true });
    ws.getCell(row, 3).value = label;
    ws.getCell(row, 3).font = { size: 10, color: { argb: 'FF2D251F' } };
  });
  const noteRow = legendRow + legend.length + 2;
  ws.getCell(noteRow, 2).value =
    'H oranye = hadir telat. A hanya untuk hari kerja yang sudah lewat tanpa catatan.';
  ws.getCell(noteRow, 2).font = { size: 9, italic: true, color: { argb: 'FF6B7280' } };

  return wb;
}
