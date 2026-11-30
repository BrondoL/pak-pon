import { Suspense } from 'react';
import { getSupabaseServer } from '@/lib/supabase/server';
import {
  parseYm,
  businessMonthRange,
  businessDatesInMonth,
  currentBusinessDate,
  BUSINESS_DAY_CUTOFF_HOURS,
} from '@/lib/date';
import { MonthlyChart } from '@/components/monthly-chart';
import { requirePermission } from '@/lib/auth/session';
import { sumItemQty, type MonthlyRpc } from '@/lib/report-types';

export const dynamic = 'force-dynamic';

function currentYm(): string {
  return currentBusinessDate().slice(0, 7);
}

function shiftYm(ym: string, delta: number): string {
  const [yStr, mStr] = ym.split('-');
  let y = Number(yStr);
  let m = Number(mStr) + delta;
  while (m < 1) { m += 12; y -= 1; }
  while (m > 12) { m -= 12; y += 1; }
  return `${y}-${String(m).padStart(2, '0')}`;
}

export default async function MonthlyReportPage({
  searchParams,
}: {
  searchParams: Promise<{ ym?: string }>;
}) {
  await requirePermission('reports.monthly.view');

  const sp = await searchParams;
  const ym = (sp.ym && parseYm(sp.ym)) ?? currentYm();
  const prevYm = shiftYm(ym, -1);
  const supabase = await getSupabaseServer();

  const range = businessMonthRange(ym);
  const prevRange = businessMonthRange(prevYm);
  const [{ data }, { data: prevData }] = await Promise.all([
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

  const empty: MonthlyRpc = {
    total: 0,
    count: 0,
    by_day: [],
    top_items: [],
    all_items: [],
    by_category: [],
  };
  const stats = (data as MonthlyRpc | null) ?? empty;
  const prevStats = (prevData as MonthlyRpc | null) ?? empty;

  const perDay = new Map(stats.by_day.map((d) => [d.date, d]));
  const daily = businessDatesInMonth(ym).map((date) => {
    const v = perDay.get(date);
    return { date, total: v?.total ?? 0, count: v?.count ?? 0 };
  });

  return (
    <div className="space-y-8">
      <div>
        <p className="font-body text-[11px] font-semibold uppercase tracking-[0.22em] text-clay">
          Laporan Bulanan
        </p>
        <h1 className="mt-2 font-display text-3xl leading-tight tracking-tight text-coal md:text-4xl">
          Performa <span className="italic">bulanan</span>
        </h1>
      </div>

      <Suspense>
        <MonthlyChart
          month={ym}
          total={stats.total}
          count={stats.count}
          daily={daily}
          topItems={stats.top_items}
          allItems={stats.all_items}
          byCategory={stats.by_category}
          previous={{
            total: prevStats.total,
            count: prevStats.count,
            qty: sumItemQty(prevStats.all_items),
          }}
          exportHref={`/api/reports/monthly/export?ym=${ym}`}
        />
      </Suspense>
    </div>
  );
}
