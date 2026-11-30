'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { AttendanceSettings } from '@/lib/attendance-types';

const DAYS = [
  { value: 1, label: 'Senin' },
  { value: 2, label: 'Selasa' },
  { value: 3, label: 'Rabu' },
  { value: 4, label: 'Kamis' },
  { value: 5, label: 'Jumat' },
  { value: 6, label: 'Sabtu' },
  { value: 0, label: 'Minggu' },
];

export function AttendanceSettingsForm({ initial }: { initial: AttendanceSettings }) {
  const router = useRouter();
  const [shiftStart, setShiftStart] = useState(initial.shift_start.slice(0, 5));
  const [tolerance, setTolerance] = useState(String(initial.tolerance_minutes));
  const [workDays, setWorkDays] = useState<number[]>(initial.work_days);
  const [latitude, setLatitude] = useState(initial.latitude === null ? '' : String(initial.latitude));
  const [longitude, setLongitude] = useState(initial.longitude === null ? '' : String(initial.longitude));
  const [radius, setRadius] = useState(String(initial.radius_m));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);

  function toggleDay(day: number) {
    setWorkDays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day].sort((a, b) => a - b),
    );
  }

  function useMyLocation() {
    setError(null);
    if (!navigator.geolocation) {
      setError('Browser ini tidak mendukung GPS.');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLatitude(pos.coords.latitude.toFixed(6));
        setLongitude(pos.coords.longitude.toFixed(6));
        setLocating(false);
        toast.success('Lokasi terisi dari GPS');
      },
      () => {
        setLocating(false);
        setError('Gagal mengambil lokasi. Izinkan akses lokasi lalu coba lagi.');
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const lat = latitude.trim() === '' ? null : Number(latitude);
      const lng = longitude.trim() === '' ? null : Number(longitude);
      const payload = {
        shift_start: shiftStart,
        tolerance_minutes: Number(tolerance),
        work_days: workDays,
        latitude: lat,
        longitude: lng,
        radius_m: Number(radius),
      };
      const res = await fetch('/api/attendance/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data.error === 'invalid_body') throw new Error('Isian belum valid. Cek jam, radius, dan koordinat.');
        throw new Error(data.error ?? 'Gagal menyimpan pengaturan.');
      }
      toast.success('Pengaturan absensi disimpan');
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan.');
    } finally {
      setBusy(false);
    }
  }

  const mapsHref =
    latitude.trim() !== '' && longitude.trim() !== ''
      ? `https://www.google.com/maps?q=${latitude},${longitude}`
      : null;

  return (
    <form onSubmit={submit} className="space-y-5">
      {error && (
        <p className="rounded-md border border-brick/30 bg-brick-faint px-3 py-2 text-sm text-brick-dark" role="alert">
          {error}
        </p>
      )}

      <div className="grid gap-5 md:grid-cols-2">
        <Card variant="paper" className="px-5 py-5">
          <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-clay">Jam kerja</p>
          <div className="mt-4 grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="shift-start">Jam masuk</Label>
              <Input id="shift-start" type="time" value={shiftStart} onChange={(e) => setShiftStart(e.target.value)} required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="tolerance">Toleransi (menit)</Label>
              <Input
                id="tolerance"
                type="number"
                min={0}
                max={120}
                value={tolerance}
                onChange={(e) => setTolerance(e.target.value)}
                required
              />
            </div>
          </div>
          <div className="mt-4 space-y-2">
            <Label>Hari kerja</Label>
            <div className="flex flex-wrap gap-3">
              {DAYS.map((d) => (
                <label key={d.value} className="flex items-center gap-1.5 text-sm text-coal-soft">
                  <input
                    type="checkbox"
                    checked={workDays.includes(d.value)}
                    onChange={() => toggleDay(d.value)}
                    className="size-4 rounded border-clay-soft accent-brick"
                  />
                  {d.label}
                </label>
              ))}
            </div>
            <p className="text-xs text-clay">Hari di luar centang tidak dihitung telat.</p>
          </div>
        </Card>

        <Card variant="paper" className="px-5 py-5">
          <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-clay">Lokasi warung</p>
          <div className="mt-4 grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="latitude">Latitude</Label>
              <Input
                id="latitude"
                type="number"
                step="any"
                value={latitude}
                onChange={(e) => setLatitude(e.target.value)}
                placeholder="-5.429"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="longitude">Longitude</Label>
              <Input
                id="longitude"
                type="number"
                step="any"
                value={longitude}
                onChange={(e) => setLongitude(e.target.value)}
                placeholder="105.261"
              />
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={useMyLocation} disabled={locating}>
              {locating ? 'Mengambil lokasi…' : 'Gunakan lokasi saya'}
            </Button>
            {mapsHref && (
              <a href={mapsHref} target="_blank" rel="noreferrer" className="text-xs font-semibold text-brick hover:text-brick-dark">
                Buka di Google Maps →
              </a>
            )}
          </div>
          <div className="mt-4 space-y-1.5">
            <Label htmlFor="radius">Radius (meter)</Label>
            <Input
              id="radius"
              type="number"
              min={10}
              max={5000}
              value={radius}
              onChange={(e) => setRadius(e.target.value)}
              required
            />
            <p className="text-xs text-clay">
              GPS dalam ruangan bisa meleset. 100–150 m biasanya cukup longgar.
            </p>
          </div>
        </Card>
      </div>

      <Button type="submit" disabled={busy || workDays.length === 0}>
        {busy ? 'Menyimpan…' : 'Simpan pengaturan'}
      </Button>
    </form>
  );
}
