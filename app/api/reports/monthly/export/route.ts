import { NextResponse, type NextRequest } from 'next/server';
import { Workbook, type Row } from 'exceljs';
import { z } from 'zod';
import { getSupabaseServer } from '@/lib/supabase/server';
import { guard } from '@/lib/auth/session';
import { newEvent, tagStatus } from '@/lib/logger';
import {
  BUSINESS_DAY_CUTOFF_HOURS,
  businessDatesInMonth,
  businessMonthRange,
  currentBusinessDate,
  parseYm,
} from '@/lib/date';
import { sumItemQty, type MonthlyRpc } from '@/lib/report-types';

const QuerySchema = z.object({ ym: z.string().optional() });

const MONTH_NAMES = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

function shiftYm(ym: string, delta: number): string {
  const [yStr, mStr] = ym.split('-');
  let y = Number(yStr);
  let m = Number(mStr) + delta;
  while (m < 1) { m += 12; y -= 1; }
  while (m > 12) { m -= 12; y += 1; }
  return `${y}-${String(m).padStart(2, '0')}`;
}

function monthLabel(ym: string): string {
  const [y, m] = ym.split('-');
  return `${MONTH_NAMES[Number(m) - 1]} ${y}`;
}

function categoryLabel(category: string | null): string {
  if (category === 'makanan') return 'Makanan';
  if (category === 'nasi') return 'Nasi & side';
  if (category === 'minuman') return 'Minuman';
  return 'Tanpa kategori';
}

function styleHeader(row: Row) {
  row.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2D251F' } };
  row.alignment = { vertical: 'middle' };
}

