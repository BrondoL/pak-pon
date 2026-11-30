-- 0049_attendance.sql
-- Absensi karyawan: setting jam/lokasi, check-in selfie+GPS, koreksi lupa absen,
-- izin/sakit/cuti, dan rekap telat bulanan.
--
-- Keputusan produk (spec 2026-11-14):
-- - Check-in saja, tanpa check-out.
-- - Telat dihitung dari jam masuk + toleransi; warning terpisah kalau masih
--   di dalam toleransi.
-- - Tanggal absensi = kalender WIB, BUKAN businessDate() yang pakai cutoff 12:00.
-- - Foto selfie disimpan di bucket privat `attendance`, retensi 45 hari.

-- ------------------------------------------------------------
-- 1. Setting (singleton)
-- ------------------------------------------------------------
CREATE TABLE attendance_settings (
  id                 smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  shift_start        time NOT NULL DEFAULT '09:00',
  tolerance_minutes  int NOT NULL DEFAULT 10 CHECK (tolerance_minutes >= 0),
  work_days          smallint[] NOT NULL DEFAULT '{1,2,3,4,5,6}',
  latitude           double precision,
  longitude          double precision,
  radius_m           int NOT NULL DEFAULT 150 CHECK (radius_m > 0),
  updated_by         uuid REFERENCES profiles(user_id) ON DELETE SET NULL,
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT attendance_settings_lat_check
    CHECK (latitude IS NULL OR (latitude >= -90 AND latitude <= 90)),
  CONSTRAINT attendance_settings_lng_check
    CHECK (longitude IS NULL OR (longitude >= -180 AND longitude <= 180)),
  CONSTRAINT attendance_settings_work_days_check
    CHECK (work_days <@ ARRAY[0,1,2,3,4,5,6]::smallint[])
);

INSERT INTO attendance_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TRIGGER trg_attendance_settings_updated
  BEFORE UPDATE ON attendance_settings
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ------------------------------------------------------------
-- 2. Pengajuan koreksi & ketidakhadiran
-- ------------------------------------------------------------
CREATE TABLE attendance_corrections (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                uuid NOT NULL REFERENCES profiles(user_id) ON DELETE CASCADE,
  attendance_date        date NOT NULL,
  requested_check_in_at  timestamptz NOT NULL,
  reason                 text NOT NULL CHECK (length(btrim(reason)) > 0),
  status                 text NOT NULL DEFAULT 'pending'
                         CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewed_by            uuid REFERENCES profiles(user_id) ON DELETE SET NULL,
  reviewed_at            timestamptz,
  review_note            text,
  created_at             timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_attendance_corrections_user_date
  ON attendance_corrections(user_id, attendance_date DESC);
CREATE INDEX idx_attendance_corrections_status
  ON attendance_corrections(status, created_at DESC);

CREATE TABLE attendance_absences (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES profiles(user_id) ON DELETE CASCADE,
  start_date   date NOT NULL,
  end_date     date NOT NULL,
  type         text NOT NULL CHECK (type IN ('izin', 'sakit', 'cuti', 'lainnya')),
  reason       text NOT NULL CHECK (length(btrim(reason)) > 0),
  status       text NOT NULL DEFAULT 'pending'
               CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewed_by  uuid REFERENCES profiles(user_id) ON DELETE SET NULL,
  reviewed_at  timestamptz,
  review_note  text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT attendance_absences_range_check CHECK (end_date >= start_date)
);

CREATE INDEX idx_attendance_absences_user_range
  ON attendance_absences(user_id, start_date DESC);
CREATE INDEX idx_attendance_absences_status
  ON attendance_absences(status, created_at DESC);

-- ------------------------------------------------------------
-- 3. Record kehadiran
-- ------------------------------------------------------------
CREATE TABLE attendance_records (
  id                          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                     uuid NOT NULL REFERENCES profiles(user_id) ON DELETE CASCADE,
  attendance_date             date NOT NULL,
  check_in_at                 timestamptz NOT NULL,
  latitude                    double precision NOT NULL,
  longitude                   double precision NOT NULL,
  accuracy_m                  double precision,
  distance_m                  double precision NOT NULL,
  photo_path                  text,
  is_late                     boolean NOT NULL DEFAULT false,
  minutes_after_start         int NOT NULL DEFAULT 0 CHECK (minutes_after_start >= 0),
  late_minutes                int NOT NULL DEFAULT 0 CHECK (late_minutes >= 0),
  needs_review                boolean NOT NULL DEFAULT false,
  shift_start_snapshot        time NOT NULL,
  tolerance_minutes_snapshot  int NOT NULL CHECK (tolerance_minutes_snapshot >= 0),
  source                      text NOT NULL DEFAULT 'self'
                              CHECK (source IN ('self', 'correction')),
  correction_id               uuid REFERENCES attendance_corrections(id) ON DELETE SET NULL,
  created_at                  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT attendance_records_lat_check CHECK (latitude >= -90 AND latitude <= 90),
  CONSTRAINT attendance_records_lng_check CHECK (longitude >= -180 AND longitude <= 180),
  CONSTRAINT attendance_records_one_per_day UNIQUE (user_id, attendance_date)
);

CREATE INDEX idx_attendance_records_date
  ON attendance_records(attendance_date DESC, user_id);
CREATE INDEX idx_attendance_records_photo_retention
  ON attendance_records(attendance_date)
  WHERE photo_path IS NOT NULL;

-- ------------------------------------------------------------
-- 4. RLS
-- ------------------------------------------------------------
ALTER TABLE attendance_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendance_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendance_corrections ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendance_absences ENABLE ROW LEVEL SECURITY;

CREATE POLICY attendance_settings_read ON attendance_settings
  FOR SELECT TO authenticated USING (true);
CREATE POLICY attendance_settings_insert ON attendance_settings
  FOR INSERT TO authenticated
  WITH CHECK (public.has_permission(auth.uid(), 'attendance.manage'));
CREATE POLICY attendance_settings_update ON attendance_settings
  FOR UPDATE TO authenticated
  USING (public.has_permission(auth.uid(), 'attendance.manage'))
  WITH CHECK (public.has_permission(auth.uid(), 'attendance.manage'));

CREATE POLICY attendance_records_read ON attendance_records
  FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR public.has_permission(auth.uid(), 'attendance.manage')
  );
