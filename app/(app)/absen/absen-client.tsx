'use client';

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { compressSelfie } from '@/lib/compress';
import { formatMinutes } from '@/lib/attendance';
import type {
  AttendanceAbsence,
  AttendanceCorrection,
  AttendanceRecord,
  AttendanceSettings,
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
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
}

function StatusPill({ record }: { record: AttendanceRecord }) {
  if (record.is_late) {
    return (
      <span className="rounded-full bg-brick-faint px-2.5 py-1 text-[11px] font-semibold text-brick-dark">
        Telat {formatMinutes(record.late_minutes)}
      </span>
    );
  }
  if (record.minutes_after_start > 0) {
    return (
      <span className="rounded-full bg-mustard-faint px-2.5 py-1 text-[11px] font-semibold text-mustard">
        Warning {formatMinutes(record.minutes_after_start)}
      </span>
    );
  }
  return (
    <span className="rounded-full bg-leaf/10 px-2.5 py-1 text-[11px] font-semibold text-leaf">
      Tepat waktu
    </span>
  );
}

function gpsErrorMessage(err: unknown): string {
  if (typeof err === 'object' && err !== null && 'code' in err && typeof err.code === 'number') {
    if (err.code === 1) return 'Izin lokasi ditolak. Aktifkan lokasi untuk absen.';
    if (err.code === 2) return 'Lokasi tidak tersedia. Coba di tempat terbuka.';
    if (err.code === 3) return 'GPS terlalu lama merespons. Coba lagi.';
  }
  return 'Gagal mengambil lokasi. Pastikan GPS aktif.';
}

function getPosition(): Promise<GeolocationPosition> {
  const { promise, resolve, reject } = Promise.withResolvers<GeolocationPosition>();
  if (!navigator.geolocation) {
    reject(new Error('gps_required'));
    return promise;
  }
  navigator.geolocation.getCurrentPosition(resolve, reject, {
    enableHighAccuracy: true,
    timeout: 15000,
    maximumAge: 0,
  });
  return promise;
}

