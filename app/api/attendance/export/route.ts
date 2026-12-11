import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getSupabaseServer } from '@/lib/supabase/server';
import { guard } from '@/lib/auth/session';
import { newEvent, tagStatus } from '@/lib/logger';
import { parseYm } from '@/lib/date';
import { wibDate, wibMonthRange } from '@/lib/attendance';
import {
  buildAttendanceMonthGrid,
  type AttendanceExportAbsence,
  type AttendanceExportRecord,
} from '@/lib/attendance-export';
import { buildAttendanceWorkbook } from '@/lib/attendance-export-xlsx';

const QuerySchema = z.object({ ym: z.string().optional() });

type PagedQuery<T> = (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>;

async function fetchAllPages<T>(run: PagedQuery<T>): Promise<T[]> {
  const all: T[] = [];
  const chunk = 1000;
  for (let from = 0; ; from += chunk) {
    const { data, error } = await run(from, from + chunk - 1);
    if (error) throw error;
    all.push(...(data ?? []));
    if (!data || data.length < chunk) return all;
  }
}

export async function GET(request: NextRequest) {
  const evt = newEvent('GET /api/attendance/export');
  try {
    const supabase = await getSupabaseServer();
    const g = await guard(evt, 'attendance.manage');
    if (!g.ok) return g.response;

    const parsed = QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) {
      tagStatus(evt, 400);
      return NextResponse.json({ error: 'invalid_query' }, { status: 400 });
    }

    const today = wibDate(new Date());
    const ym = (parsed.data.ym && parseYm(parsed.data.ym)) ?? today.slice(0, 7);
    const { start, end } = wibMonthRange(ym);

    const [settingsRes, employeesRes] = await Promise.all([
      supabase.from('attendance_settings').select('work_days').eq('id', 1).maybeSingle(),
      supabase.rpc('attendance_employee_list'),
    ]);
    if (employeesRes.error) {
      tagStatus(evt, 500);
      evt.error(employeesRes.error);
      return NextResponse.json({ error: 'employees_failed' }, { status: 500 });
    }

    const employees = (employeesRes.data ?? []) as Array<{
      user_id: string;
      display_name: string;
      is_active: boolean;
    }>;
    const workDays =
      ((settingsRes.data as { work_days?: number[] } | null)?.work_days ?? [1, 2, 3, 4, 5, 6]);

    const [records, absences] = await Promise.all([
      fetchAllPages<AttendanceExportRecord>((from, to) =>
        supabase
          .from('attendance_records')
          .select('user_id, attendance_date, is_late, late_minutes')
          .gte('attendance_date', start)
          .lt('attendance_date', end)
          .order('user_id', { ascending: true })
          .order('attendance_date', { ascending: true })
          .range(from, to),
      ),
      fetchAllPages<AttendanceExportAbsence>((from, to) =>
        supabase
          .from('attendance_absences')
          .select('user_id, start_date, end_date, type, status')
          .eq('status', 'approved')
          .lt('start_date', end)
          .gte('end_date', start)
          .order('start_date', { ascending: true })
          .range(from, to),
      ),
    ]);

    const grid = buildAttendanceMonthGrid({
      ym,
      today,
      workDays,
      employeeIds: employees.map((e) => e.user_id),
      records,
      absences,
    });

    const wb = buildAttendanceWorkbook({ ym, workDays, employees, grid });
    const buffer = await wb.xlsx.writeBuffer();

    evt.merge({ ym, employees: employees.length, records: records.length, absences: absences.length });
    tagStatus(evt, 200);
    return new NextResponse(Buffer.from(buffer), {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="rekap-absensi-${ym}.xlsx"`,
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