CREATE POLICY attendance_records_insert ON attendance_records
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    OR public.has_permission(auth.uid(), 'attendance.manage')
  );
CREATE POLICY attendance_records_update ON attendance_records
  FOR UPDATE TO authenticated
  USING (public.has_permission(auth.uid(), 'attendance.manage'))
  WITH CHECK (public.has_permission(auth.uid(), 'attendance.manage'));

CREATE POLICY attendance_corrections_read ON attendance_corrections
  FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR public.has_permission(auth.uid(), 'attendance.manage')
  );
CREATE POLICY attendance_corrections_insert ON attendance_corrections
  FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());
CREATE POLICY attendance_corrections_update ON attendance_corrections
  FOR UPDATE TO authenticated
  USING (public.has_permission(auth.uid(), 'attendance.manage'))
  WITH CHECK (public.has_permission(auth.uid(), 'attendance.manage'));

CREATE POLICY attendance_absences_read ON attendance_absences
  FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR public.has_permission(auth.uid(), 'attendance.manage')
  );
CREATE POLICY attendance_absences_insert ON attendance_absences
  FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());
CREATE POLICY attendance_absences_update ON attendance_absences
  FOR UPDATE TO authenticated
  USING (public.has_permission(auth.uid(), 'attendance.manage'))
  WITH CHECK (public.has_permission(auth.uid(), 'attendance.manage'));