export function AttendanceCheckIn({
  settings,
  todayRecord,
}: {
  settings: AttendanceSettings;
  todayRecord: AttendanceRecord | null;
}) {
  const router = useRouter();
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const pendingFileRef = useRef<File | null>(null);
  const [stage, setStage] = useState<'idle' | 'locating' | 'camera' | 'review' | 'uploading'>('idle');
  const [coords, setCoords] = useState<{ lat: number; lng: number; accuracy: number | null } | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function stopCamera() {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }

  function clearPreview() {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    previewUrlRef.current = null;
    pendingFileRef.current = null;
    setPreviewUrl(null);
  }

  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    };
  }, []);

  async function openCamera() {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user' },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setStage('camera');
    } catch {
      stopCamera();
      setStage('idle');
      setError('Kamera tidak bisa dibuka. Izinkan akses kamera lalu coba lagi.');
    }
  }

  async function start() {
    setError(null);
    setStage('locating');
    clearPreview();

    let pos: GeolocationPosition;
    try {
      pos = await getPosition();
    } catch (err) {
      setStage('idle');
      setError(err instanceof Error && err.message === 'gps_required' ? 'GPS tidak didukung browser ini.' : gpsErrorMessage(err));
      return;
    }

    setCoords({
      lat: pos.coords.latitude,
      lng: pos.coords.longitude,
      accuracy: Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : null,
    });

    await openCamera();
  }

  async function capturePhoto() {
    const video = videoRef.current;
    if (!video || !coords) return;
    if (!video.videoWidth || !video.videoHeight) {
      setError('Kamera belum siap. Tunggu sebentar lalu coba lagi.');
      return;
    }

    setError(null);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Kamera belum siap.');

      // Mirror hasil capture supaya sama dengan preview cermin.
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', 0.85),
      );
      if (!blob) throw new Error('Gagal mengambil foto.');

      const raw = new File([blob], 'selfie.jpg', { type: 'image/jpeg' });
      const compressed = await compressSelfie(raw);

      clearPreview();
      pendingFileRef.current = compressed;
      const url = URL.createObjectURL(compressed);
      previewUrlRef.current = url;
      setPreviewUrl(url);
      stopCamera();
      setStage('review');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengambil foto.');
    }
  }

  async function retake() {
    clearPreview();
    await openCamera();
  }

  async function submit() {
    const file = pendingFileRef.current;
    if (!file || !coords) return;
    setError(null);
    setStage('uploading');
    try {
      const form = new FormData();
      form.append('photo', file);
      form.append('latitude', String(coords.lat));
      form.append('longitude', String(coords.lng));
      if (coords.accuracy !== null) form.append('accuracy', String(coords.accuracy));

      const res = await fetch('/api/attendance/check-in', { method: 'POST', body: form });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        if (data.error === 'outside_radius') {
          throw new Error(
            `Lokasi di luar radius (${Math.round(data.distance_m)} m, radius ${data.radius_m} m).`,
          );
        }
        if (data.error === 'already_checked_in') throw new Error('Kamu sudah absen hari ini.');
        if (data.error === 'location_not_configured') throw new Error('Admin belum mengatur lokasi warung.');
        if (data.error === 'photo_size_invalid') throw new Error('Foto terlalu besar. Coba lagi.');
        throw new Error(data.error ?? 'Gagal menyimpan absensi.');
      }

      stopCamera();
      clearPreview();
      setCoords(null);
      setStage('idle');
      toast.success(
        data.within_tolerance_warning
          ? 'Absen tercatat. Masih dalam toleransi, tapi sudah lewat jam masuk.'
          : 'Absen tercatat.',
      );
      router.refresh();
    } catch (err) {
      setStage('review');
      setError(err instanceof Error ? err.message : 'Gagal menyimpan absensi.');
    }
  }

  function cancel() {
    stopCamera();
    clearPreview();
    setCoords(null);
    setError(null);
    setStage('idle');
  }

  if (todayRecord) {
    return (
      <Card variant="paper" className="px-5 py-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[10px] uppercase tracking-[0.18em] text-clay">Absensi hari ini</p>
            <p className="mt-1 font-display text-3xl tracking-tight text-coal">
              {timeWib(todayRecord.check_in_at)} <span className="text-base text-coal-soft">WIB</span>
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <StatusPill record={todayRecord} />
              {todayRecord.needs_review && (
                <span className="rounded-full bg-mustard-faint px-2.5 py-1 text-[11px] font-semibold text-mustard">
                  Perlu dicek admin
                </span>
              )}
            </div>
          </div>
          {todayRecord.photo_url && (
            <a
              href={todayRecord.photo_url}
              target="_blank"
              rel="noreferrer"
              className="text-xs font-semibold text-brick hover:text-brick-dark"
            >
              Lihat selfie →
            </a>
          )}
        </div>
        <p className="mt-3 text-xs text-clay">
          Jarak {Math.round(todayRecord.distance_m)} m dari titik warung
          {todayRecord.accuracy_m !== null ? ` · akurasi ±${Math.round(todayRecord.accuracy_m)} m` : ''}
        </p>
      </Card>
    );
  }

  const locationReady = settings.latitude !== null && settings.longitude !== null;
  const step = stage === 'idle' || stage === 'locating' ? 1 : stage === 'camera' || stage === 'review' ? 2 : 3;
  const steps: Array<{ n: number; label: string }> = [
    { n: 1, label: 'Lokasi' },
    { n: 2, label: 'Selfie' },
    { n: 3, label: 'Kirim' },
  ];

  return (
    <Card variant="paper" className="px-5 py-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[10px] uppercase tracking-[0.18em] text-clay">Absen masuk</p>
          <p className="mt-1 font-display text-2xl italic text-coal">
            Ambil selfie, cek hasil, lalu kirim.
          </p>
          <p className="mt-1 text-xs text-coal-soft">
            Jam masuk {settings.shift_start.slice(0, 5)} WIB · toleransi {settings.tolerance_minutes} menit
            · radius {settings.radius_m} m
          </p>
        </div>
        <div className="text-right text-[11px] text-clay">
          <div>Kamera depan</div>
          <div>GPS wajib aktif</div>
        </div>
      </div>

      <ol className="mt-4 flex flex-wrap items-center gap-1.5" aria-label="Langkah absen">
        {steps.map((s) => (
          <li
            key={s.n}
            className={[
              'rounded-full px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.14em]',
              step === s.n
                ? 'bg-night text-ink'
                : step > s.n
                  ? 'bg-leaf/10 text-leaf'
                  : 'border border-clay-soft text-clay',
            ].join(' ')}
          >
            {s.n}. {s.label}
          </li>
        ))}
      </ol>

      {!locationReady && (
        <p className="mt-4 rounded-md border border-mustard/40 bg-mustard-faint px-3 py-2 text-sm text-coal" role="alert">
          Admin belum mengatur titik lokasi warung. Absen belum bisa dipakai.
        </p>
      )}

      {error && (
        <p className="mt-4 rounded-md border border-brick/30 bg-brick-faint px-3 py-2 text-sm text-brick-dark" role="alert">
          {error}
        </p>
      )}

      <div className={stage === 'camera' ? 'mt-4' : 'hidden'}>
        <div className="relative mx-auto w-full max-w-sm overflow-hidden rounded-2xl border border-clay-soft bg-night">
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className="aspect-[3/4] w-full -scale-x-100 object-cover"
          />
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="h-[62%] w-[58%] rounded-[50%] border-2 border-white/50" />
          </div>
          <p className="pointer-events-none absolute inset-x-0 bottom-3 text-center text-[11px] font-medium text-white/80">
            Posisikan wajah di dalam lingkaran
          </p>
        </div>
        <p className="mt-1.5 text-center text-[11px] text-clay">
          Tampilan kamera dicerminkan seperti selfie.
        </p>
      </div>

      {previewUrl && (stage === 'review' || stage === 'uploading') && (
        <div className="relative mx-auto mt-4 w-full max-w-sm overflow-hidden rounded-2xl border border-clay-soft bg-night">
          <Image
            src={previewUrl}
            alt="Pratinjau selfie"
            width={480}
            height={640}
            unoptimized
            className="aspect-[3/4] w-full object-cover"
          />
          {stage === 'uploading' && (
            <div className="absolute inset-0 flex items-center justify-center bg-night/60 text-sm font-semibold text-ink">
              Menyimpan absensi…
            </div>
          )}
        </div>
      )}

      <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        {stage === 'idle' && (
          <Button size="lg" onClick={start} disabled={!locationReady} className="w-full sm:w-auto">
            Mulai selfie
          </Button>
        )}
        {stage === 'locating' && (
          <>
            <p className="text-sm text-clay" role="status">Mengambil lokasi…</p>
            <Button variant="secondary" onClick={cancel}>Batal</Button>
          </>
        )}
        {stage === 'camera' && (
          <>
            <Button size="lg" onClick={capturePhoto} className="w-full sm:w-auto">
              Ambil foto
            </Button>
            <Button variant="secondary" onClick={cancel}>Batal</Button>
          </>
        )}
        {stage === 'review' && (
          <>
            <Button size="lg" onClick={submit} className="w-full sm:w-auto">
              Kirim absen
            </Button>
            <Button variant="secondary" onClick={retake}>Ambil ulang</Button>
            <Button variant="ghost" onClick={cancel}>Batal</Button>
          </>
        )}
        {stage === 'uploading' && (
          <p className="text-sm text-clay" role="status">Menyimpan absensi…</p>
        )}
      </div>

      {coords && stage !== 'idle' && (
        <p className="mt-3 text-xs text-clay">
          Akurasi GPS ±{coords.accuracy !== null ? Math.round(coords.accuracy) : '?'} m
          {coords.accuracy !== null && coords.accuracy > 100 ? ' · lokasi kurang presisi' : ''}
        </p>
      )}
    </Card>
  );
}

