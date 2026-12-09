import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Card } from '@/components/ui/card';
import { getSupabaseServer } from '@/lib/supabase/server';
import { requirePermission } from '@/lib/auth/session';
import { parseYm } from '@/lib/date';
import { formatMinutes, wibDate, wibMonthRange } from '@/lib/attendance';
import { signAttendancePhotoUrls } from '@/lib/attendance-server';
import type {
  AttendanceAbsence,
  AttendanceCorrection,
  AttendanceMonthlyReport,
  AttendanceRecord,
} from '@/lib/attendance-types';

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

function dateWib(ymd: string): string {
  return new Date(`${ymd}T12:00:00+07:00`).toLocaleDateString('id-ID', {
    timeZone: WIB,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
}

function timeWib(iso: string): string {
  return new Date(iso).toLocaleTimeString('id-ID', {
    timeZone: WIB,
    hour: '2-digit',
    minute: '2-digit',
  });
}

function recordStatus(record: AttendanceRecord) {
  if (record.is_late) {
    return { label: `Telat ${formatMinutes(record.late_minutes)}`, className: 'bg-brick-faint text-brick-dark' };
  }
  if (record.minutes_after_start > 0) {
    return { label: `Warning ${formatMinutes(record.minutes_after_start)}`, className: 'bg-mustard-faint text-mustard' };
  }
  return { label: 'Tepat waktu', className: 'bg-leaf/10 text-leaf' };
}

function requestStatus(status: 'pending' | 'approved' | 'rejected') {
  if (status === 'approved') return { label: 'Disetujui', className: 'bg-leaf/10 text-leaf' };
  if (status === 'rejected') return { label: 'Ditolak', className: 'bg-brick-faint text-brick-dark' };
  return { label: 'Menunggu', className: 'bg-mustard-faint text-mustard' };
}

export default async function AttendanceEmployeeDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ userId: string }>;
  searchParams: Promise<{ ym?: string }>;
}) {
  await requirePermission('attendance.manage');
  const { userId } = await params;
  const sp = await searchParams;
  const ym = (sp.ym && parseYm(sp.ym)) ?? wibDate(new Date()).slice(0, 7);
  const { start, end } = wibMonthRange(ym);
  const supabase = await getSupabaseServer();

  const { data: employeesData, error: employeesError } = await supabase.rpc('attendance_employee_list');
  if (employeesError) {
    return (
      <p className="rounded-md border border-brick/30 bg-brick-faint px-3 py-2 text-sm text-brick-dark" role="alert">
        Gagal memuat data karyawan.
      </p>
    );
  }
  const employee = ((employeesData ?? []) as Employee[]).find((row) => row.user_id === userId);
  if (!employee) notFound();

  const [recordsRes, correctionsRes, absencesRes, reportRes] = await Promise.all([
    supabase
      .from('attendance_records')
      .select('*')
      .eq('user_id', userId)
      .gte('attendance_date', start)
      .lt('attendance_date', end)
      .order('attendance_date', { ascending: false }),
    supabase
      .from('attendance_corrections')
      .select('*')
      .eq('user_id', userId)
      .gte('attendance_date', start)
      .lt('attendance_date', end)
      .order('attendance_date', { ascending: false }),
    supabase
      .from('attendance_absences')
      .select('*')
      .eq('user_id', userId)
      .lt('start_date', end)
      .gte('end_date', start)
      .order('start_date', { ascending: false }),
    supabase.rpc('report_attendance_monthly', { p_start: start, p_end: end }),
  ]);

  const recordsRaw = (recordsRes.data ?? []) as AttendanceRecord[];
  const photoUrls = await signAttendancePhotoUrls(supabase, recordsRaw);
  const records = recordsRaw.map((record) => ({
    ...record,
    photo_url: photoUrls.get(record.id) ?? null,
  }));
  const corrections = (correctionsRes.data ?? []) as AttendanceCorrection[];
  const absences = (absencesRes.data ?? []) as AttendanceAbsence[];

  const report = (reportRes.data ?? { employees: [] }) as AttendanceMonthlyReport;
  const employeeReport = report.employees.find((row) => row.user_id === userId);

  const presentDays = employeeReport?.present_days ?? records.length;
  const excusedDays = employeeReport?.excused_days ?? 0;
  const absentDays = employeeReport?.absent_days ?? 0;
  const absentDates = employeeReport?.absent_dates ?? [];
  const lateDays = records.filter((r) => r.is_late).length;
  const lateMinutes = records.reduce((sum, r) => sum + r.late_minutes, 0);
  const warningDays = records.filter((r) => !r.is_late && r.minutes_after_start > 0).length;

  return (
    <div className="space-y-6 md:space-y-8">
      <div>
        <Link
          href={`/absen/admin?ym=${ym}&tab=report`}
          className="text-xs font-semibold text-clay hover:text-coal"
        >
          ‹ Kembali ke rekap
        </Link>
      </div>

      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="font-body text-[11px] font-semibold uppercase tracking-[0.22em] text-clay">
            Rekap bulanan · {monthLabel(ym)}
          </p>
          <h1 className="mt-2 font-display text-3xl leading-tight tracking-tight text-coal md:text-4xl">
            {employee.display_name}
          </h1>
          <p className="mt-2 text-sm text-coal-soft">
            Detail absensi harian, koreksi, dan ketidakhadiran bulan ini.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href={`/absen/admin/karyawan/${userId}?ym=${shiftMonth(ym, -1)}`}
            className="rounded-md border border-clay-soft px-3 py-1.5 text-xs font-semibold text-clay hover:text-coal"
          >
            ‹ Bulan lalu
          </Link>
          <Link
            href={`/absen/admin/karyawan/${userId}?ym=${shiftMonth(ym, 1)}`}
            className="rounded-md border border-clay-soft px-3 py-1.5 text-xs font-semibold text-clay hover:text-coal"
          >
            Bulan depan ›
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <Card variant="paper" className="px-4 py-3">
          <div className="text-[10px] uppercase tracking-[0.16em] text-clay">Hadir</div>
          <div className="mt-1 font-display text-2xl text-coal">{presentDays + excusedDays} hari</div>
        </Card>
        <Card variant="paper" className="px-4 py-3">
          <div className="text-[10px] uppercase tracking-[0.16em] text-clay">Masuk</div>
          <div className="mt-1 font-display text-2xl text-coal">{presentDays} hari</div>
        </Card>
        <Card variant="paper" className="px-4 py-3">
          <div className="text-[10px] uppercase tracking-[0.16em] text-clay">Izin</div>
          <div className="mt-1 font-display text-2xl text-coal">{excusedDays} hari</div>
        </Card>
        <Card variant="paper" className="px-4 py-3">
          <div className="text-[10px] uppercase tracking-[0.16em] text-clay">Tidak masuk</div>
          <div className={`mt-1 font-display text-2xl ${absentDays > 0 ? 'text-brick-dark' : 'text-coal'}`}>
            {absentDays} hari
          </div>
        </Card>
        <Card variant="paper" className="px-4 py-3">
          <div className="text-[10px] uppercase tracking-[0.16em] text-clay">Hari telat</div>
          <div className="mt-1 font-display text-2xl text-coal">{lateDays} hari</div>
          <div className="mt-0.5 text-[10px] text-mustard">warning {warningDays} hari</div>
        </Card>
        <Card variant="paper" className="px-4 py-3">
          <div className="text-[10px] uppercase tracking-[0.16em] text-clay">Total telat</div>
          <div className="mt-1 font-display text-2xl text-coal">{formatMinutes(lateMinutes)}</div>
        </Card>
      </div>
      <p className="text-xs text-clay">
        Izin/sakit/cuti dan koreksi yang sudah disetujui dihitung hadir, bukan tidak masuk.
      </p>

      <Card variant="paper" className="px-4 py-4 sm:px-5">
        <div className="flex items-center justify-between gap-3 border-b border-clay-soft/60 pb-3">
          <h2 className="font-display text-xl italic text-coal">Absensi harian</h2>
          <span className="text-xs text-clay">{records.length} hari</span>
        </div>
        {records.length === 0 ? (
          <p className="py-4 text-sm text-clay">Belum ada absensi bulan ini.</p>
        ) : (
          <ul className="divide-y divide-clay-soft/50">
            {records.map((record) => {
              const status = recordStatus(record);
              return (
                <li key={record.id} className="py-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-medium text-coal">{dateWib(record.attendance_date)}</p>
                      <p className="mt-0.5 text-xs text-clay">
                        Masuk {timeWib(record.check_in_at)} WIB
                        {record.source === 'correction' ? ' · koreksi' : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${status.className}`}>
                        {status.label}
                      </span>
                      {record.photo_url && (
                        <a
                          href={record.photo_url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-xs font-semibold text-brick hover:text-brick-dark"
                        >
                          Selfie →
                        </a>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card variant="paper" className="px-4 py-4 sm:px-5">
        <div className="flex items-center justify-between gap-3 border-b border-clay-soft/60 pb-3">
          <h2 className="font-display text-xl italic text-coal">Koreksi kehadiran</h2>
          <span className="text-xs text-clay">{corrections.length} pengajuan</span>
        </div>
        {corrections.length === 0 ? (
          <p className="py-4 text-sm text-clay">Tidak ada koreksi bulan ini.</p>
        ) : (
          <ul className="divide-y divide-clay-soft/50">
            {corrections.map((correction) => {
              const status = requestStatus(correction.status);
              return (
                <li key={correction.id} className="py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-medium text-coal">{dateWib(correction.attendance_date)}</p>
                    <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${status.className}`}>
                      {status.label}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-clay">
                    Minta masuk {timeWib(correction.requested_check_in_at)} WIB
                  </p>
                  <p className="mt-1 text-sm text-coal-soft">{correction.reason}</p>
                  {correction.review_note && (
                    <p className="mt-1 text-xs text-clay">Catatan: {correction.review_note}</p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card variant="paper" className="px-4 py-4 sm:px-5">
        <div className="flex items-center justify-between gap-3 border-b border-clay-soft/60 pb-3">
          <h2 className="font-display text-xl italic text-coal">Ketidakhadiran</h2>
          <span className="text-xs text-clay">{absences.length} pengajuan</span>
        </div>
        {absentDates.length > 0 && (
          <div className="mt-3 rounded-lg bg-brick-faint/60 px-3 py-2">
            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-brick-dark">
              Tanpa keterangan · {absentDates.length} hari
            </p>
            <p className="mt-1 text-sm text-brick-dark">{absentDates.map(dateWib).join(', ')}</p>
          </div>
        )}
        {absences.length === 0 ? (
          <p className="py-4 text-sm text-clay">Tidak ada pengajuan ketidakhadiran bulan ini.</p>
        ) : (
          <ul className="divide-y divide-clay-soft/50">
            {absences.map((absence) => {
              const status = requestStatus(absence.status);
              return (
                <li key={absence.id} className="py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-medium capitalize text-coal">{absence.type}</p>
                    <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${status.className}`}>
                      {status.label}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-clay">
                    {dateWib(absence.start_date)} – {dateWib(absence.end_date)}
                  </p>
                  <p className="mt-1 text-sm text-coal-soft">{absence.reason}</p>
                  {absence.review_note && (
                    <p className="mt-1 text-xs text-clay">Catatan: {absence.review_note}</p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
