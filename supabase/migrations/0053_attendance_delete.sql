-- 0053_attendance_delete.sql
-- Admin absensi boleh menghapus record kehadiran yang salah, termasuk selfie-nya.
-- Hapus record tidak menyentuh pengajuan koreksi/ketidakhadiran.

CREATE POLICY attendance_records_delete ON attendance_records
  FOR DELETE TO authenticated
  USING (public.has_permission(auth.uid(), 'attendance.manage'));

CREATE POLICY attendance_storage_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'attendance'
    AND public.has_permission(auth.uid(), 'attendance.manage')
  );