function statusBadge(status: 'pending' | 'approved' | 'rejected') {
  if (status === 'approved') {
    return 'bg-leaf/10 text-leaf';
  }
  if (status === 'rejected') {
    return 'bg-brick-faint text-brick-dark';
  }
  return 'bg-mustard-faint text-mustard';
}

function statusLabel(status: 'pending' | 'approved' | 'rejected') {
  return status === 'approved' ? 'Disetujui' : status === 'rejected' ? 'Ditolak' : 'Menunggu';
}

export function AttendanceRequests({
  today,
  corrections,
  absences,
}: {
  today: string;
  corrections: AttendanceCorrection[];
  absences: AttendanceAbsence[];
}) {
  const router = useRouter();
  const [correctionDate, setCorrectionDate] = useState(today);
  const [correctionTime, setCorrectionTime] = useState('09:00');
  const [correctionReason, setCorrectionReason] = useState('');
  const [absenceStart, setAbsenceStart] = useState(today);
  const [absenceEnd, setAbsenceEnd] = useState(today);
  const [absenceType, setAbsenceType] = useState<'izin' | 'sakit' | 'cuti' | 'lainnya'>('izin');
  const [absenceReason, setAbsenceReason] = useState('');
  const [busy, setBusy] = useState<'correction' | 'absence' | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submitCorrection(e: React.FormEvent) {
    e.preventDefault();
    setBusy('correction');
    setError(null);
    try {
      const res = await fetch('/api/attendance/corrections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          attendance_date: correctionDate,
          check_in_time: correctionTime,
          reason: correctionReason,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data.error === 'correction_pending') throw new Error('Sudah ada pengajuan koreksi yang menunggu untuk tanggal itu.');
        if (data.error === 'future_date') throw new Error('Tanggal koreksi tidak boleh di masa depan.');
        throw new Error(data.error ?? 'Gagal mengirim koreksi.');
      }
      toast.success('Pengajuan koreksi terkirim');
      setCorrectionReason('');
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengirim koreksi.');
    } finally {
      setBusy(null);
    }
  }

  async function submitAbsence(e: React.FormEvent) {
    e.preventDefault();
    setBusy('absence');
    setError(null);
    try {
      const res = await fetch('/api/attendance/absences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          start_date: absenceStart,
          end_date: absenceEnd,
          type: absenceType,
          reason: absenceReason,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? 'Gagal mengirim ketidakhadiran.');
      toast.success('Pengajuan ketidakhadiran terkirim');
      setAbsenceReason('');
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengirim ketidakhadiran.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-5">
      {error && (
        <p className="rounded-md border border-brick/30 bg-brick-faint px-3 py-2 text-sm text-brick-dark" role="alert">
          {error}
        </p>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        <Card variant="paper" className="px-5 py-5">
          <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-clay">Koreksi lupa absen</p>
          <form onSubmit={submitCorrection} className="mt-4 space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="correction-date">Tanggal</Label>
                <Input
                  id="correction-date"
                  type="date"
                  max={today}
                  value={correctionDate}
                  onChange={(e) => setCorrectionDate(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="correction-time">Jam masuk</Label>
                <Input
                  id="correction-time"
                  type="time"
                  value={correctionTime}
                  onChange={(e) => setCorrectionTime(e.target.value)}
                  required
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="correction-reason">Alasan</Label>
              <Textarea
                id="correction-reason"
                value={correctionReason}
                onChange={(e) => setCorrectionReason(e.target.value)}
                placeholder="Contoh: lupa absen karena langsung buka warung"
                required
              />
            </div>
            <Button type="submit" disabled={busy !== null}>
              {busy === 'correction' ? 'Mengirim…' : 'Ajukan koreksi'}
            </Button>
          </form>
        </Card>

        <Card variant="paper" className="px-5 py-5">
          <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-clay">Izin / sakit / cuti</p>
          <form onSubmit={submitAbsence} className="mt-4 space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="absence-start">Mulai</Label>
                <Input
                  id="absence-start"
                  type="date"
                  value={absenceStart}
                  onChange={(e) => setAbsenceStart(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="absence-end">Selesai</Label>
                <Input
                  id="absence-end"
                  type="date"
                  value={absenceEnd}
                  onChange={(e) => setAbsenceEnd(e.target.value)}
                  required
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="absence-type">Jenis</Label>
              <select
                id="absence-type"
                value={absenceType}
                onChange={(e) => setAbsenceType(e.target.value as typeof absenceType)}
                className="h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <option value="izin">Izin</option>
                <option value="sakit">Sakit</option>
                <option value="cuti">Cuti</option>
                <option value="lainnya">Lainnya</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="absence-reason">Alasan</Label>
              <Textarea
                id="absence-reason"
                value={absenceReason}
                onChange={(e) => setAbsenceReason(e.target.value)}
                placeholder="Contoh: sakit demam, tidak bisa masuk"
                required
              />
            </div>
            <Button type="submit" variant="secondary" disabled={busy !== null}>
              {busy === 'absence' ? 'Mengirim…' : 'Ajukan ketidakhadiran'}
            </Button>
          </form>
        </Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card variant="paper" className="px-5 py-5">
          <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-clay">Riwayat pengajuan koreksi</p>
          {corrections.length === 0 ? (
            <p className="mt-3 text-sm text-clay">Belum ada pengajuan.</p>
          ) : (
            <ul className="mt-3 divide-y divide-clay-soft/60">
              {corrections.map((c) => (
                <li key={c.id} className="py-2.5 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-coal">{dateWib(c.attendance_date)}</span>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${statusBadge(c.status)}`}>
                      {statusLabel(c.status)}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-clay">
                    Jam diminta {timeWib(c.requested_check_in_at)} WIB · {c.reason}
                  </p>
                  {c.review_note && <p className="mt-1 text-xs text-coal-soft">Catatan admin: {c.review_note}</p>}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card variant="paper" className="px-5 py-5">
          <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-clay">Riwayat ketidakhadiran</p>
          {absences.length === 0 ? (
            <p className="mt-3 text-sm text-clay">Belum ada pengajuan.</p>
          ) : (
            <ul className="mt-3 divide-y divide-clay-soft/60">
              {absences.map((a) => (
                <li key={a.id} className="py-2.5 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium capitalize text-coal">{a.type}</span>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${statusBadge(a.status)}`}>
                      {statusLabel(a.status)}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-clay">
                    {dateWib(a.start_date)} – {dateWib(a.end_date)}
                  </p>
                  <p className="mt-0.5 text-xs text-clay">{a.reason}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
