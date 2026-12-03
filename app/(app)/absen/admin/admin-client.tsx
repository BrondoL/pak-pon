'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { formatMinutes } from '@/lib/attendance';
import type {
  AttendanceAbsence,
  AttendanceCorrection,
  AttendanceMonthlyReport,
  AttendanceRecord,
} from '@/lib/attendance-types';

const WIB = 'Asia/Jakarta';

function timeWib(iso: string): string {
  return new Date(iso).toLocaleTimeString('id-ID', {
    timeZone: WIB,
    hour: '2-digit',
    minute: '2-digit',
  });
}

function dateWib(ymd: string): string {
  return new Date(`${ymd}T12:00:00+07:00`).toLocaleDateString('id-ID', {
    timeZone: WIB,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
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

function requestStatus(status: 'pending' | 'approved' | 'rejected') {
  if (status === 'approved') {
    return { label: 'Disetujui', className: 'bg-leaf/10 text-leaf' };
  }
  if (status === 'rejected') {
    return { label: 'Ditolak', className: 'bg-brick-faint text-brick-dark' };
  }
  return { label: 'Menunggu', className: 'bg-mustard-faint text-mustard' };
}

type Tab = 'daily' | 'corrections' | 'absences' | 'report';

function shiftDate(ymd: string, delta: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

export function AttendanceAdminClient({
  today,
  selectedDate,
  dailyRecords,
  corrections,
  absences,
  report,
}: {
  today: string;
  selectedDate: string;
  dailyRecords: AttendanceRecord[];
  corrections: AttendanceCorrection[];
  absences: AttendanceAbsence[];
  report: AttendanceMonthlyReport;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>('daily');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const pendingCorrections = corrections.filter((c) => c.status === 'pending');
  const historyCorrections = corrections.filter((c) => c.status !== 'pending');
  const pendingAbsences = absences.filter((a) => a.status === 'pending');
  const historyAbsences = absences.filter((a) => a.status !== 'pending');

  async function review(kind: 'corrections' | 'absences', id: string, status: 'approved' | 'rejected') {
    setBusyId(id);
    try {
      const res = await fetch(`/api/attendance/${kind}/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data.error === 'location_not_configured') {
          throw new Error('Atur lokasi warung dulu di Pengaturan Absensi.');
        }
        if (data.error === 'not_pending') throw new Error('Pengajuan ini sudah diproses.');
        throw new Error(data.error ?? 'Gagal memproses pengajuan.');
      }
      toast.success(status === 'approved' ? 'Pengajuan disetujui' : 'Pengajuan ditolak');
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal memproses pengajuan');
    } finally {
      setBusyId(null);
    }
  }

  async function removeRecord(record: AttendanceRecord) {
    setDeletingId(record.id);
    try {
      const res = await fetch(`/api/attendance/records/${record.id}`, {
        method: 'DELETE',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data.error === 'not_found') throw new Error('Absensi ini sudah tidak ada.');
        if (data.error === 'photo_delete_failed') {
          throw new Error('Selfie gagal dihapus. Coba lagi.');
        }
        throw new Error(data.error ?? 'Gagal menghapus absensi.');
      }
      toast.success('Absensi dihapus');
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menghapus absensi');
    } finally {
      setDeletingId(null);
    }
  }

  const tabs: Array<{ id: Tab; label: string; count?: number }> = [
    { id: 'daily', label: 'Harian', count: dailyRecords.length },
    { id: 'corrections', label: 'Koreksi', count: pendingCorrections.length },
    { id: 'absences', label: 'Ketidakhadiran', count: pendingAbsences.length },
    { id: 'report', label: 'Rekap bulanan' },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-1.5">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={[
              'rounded-full px-3 py-1.5 text-xs font-semibold transition-colors',
              tab === t.id
                ? 'bg-night text-ink'
                : 'border border-clay-soft bg-paper-soft text-coal-soft hover:border-coal-soft/40 hover:text-coal',
            ].join(' ')}
          >
            {t.label}
            {typeof t.count === 'number' && t.count > 0 ? ` (${t.count})` : ''}
          </button>
        ))}
      </div>

      {tab === 'daily' && (
        <Card variant="paper" className="px-5 py-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Link
              href={`/absen/admin?d=${shiftDate(selectedDate, -1)}`}
              className="text-xs font-semibold uppercase tracking-[0.14em] text-clay hover:text-coal"
            >
              ‹ Hari sebelumnya
            </Link>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="date"
                aria-label="Pilih tanggal absensi"
                value={selectedDate}
                max={today}
                onChange={(e) => {
                  if (e.target.value) router.push(`/absen/admin?d=${e.target.value}`);
                }}
                className="h-8 rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
              />
              {selectedDate !== today && (
                <Link
                  href="/absen/admin"
                  className="text-xs font-semibold text-brick hover:text-brick-dark"
                >
                  Hari ini
                </Link>
              )}
            </div>
            {selectedDate < today ? (
              <Link
                href={`/absen/admin?d=${shiftDate(selectedDate, 1)}`}
                className="text-xs font-semibold uppercase tracking-[0.14em] text-clay hover:text-coal"
              >
                Hari berikutnya ›
              </Link>
            ) : (
              <span className="text-xs text-clay-soft">Hari terakhir</span>
            )}
          </div>

          <p className="mt-4 text-[10px] font-semibold uppercase tracking-[0.18em] text-clay">
            Absensi harian · {dateWib(selectedDate)}
          </p>
          {dailyRecords.length === 0 ? (
            <p className="mt-3 text-sm text-clay">Tidak ada absensi pada tanggal ini.</p>
          ) : (
            <ul className="mt-3 divide-y divide-clay-soft/60">
              {dailyRecords.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div>
                    <div className="font-medium text-coal">{r.employee_name ?? r.user_id.slice(0, 8)}</div>
                    <div className="mt-0.5 text-xs text-clay">
                      Masuk {timeWib(r.check_in_at)} WIB · jarak {Math.round(r.distance_m)} m
                      {r.accuracy_m !== null ? ` · akurasi ±${Math.round(r.accuracy_m)} m` : ''}
                      {r.source === 'correction' ? ' · koreksi' : ''}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {r.needs_review && (
                      <span className="rounded-full bg-mustard-faint px-2.5 py-1 text-[11px] font-semibold text-mustard">Perlu dicek</span>
                    )}
                    {statusPill(r)}
                    {r.photo_url && (
                      <a href={r.photo_url} target="_blank" rel="noreferrer" className="text-xs font-semibold text-brick hover:text-brick-dark">
                        Selfie →
                      </a>
                    )}
                    <AlertDialog>
                      <AlertDialogTrigger
                        disabled={deletingId === r.id}
                        className="text-brick-dark hover:bg-brick-faint"
                        render={<Button variant="ghost" size="sm" />}
                      >
                        Hapus
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>
                            Hapus absensi {r.employee_name ?? r.user_id.slice(0, 8)}?
                          </AlertDialogTitle>
                          <AlertDialogDescription>
                            Absensi tanggal {dateWib(r.attendance_date)} pukul {timeWib(r.check_in_at)} WIB
                            akan dihapus permanen, termasuk foto selfie-nya. Tindakan ini tidak bisa dibatalkan.
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel disabled={deletingId === r.id}>Batal</AlertDialogCancel>
                          <AlertDialogAction
                            onClick={() => removeRecord(r)}
                            disabled={deletingId === r.id}
                            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                          >
                            {deletingId === r.id ? 'Menghapus…' : 'Ya, hapus'}
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {tab === 'corrections' && (
        <Card variant="paper" className="px-5 py-5">
          <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-clay">Menunggu persetujuan koreksi</p>
          {pendingCorrections.length === 0 ? (
            <p className="mt-3 text-sm text-clay">Tidak ada pengajuan koreksi.</p>
          ) : (
            <ul className="mt-3 divide-y divide-clay-soft/60">
              {pendingCorrections.map((c) => (
                <li key={c.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                  <div>
                    <div className="font-medium text-coal">{c.employee_name ?? c.user_id.slice(0, 8)}</div>
                    <div className="mt-0.5 text-xs text-clay">
                      {dateWib(c.attendance_date)} · minta masuk {timeWib(c.requested_check_in_at)} WIB
                    </div>
                    <p className="mt-1 text-sm text-coal-soft">{c.reason}</p>
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => review('corrections', c.id, 'approved')} disabled={busyId === c.id}>
                      Setujui
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => review('corrections', c.id, 'rejected')} disabled={busyId === c.id}>
                      Tolak
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <div className="mt-4 border-t border-clay-soft/60 pt-3">
            <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-clay">Riwayat bulan ini</p>
            {historyCorrections.length === 0 ? (
              <p className="mt-2 text-sm text-clay">Belum ada koreksi yang diproses bulan ini.</p>
            ) : (
              <ul className="mt-2 divide-y divide-clay-soft/50">
                {historyCorrections.map((c) => {
                  const status = requestStatus(c.status);
                  return (
                    <li key={c.id} className="flex flex-wrap items-start justify-between gap-3 py-2.5">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-coal">{c.employee_name ?? c.user_id.slice(0, 8)}</span>
                          <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${status.className}`}>
                            {status.label}
                          </span>
                        </div>
                        <div className="mt-0.5 text-xs text-clay">
                          {dateWib(c.attendance_date)} · minta masuk {timeWib(c.requested_check_in_at)} WIB
                        </div>
                        <p className="mt-1 text-sm text-coal-soft">{c.reason}</p>
                        {c.review_note && (
                          <p className="mt-1 text-xs text-clay">Catatan: {c.review_note}</p>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </Card>
      )}

      {tab === 'absences' && (
        <Card variant="paper" className="px-5 py-5">
          <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-clay">Menunggu persetujuan ketidakhadiran</p>
          {pendingAbsences.length === 0 ? (
            <p className="mt-3 text-sm text-clay">Tidak ada pengajuan ketidakhadiran.</p>
          ) : (
            <ul className="mt-3 divide-y divide-clay-soft/60">
              {pendingAbsences.map((a) => (
                <li key={a.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                  <div>
                    <div className="font-medium capitalize text-coal">{a.employee_name ?? a.user_id.slice(0, 8)} · {a.type}</div>
                    <div className="mt-0.5 text-xs text-clay">
                      {dateWib(a.start_date)} – {dateWib(a.end_date)}
                    </div>
                    <p className="mt-1 text-sm text-coal-soft">{a.reason}</p>
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => review('absences', a.id, 'approved')} disabled={busyId === a.id}>
                      Setujui
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => review('absences', a.id, 'rejected')} disabled={busyId === a.id}>
                      Tolak
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <div className="mt-4 border-t border-clay-soft/60 pt-3">
            <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-clay">Riwayat bulan ini</p>
            {historyAbsences.length === 0 ? (
              <p className="mt-2 text-sm text-clay">Belum ada ketidakhadiran yang diproses bulan ini.</p>
            ) : (
              <ul className="mt-2 divide-y divide-clay-soft/50">
                {historyAbsences.map((a) => {
                  const status = requestStatus(a.status);
                  return (
                    <li key={a.id} className="flex flex-wrap items-start justify-between gap-3 py-2.5">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium capitalize text-coal">
                            {a.employee_name ?? a.user_id.slice(0, 8)} · {a.type}
                          </span>
                          <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${status.className}`}>
                            {status.label}
                          </span>
                        </div>
                        <div className="mt-0.5 text-xs text-clay">
                          {dateWib(a.start_date)} – {dateWib(a.end_date)}
                        </div>
                        <p className="mt-1 text-sm text-coal-soft">{a.reason}</p>
                        {a.review_note && (
                          <p className="mt-1 text-xs text-clay">Catatan: {a.review_note}</p>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </Card>
      )}

      {tab === 'report' && (
        <div className="space-y-3">
          {report.employees.length === 0 ? (
            <Card variant="paper" className="px-5 py-5">
              <p className="text-sm text-clay">Belum ada karyawan dengan izin absensi.</p>
            </Card>
          ) : (
            report.employees.map((e) => {
              const records = e.records ?? [];
              return (
              <Card key={e.user_id} variant="paper" className="px-5 py-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-display text-xl italic text-coal">{e.display_name}</p>
                    <p className="mt-0.5 text-xs text-clay">
                      Hadir {e.present_days} hari · warning {e.warning_days} hari
                    </p>
                  </div>
                  <div className="flex gap-4 text-right">
                    <div>
                      <div className="text-[10px] uppercase tracking-[0.16em] text-clay">Hari telat</div>
                      <div className="font-display text-2xl text-coal">{e.late_days}</div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase tracking-[0.16em] text-clay">Total telat</div>
                      <div className="font-display text-2xl text-coal">{formatMinutes(e.late_minutes)}</div>
                    </div>
                  </div>
                </div>

                {e.late_dates.length > 0 && (
                  <ul className="mt-3 flex flex-wrap gap-2">
                    {e.late_dates.map((d) => (
                      <li key={d.date} className="rounded-full bg-brick-faint px-2.5 py-1 text-[11px] text-brick-dark">
                        {dateWib(d.date)} · {timeWib(d.check_in_at)} · {formatMinutes(d.late_minutes)}
                      </li>
                    ))}
                  </ul>
                )}

                {e.absences.length > 0 && (
                  <ul className="mt-2 flex flex-wrap gap-2">
                    {e.absences.map((a, idx) => (
                      <li key={`${a.type}-${a.start_date}-${idx}`} className="max-w-xs rounded-lg bg-cream px-2.5 py-1.5 text-[11px] text-coal-soft">
                        <span className="capitalize">{a.type} · {dateWib(a.start_date)}–{dateWib(a.end_date)}</span>
                        {a.reason && (
                          <span className="mt-0.5 block text-[10px] normal-case text-clay">
                            “{a.reason}”
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}

                <details className="group mt-3 border-t border-clay-soft/60 pt-3">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-xs font-semibold text-coal-soft marker:hidden [&::-webkit-details-marker]:hidden">
                    <span>Riwayat harian · {records.length} hari</span>
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="h-3.5 w-3.5 transition-transform group-open:rotate-180"
                      aria-hidden
                    >
                      <path d="m6 9 6 6 6-6" />
                    </svg>
                  </summary>
                  {records.length === 0 ? (
                    <p className="mt-2 text-xs text-clay">Belum ada record absensi bulan ini.</p>
                  ) : (
                    <ul className="mt-2 divide-y divide-clay-soft/50">
                      {records.map((r) => (
                        <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                          <div>
                            <Link
                              href={`/absen/admin?d=${r.attendance_date}`}
                              className="text-sm font-medium text-coal hover:text-brick"
                            >
                              {dateWib(r.attendance_date)}
                            </Link>
                            <div className="text-xs text-clay">
                              Masuk {timeWib(r.check_in_at)} WIB
                              {r.source === 'correction' ? ' · koreksi' : ''}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            {r.needs_review && (
                              <span className="rounded-full bg-mustard-faint px-2.5 py-1 text-[11px] font-semibold text-mustard">
                                Perlu dicek
                              </span>
                            )}
                            {statusPill(r)}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </details>
              </Card>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
