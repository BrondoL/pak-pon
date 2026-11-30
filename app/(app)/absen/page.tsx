import Link from 'next/link';
import { Card } from '@/components/ui/card';
import { getSupabaseServer } from '@/lib/supabase/server';
import { requirePermission } from '@/lib/auth/session';
import { parseYm } from '@/lib/date';
import { formatMinutes, wibDate, wibMonthRange } from '@/lib/attendance';
import { signAttendancePhotoUrls } from '@/lib/attendance-server';
import type {
  AttendanceAbsence,
  AttendanceCorrection,
  AttendanceRecord,
  AttendanceSettings,
} from '@/lib/attendance-types';
import { AttendanceCheckIn, AttendanceRequests } from './absen-client';

export const dynamic = 'force-dynamic';

const WIB = 'Asia/Jakarta';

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

function dateLabel(ymd: string): string {
  return new Date(`${ymd}T12:00:00+07:00`).toLocaleDateString('id-ID', {
    timeZone: WIB,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
}

function timeLabel(iso: string): string {
  return new Date(iso).toLocaleTimeString('id-ID', {
    timeZone: WIB,
    hour: '2-digit',
    minute: '2-digit',
  });
}

function statusPill(record: AttendanceRecord) {
  if (record.is_late) {
    return <span className="rounded-full bg-brick-faint px-2.5 py-1 text-[11px] font-semibold text-brick-dark">Telat {formatMinutes(record.late_minutes)}</span>;
  }
  if (record.minutes_after_start > 0) {
    return <span className="rounded-full bg-mustard-faint px-2.5 py-1 text-[11px] font-semibold text-mustard">Warning {formatMinutes(record.minutes_after_start)}</span>;
  }
  return <span className="rounded-full bg-leaf/10 px-2.5 py-1 text-[11px] font-semibold text-leaf">Tepat waktu</span>;
}

export default async function AbsenPage({
  searchParams,
}: {
  searchParams: Promise<{ ym?: string }>;
}) {
  const actor = await requirePermission('attendance.use');
  const sp = await searchParams;
  const today = wibDate(new Date());
  const ym = (sp.ym && parseYm(sp.ym)) ?? today.slice(0, 7);
  const { start, end } = wibMonthRange(ym);
  const supabase = await getSupabaseServer();

  const { data: settingsData, error: settingsError } = await supabase
    .from('attendance_settings')
    .select('*')
    .eq('id', 1)
    .single();
  const settings = settingsData as AttendanceSettings | null;

  if (settingsError || !settings) {
    return (
      <p className="rounded-md border border-brick/30 bg-brick-faint px-3 py-2 text-sm text-brick-dark" role="alert">
        Gagal memuat pengaturan absensi. Coba refresh halaman.
      </p>
    );
  }

  const [{ data: todayData }, { data: recordsData }, { data: correctionsData }, { data: absencesData }] =
    await Promise.all([
      supabase
        .from('attendance_records')
        .select('*')
        .eq('user_id', actor.userId)
        .eq('attendance_date', today)
        .maybeSingle(),
      supabase
        .from('attendance_records')
        .select('*')
        .eq('user_id', actor.userId)
        .gte('attendance_date', start)
        .lt('attendance_date', end)
        .order('attendance_date', { ascending: false }),
      supabase
        .from('attendance_corrections')
        .select('*')
        .eq('user_id', actor.userId)
        .order('created_at', { ascending: false })
        .limit(20),
      supabase
        .from('attendance_absences')
        .select('*')
        .eq('user_id', actor.userId)
        .order('created_at', { ascending: false })
        .limit(20),
    ]);

  const todayRecord = (todayData ?? null) as AttendanceRecord | null;
  const records = (recordsData ?? []) as AttendanceRecord[];
  const corrections = (correctionsData ?? []) as AttendanceCorrection[];
  const absences = (absencesData ?? []) as AttendanceAbsence[];

  const photoTargets = [
    ...(todayRecord ? [todayRecord] : []),
    ...records.filter((r) => !todayRecord || r.id !== todayRecord.id),
  ];
  const photoUrls = await signAttendancePhotoUrls(supabase, photoTargets);
  const withPhoto = (record: AttendanceRecord): AttendanceRecord => ({
    ...record,
    photo_url: photoUrls.get(record.id) ?? null,
  });
  const todayWithPhoto = todayRecord ? withPhoto(todayRecord) : null;

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="font-body text-[11px] font-semibold uppercase tracking-[0.22em] text-clay">Absensi</p>
          <h1 className="mt-2 font-display text-3xl leading-tight tracking-tight text-coal md:text-4xl">
            Absen <span className="italic">masuk</span>
          </h1>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-coal-soft">
            Selfie kamera depan + lokasi. Kalau lupa absen, ajukan koreksi di bawah.
          </p>
        </div>
        <div className="rounded-xl border border-clay-soft bg-paper-soft px-4 py-3 text-sm">
          <div className="text-[10px] uppercase tracking-[0.18em] text-clay">Hari ini</div>
          <div className="mt-1 font-display text-lg italic text-coal">{dateLabel(today)}</div>
        </div>
      </div>

      <AttendanceCheckIn settings={settings} todayRecord={todayWithPhoto} />

      <div className="flex items-center justify-between gap-3 rounded-xl border border-clay-soft bg-paper-soft px-4 py-3">
        <Link
          href={`/absen?ym=${shiftMonth(ym, -1)}`}
          className="text-xs font-semibold uppercase tracking-[0.16em] text-clay hover:text-coal"
        >
          ‹ Bulan sebelumnya
        </Link>
        <span className="font-display text-lg italic text-coal">{monthLabel(ym)}</span>
        <Link
          href={`/absen?ym=${shiftMonth(ym, 1)}`}
          className="text-xs font-semibold uppercase tracking-[0.16em] text-clay hover:text-coal"
        >
          Bulan berikutnya ›
        </Link>
      </div>

      <Card variant="paper" className="px-5 py-5">
        <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-clay">Riwayat absensi saya</p>
        {records.length === 0 ? (
          <p className="mt-3 text-sm text-clay">Belum ada absensi di bulan ini.</p>
        ) : (
          <ul className="mt-3 divide-y divide-clay-soft/60">
            {records.map((record) => {
              const r = withPhoto(record);
              return (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div>
                    <div className="font-medium text-coal">{dateLabel(r.attendance_date)}</div>
                    <div className="mt-0.5 text-xs text-clay">
                      Masuk {timeLabel(r.check_in_at)} WIB · jarak {Math.round(r.distance_m)} m
                      {r.accuracy_m !== null ? ` · akurasi ±${Math.round(r.accuracy_m)} m` : ''}
                      {r.source === 'correction' ? ' · koreksi' : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {r.needs_review && (
                      <span className="rounded-full bg-mustard-faint px-2.5 py-1 text-[11px] font-semibold text-mustard">Perlu dicek</span>
                    )}
                    {statusPill(r)}
                    {r.photo_url && (
                      <a href={r.photo_url} target="_blank" rel="noreferrer" className="text-xs font-semibold text-brick hover:text-brick-dark">
                        Selfie →
                      </a>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <AttendanceRequests today={today} corrections={corrections} absences={absences} />
    </div>
  );
}
