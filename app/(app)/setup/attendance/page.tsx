import { getSupabaseServer } from '@/lib/supabase/server';
import { requirePermission } from '@/lib/auth/session';
import type { AttendanceSettings } from '@/lib/attendance-types';
import { AttendanceSettingsForm } from './attendance-settings-form';

export const dynamic = 'force-dynamic';

export default async function AttendanceSettingsPage() {
  await requirePermission('attendance.manage');
  const supabase = await getSupabaseServer();

  const { data, error } = await supabase
    .from('attendance_settings')
    .select('*')
    .eq('id', 1)
    .single();
  const settings = data as AttendanceSettings | null;

  return (
    <div className="space-y-8">
      <div className="max-w-2xl">
        <p className="font-body text-[11px] font-semibold uppercase tracking-[0.22em] text-clay">Setup</p>
        <h1 className="mt-2 font-display text-3xl leading-tight tracking-tight text-coal md:text-4xl">
          Pengaturan <span className="italic">absensi</span>
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-coal-soft">
          Jam masuk, toleransi, hari kerja, titik warung, dan radius. Semua bisa diubah tanpa deploy.
        </p>
      </div>

      {error || !settings ? (
        <p className="rounded-md border border-brick/30 bg-brick-faint px-3 py-2 text-sm text-brick-dark" role="alert">
          Gagal memuat pengaturan absensi. Pastikan migrasi 0049 sudah dijalankan.
        </p>
      ) : (
        <AttendanceSettingsForm initial={settings} />
      )}
    </div>
  );
}
