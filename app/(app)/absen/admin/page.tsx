import Link from 'next/link';
import { getSupabaseServer } from '@/lib/supabase/server';
import { requirePermission } from '@/lib/auth/session';
import { parseYmd, parseYm } from '@/lib/date';
import { wibDate, wibMonthRange } from '@/lib/attendance';
import { signAttendancePhotoUrls } from '@/lib/attendance-server';
import type {
  AttendanceAbsence,
  AttendanceCorrection,
  AttendanceMonthlyReport,
  AttendanceRecord,
} from '@/lib/attendance-types';
import { AttendanceAdminClient } from './admin-client';

export const dynamic = 'force-dynamic';

const WIB = 'Asia/Jakarta';

type Employee = { user_id: string; display_name: string; is_active: boolean };

function shiftMonth(ym: string, delta: number): string {
  const [yStr, mStr] = ym.split('-');
  let y = Number(yStr);
  let m = Number(mStr) + delta;
  while (m < 1) { m += 12; y -= 1; }
  while (m > 12) { m -= 12; y += 1; }
  return `${y}-${String(m).padStart(2, '0')}`;
}

function monthLabel(ym: string): string {
  return new Date(`${ym}-01T12:00:00+07:00`).toLocaleDateString('id-ID', {
    timeZone: WIB,
    month: 'long',
    year: 'numeric',
  });
}