export async function GET(request: NextRequest) {
  const evt = newEvent('GET /api/reports/monthly/export');
  try {
    const supabase = await getSupabaseServer();
    const g = await guard(evt, 'reports.monthly.view');
    if (!g.ok) return g.response;

    const parsed = QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) {
      tagStatus(evt, 400);
      return NextResponse.json({ error: 'invalid_query' }, { status: 400 });
    }

    const ym = (parsed.data.ym && parseYm(parsed.data.ym)) ?? currentBusinessDate().slice(0, 7);
    const prevYm = shiftYm(ym, -1);
    const range = businessMonthRange(ym);
    const prevRange = businessMonthRange(prevYm);

    const [{ data, error }, { data: prevData, error: prevError }] = await Promise.all([
      supabase.rpc('report_monthly', {
        p_start: range.start,
        p_end: range.end,
        p_cutoff_hours: BUSINESS_DAY_CUTOFF_HOURS,
      }),
      supabase.rpc('report_monthly', {
        p_start: prevRange.start,
        p_end: prevRange.end,
        p_cutoff_hours: BUSINESS_DAY_CUTOFF_HOURS,
      }),
    ]);

    if (error || prevError) {
      tagStatus(evt, 500);
      evt.error(error ?? prevError);
      return NextResponse.json({ error: (error ?? prevError)?.message ?? 'report_failed' }, { status: 500 });
    }

    const stats = (data as MonthlyRpc | null) ?? {
      total: 0, count: 0, by_day: [], top_items: [], all_items: [], by_category: [],
    };
    const prevStats = (prevData as MonthlyRpc | null) ?? {
      total: 0, count: 0, by_day: [], top_items: [], all_items: [], by_category: [],
    };

    const perDay = new Map(stats.by_day.map((d) => [d.date, d]));
    const daily = businessDatesInMonth(ym).map((date) => {
      const v = perDay.get(date);
      return { date, total: v?.total ?? 0, count: v?.count ?? 0 };
    });
    const activeDays = daily.filter((d) => d.total > 0);
    const totalQty = sumItemQty(stats.all_items);
    const avgPerDay = activeDays.length > 0 ? Math.round(stats.total / activeDays.length) : 0;
    const avgPerTx = stats.count > 0 ? Math.round(stats.total / stats.count) : 0;
    const bestDay = daily.reduce<{ date: string; total: number } | null>(
      (best, d) => (d.total > (best?.total ?? 0) ? d : best),
      null,
    );
    const deltaPct = prevStats.total > 0
      ? ((stats.total - prevStats.total) / prevStats.total) * 100
      : null;

    const wb = new Workbook();
    wb.creator = 'Pecel Lele Pak Pon';
    wb.created = new Date();

    const summary = wb.addWorksheet('Ringkasan');
    summary.columns = [
      { key: 'label', width: 28 },
      { key: 'value', width: 24 },
      { key: 'note', width: 34 },
    ];
    summary.mergeCells('A1:C1');
    summary.getCell('A1').value = `Laporan Bulanan — ${monthLabel(ym)}`;
    summary.getCell('A1').font = { bold: true, size: 16 };
    summary.getCell('A1').alignment = { vertical: 'middle' };
    summary.addRow([]);
    const summaryRows: Array<[string, string | number, string]> = [
      ['Total omzet', stats.total, 'Rupiah'],
      ['Jumlah transaksi', stats.count, 'Transaksi confirmed'],
      ['Total qty', totalQty, 'Semua item'],
      ['Rata-rata omzet/hari', avgPerDay, 'Hari aktif'],
      ['Rata-rata/transaksi', avgPerTx, 'Rupiah'],
      ['Hari terbaik', bestDay ? `${bestDay.date} · ${bestDay.total}` : '—', 'Tanggal · omzet'],
      ['Bulan sebelumnya', prevStats.total, `${deltaPct === null ? 'tanpa pembanding' : `${deltaPct >= 0 ? '+' : ''}${deltaPct.toFixed(1)}%`}`],
    ];
    for (const row of summaryRows) summary.addRow(row);
    summary.getColumn('B').numFmt = '#,##0';
    summary.addRow([]);
    summary.addRow(['Breakdown kategori', '', '']);
    summary.getRow(summary.rowCount).font = { bold: true };
    summary.addRow(['Kategori', 'Qty', 'Omzet']);
    styleHeader(summary.getRow(summary.rowCount));
    for (const c of stats.by_category) {
      summary.addRow([categoryLabel(c.category), c.qty, c.revenue]);
    }
    summary.getColumn('C').numFmt = '#,##0';

    const harian = wb.addWorksheet('Harian');
    harian.columns = [
      { key: 'date', width: 14 },
      { key: 'count', width: 14 },
      { key: 'total', width: 18 },
    ];
    harian.addRow(['Tanggal', 'Transaksi', 'Omzet']);
    styleHeader(harian.getRow(1));
    for (const d of daily) harian.addRow([d.date, d.count, d.total]);
    harian.getColumn('C').numFmt = '#,##0';
    harian.views = [{ state: 'frozen', ySplit: 1 }];

    const menu = wb.addWorksheet('Menu');
    menu.columns = [
      { key: 'rank', width: 8 },
      { key: 'name', width: 30 },
      { key: 'category', width: 18 },
      { key: 'qty', width: 10 },
      { key: 'revenue', width: 18 },
      { key: 'share', width: 14 },
      { key: 'avg', width: 18 },
    ];
    menu.addRow(['Rank', 'Menu', 'Kategori', 'Qty', 'Omzet', 'Kontribusi %', 'Harga rata-rata']);
    styleHeader(menu.getRow(1));
    stats.all_items.forEach((item, idx) => {
      const share = stats.total > 0 ? (item.revenue / stats.total) * 100 : 0;
      menu.addRow([
        idx + 1,
        item.menu_name,
        categoryLabel(item.category),
        item.qty,
        item.revenue,
        Number(share.toFixed(1)),
        item.unit_price_avg,
      ]);
    });
    menu.getColumn('E').numFmt = '#,##0';
    menu.getColumn('G').numFmt = '#,##0';
    menu.getColumn('F').numFmt = '0.0"%"';
    menu.views = [{ state: 'frozen', ySplit: 1 }];

    const buffer = await wb.xlsx.writeBuffer();
    evt.merge({ ym, tx_count: stats.count, menu_count: stats.all_items.length, rows: daily.length });
    tagStatus(evt, 200);
    return new NextResponse(Buffer.from(buffer), {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="laporan-bulanan-${ym}.xlsx"`,
      },
    });
  } catch (err) {
    tagStatus(evt, 500);
    evt.error(err);
    throw err;
  } finally {
    evt.emit();
  }
}