-- ------------------------------------------------------------
-- 5. Daftar karyawan untuk admin absensi
-- profiles RLS hanya mengizinkan baca sendiri/superadmin, jadi admin absensi
-- (yang bukan superadmin) perlu RPC ini. Jangan melonggarkan RLS profiles.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.attendance_employee_list()
RETURNS TABLE (
  user_id      uuid,
  display_name text,
  is_active    boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.has_permission(auth.uid(), 'attendance.manage') THEN
    RAISE EXCEPTION 'forbidden: attendance.manage required' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
    SELECT p.user_id, p.display_name, p.is_active
    FROM profiles p
    WHERE p.is_active
      AND EXISTS (
        SELECT 1
        FROM role_permissions rp
        WHERE rp.role_id = p.role_id
          AND rp.permission_key = 'attendance.use'
      )
    ORDER BY p.display_name;
END;
$$;

REVOKE ALL ON FUNCTION public.attendance_employee_list() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.attendance_employee_list() FROM anon;
GRANT EXECUTE ON FUNCTION public.attendance_employee_list() TO authenticated;

-- ------------------------------------------------------------
-- 6. Rekap bulanan (per karyawan)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.report_attendance_monthly(
  p_start date,
  p_end   date
) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_result jsonb;
BEGIN
  IF NOT public.has_permission(auth.uid(), 'attendance.manage') THEN
    RAISE EXCEPTION 'forbidden: attendance.manage required' USING ERRCODE = '42501';
  END IF;

  WITH employees AS (
      SELECT p.user_id, p.display_name
      FROM profiles p
      WHERE p.is_active
        AND EXISTS (
          SELECT 1 FROM role_permissions rp
          WHERE rp.role_id = p.role_id
            AND rp.permission_key = 'attendance.use'
        )
    ),
    late AS (
      SELECT
        ar.user_id,
        count(*) FILTER (WHERE ar.is_late)::int AS late_days,
        coalesce(sum(ar.late_minutes), 0)::int AS late_minutes,
        count(*) FILTER (
          WHERE NOT ar.is_late AND ar.minutes_after_start > 0
        )::int AS warning_days,
        count(*)::int AS present_days
      FROM attendance_records ar
      WHERE ar.attendance_date BETWEEN p_start AND p_end
      GROUP BY ar.user_id
    ),
    late_dates AS (
      SELECT
        ar.user_id,
        jsonb_agg(
          jsonb_build_object(
            'date', ar.attendance_date,
            'check_in_at', ar.check_in_at,
            'minutes_after_start', ar.minutes_after_start,
            'late_minutes', ar.late_minutes
          )
          ORDER BY ar.attendance_date
        ) AS items
      FROM attendance_records ar
      WHERE ar.attendance_date BETWEEN p_start AND p_end
        AND ar.is_late
      GROUP BY ar.user_id
    ),
    absences AS (
      SELECT
        a.user_id,
        jsonb_agg(
          jsonb_build_object(
            'type', a.type,
            'start_date', a.start_date,
            'end_date', a.end_date,
            'status', a.status
          )
          ORDER BY a.start_date
        ) AS items
      FROM attendance_absences a
      WHERE a.status = 'approved'
        AND a.start_date <= p_end
        AND a.end_date >= p_start
      GROUP BY a.user_id
    )
    SELECT jsonb_build_object(
      'employees', coalesce(
        jsonb_agg(
          jsonb_build_object(
            'user_id', e.user_id,
            'display_name', e.display_name,
            'present_days', coalesce(l.present_days, 0),
            'late_days', coalesce(l.late_days, 0),
            'late_minutes', coalesce(l.late_minutes, 0),
            'warning_days', coalesce(l.warning_days, 0),
            'late_dates', coalesce(d.items, '[]'::jsonb),
            'absences', coalesce(a.items, '[]'::jsonb)
          )
          ORDER BY e.display_name
        ),
        '[]'::jsonb
      )
    )
    INTO v_result
    FROM employees e
    LEFT JOIN late l ON l.user_id = e.user_id
    LEFT JOIN late_dates d ON d.user_id = e.user_id
    LEFT JOIN absences a ON a.user_id = e.user_id;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.report_attendance_monthly(date, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.report_attendance_monthly(date, date) FROM anon;
GRANT EXECUTE ON FUNCTION public.report_attendance_monthly(date, date) TO authenticated;

-- ------------------------------------------------------------
-- 7. Storage bucket foto selfie
-- ------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public)
VALUES ('attendance', 'attendance', false)
ON CONFLICT (id) DO NOTHING;

CREATE POLICY attendance_storage_read ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'attendance'
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR public.has_permission(auth.uid(), 'attendance.manage')
    )
  );

CREATE POLICY attendance_storage_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'attendance'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

-- ------------------------------------------------------------
-- 8. Seed role contoh
-- ------------------------------------------------------------
INSERT INTO roles (name, description)
VALUES ('Karyawan Absensi', 'Check-in absensi, ajukan koreksi dan izin/sakit/cuti')
ON CONFLICT (name) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_key)
SELECT id, 'attendance.use'
FROM roles
WHERE name = 'Karyawan Absensi'
ON CONFLICT (role_id, permission_key) DO NOTHING;