export default async function AttendanceAdminPage({
  searchParams,
}: {
  searchParams: Promise<{ ym?: string; d?: string }>;
}) {
  await requirePermission('attendance.manage');
  const sp = await searchParams;
  const today = wibDate(new Date());
  const selectedDate = (sp.d && parseYmd(sp.d)) ?? today;
  const ym = (sp.ym && parseYm(sp.ym)) ?? selectedDate.slice(0, 7);
  const { start, end } = wibMonthRange(ym);
  const supabase = await getSupabaseServer();

  const { data: settingsRow, error: settingsError } = await supabase
    .from('attendance_settings')
    .select('id')
    .eq('id', 1)
    .maybeSingle();

  if (settingsError || !settingsRow) {
    return (
      <p className="rounded-md border border-brick/30 bg-brick-faint px-3 py-2 text-sm text-brick-dark" role="alert">
        Gagal memuat data absensi. Pastikan migrasi 0049 sudah dijalankan.
      </p>
    );
  }

  const [
    employeesRes,
    dailyRes,
    monthRes,
    pendingCorrectionsRes,
    pendingAbsencesRes,
    monthCorrectionsRes,
    monthAbsencesRes,
    reportRes,
  ] = await Promise.all([
    supabase.rpc('attendance_employee_list'),
    supabase
      .from('attendance_records')
      .select('*')
      .eq('attendance_date', selectedDate)
      .order('check_in_at', { ascending: true }),
    supabase
      .from('attendance_records')
      .select('*')
      .gte('attendance_date', start)
      .lt('attendance_date', end)
      .order('attendance_date', { ascending: true })
      .order('check_in_at', { ascending: true }),
    supabase
      .from('attendance_corrections')
      .select('*')
      .eq('status', 'pending')
      .order('created_at', { ascending: true }),
    supabase
      .from('attendance_absences')
      .select('*')
      .eq('status', 'pending')
      .order('created_at', { ascending: true }),
    supabase
      .from('attendance_corrections')
      .select('*')
      .neq('status', 'pending')
      .gte('attendance_date', start)
      .lt('attendance_date', end)
      .order('attendance_date', { ascending: false }),
    supabase
      .from('attendance_absences')
      .select('*')
      .neq('status', 'pending')
      .lt('start_date', end)
      .gte('end_date', start)
      .order('start_date', { ascending: false }),
    supabase.rpc('report_attendance_monthly', { p_start: start, p_end: end }),
  ]);

  const employees = (employeesRes.data ?? []) as Employee[];
  const nameById = new Map(employees.map((e) => [e.user_id, e.display_name]));

  const dailyRecordsRaw = (dailyRes.data ?? []) as AttendanceRecord[];
  const photoUrls = await signAttendancePhotoUrls(supabase, dailyRecordsRaw);
  const dailyRecords = dailyRecordsRaw.map((r) => ({
    ...r,
    employee_name: nameById.get(r.user_id) ?? r.user_id.slice(0, 8),
    photo_url: photoUrls.get(r.id) ?? null,
  }));

  const monthRecords = (monthRes.data ?? []) as AttendanceRecord[];
  const recordsByUser = new Map<string, AttendanceRecord[]>();
  for (const record of monthRecords) {
    const list = recordsByUser.get(record.user_id);
    if (list) list.push(record);
    else recordsByUser.set(record.user_id, [record]);
  }

  const correctionsById = new Map<string, AttendanceCorrection>();
  for (const row of [
    ...((pendingCorrectionsRes.data ?? []) as AttendanceCorrection[]),
    ...((monthCorrectionsRes.data ?? []) as AttendanceCorrection[]),
  ]) {
    correctionsById.set(row.id, row);
  }
  const corrections = [...correctionsById.values()].map((c) => ({
    ...c,
    employee_name: nameById.get(c.user_id) ?? c.user_id.slice(0, 8),
  }));

  const absencesById = new Map<string, AttendanceAbsence>();
  for (const row of [
    ...((pendingAbsencesRes.data ?? []) as AttendanceAbsence[]),
    ...((monthAbsencesRes.data ?? []) as AttendanceAbsence[]),
  ]) {
    absencesById.set(row.id, row);
  }
  const absences = [...absencesById.values()].map((a) => ({
    ...a,
    employee_name: nameById.get(a.user_id) ?? a.user_id.slice(0, 8),
  }));

  const approvedAbsencesByUser = new Map<string, AttendanceAbsence[]>();
  for (const absence of (monthAbsencesRes.data ?? []) as AttendanceAbsence[]) {
    if (absence.status !== 'approved') continue;
    const list = approvedAbsencesByUser.get(absence.user_id);
    if (list) list.push(absence);
    else approvedAbsencesByUser.set(absence.user_id, [absence]);
  }

  const reportRaw = (reportRes.data ?? { employees: [] }) as AttendanceMonthlyReport;
  const report: AttendanceMonthlyReport = {
    employees: reportRaw.employees.map((employee) => ({
      ...employee,
      absences: (approvedAbsencesByUser.get(employee.user_id) ?? []).map((absence) => ({
        id: absence.id,
        type: absence.type,
        start_date: absence.start_date,
        end_date: absence.end_date,
        status: absence.status,
        reason: absence.reason,
        reviewed_at: absence.reviewed_at,
      })),
      records: recordsByUser.get(employee.user_id) ?? [],
    })),
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="font-body text-[11px] font-semibold uppercase tracking-[0.22em] text-clay">Absensi</p>
          <h1 className="mt-2 font-display text-3xl leading-tight tracking-tight text-coal md:text-4xl">
            Kelola <span className="italic">absensi</span>
          </h1>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-coal-soft">
            Pantau kehadiran harian, setujui koreksi/izin, dan lihat detail rekap bulanan.
          </p>
        </div>
        <Link
          href="/setup/attendance"
          className="text-xs font-semibold uppercase tracking-[0.16em] text-brick hover:text-brick-dark"
        >
          Pengaturan absensi →
        </Link>
      </div>

      <div className="flex items-center justify-between gap-3 rounded-xl border border-clay-soft bg-paper-soft px-4 py-3">
        <Link
          href={`/absen/admin?ym=${shiftMonth(ym, -1)}`}
          className="text-xs font-semibold uppercase tracking-[0.16em] text-clay hover:text-coal"
        >
          ‹ Bulan sebelumnya
        </Link>
        <span className="font-display text-lg italic text-coal">{monthLabel(ym)}</span>
        <Link
          href={`/absen/admin?ym=${shiftMonth(ym, 1)}`}
          className="text-xs font-semibold uppercase tracking-[0.16em] text-clay hover:text-coal"
        >
          Bulan berikutnya ›
        </Link>
      </div>

      <AttendanceAdminClient
        today={today}
        selectedDate={selectedDate}
        dailyRecords={dailyRecords}
        corrections={corrections}
        absences={absences}
        report={report}
      />
    </div>
  );
}
