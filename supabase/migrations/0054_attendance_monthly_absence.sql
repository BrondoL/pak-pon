-- 0054_attendance_monthly_absence.sql
-- Rekap bulanan tidak lagi hanya soal telat: hitung juga hari tidak masuk.
-- Aturan:
-- - Hari kerja diambil dari attendance_settings.work_days.
-- - Hanya tanggal sampai hari ini (WIB) yang dihitung; hari ke depan bukan alpha.
-- - Record kehadiran ATAU koreksi yang sudah disetujui = hadir.
-- - Izin/sakit/cuti yang sudah disetujui = hadir (excused), bukan alpha.
-- - Alpha = hari kerja tanpa record, koreksi disetujui, atau izin disetujui.
-- Rentang memakai [p_start, p_end) seperti wibMonthRange().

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
  v_result    jsonb;
  v_today     date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
  v_work_days smallint[];
BEGIN
  IF NOT public.has_permission(auth.uid(), 'attendance.manage') THEN
    RAISE EXCEPTION 'forbidden: attendance.manage required' USING ERRCODE = '42501';
  END IF;

  SELECT s.work_days INTO v_work_days
  FROM attendance_settings s
  WHERE s.id = 1;

  IF v_work_days IS NULL THEN
    v_work_days := '{1,2,3,4,5,6}'::smallint[];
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
    month_days AS (
      SELECT g::date AS day
      FROM generate_series(p_start, p_end - 1, interval '1 day') g
      WHERE g::date <= v_today
        AND EXTRACT(DOW FROM g)::int = ANY (v_work_days)
    ),
    month_records AS (
      SELECT ar.user_id, ar.attendance_date, ar.check_in_at,
             ar.is_late, ar.minutes_after_start, ar.late_minutes
      FROM attendance_records ar
      WHERE ar.attendance_date >= p_start
        AND ar.attendance_date < p_end
    ),
    approved_corrections AS (
      SELECT DISTINCT ac.user_id, ac.attendance_date
      FROM attendance_corrections ac
      WHERE ac.status = 'approved'
        AND ac.attendance_date >= p_start
        AND ac.attendance_date < p_end
    ),
    attended AS (
      SELECT user_id, attendance_date FROM month_records
      UNION
      SELECT user_id, attendance_date FROM approved_corrections
    ),
    approved_absences AS (
      SELECT a.user_id, d.day
      FROM attendance_absences a
      JOIN month_days d ON d.day BETWEEN a.start_date AND a.end_date
      WHERE a.status = 'approved'
    ),
    present AS (
      SELECT user_id, count(*)::int AS days
      FROM attended
      GROUP BY user_id
    ),
    excused AS (
      SELECT a.user_id, count(*)::int AS days
      FROM approved_absences a
      WHERE NOT EXISTS (
        SELECT 1 FROM attended t
        WHERE t.user_id = a.user_id
          AND t.attendance_date = a.day
      )
      GROUP BY a.user_id
    ),
    absent AS (
      SELECT e.user_id,
             count(*)::int AS days,
             jsonb_agg(to_char(d.day, 'YYYY-MM-DD') ORDER BY d.day) AS dates
      FROM employees e
      JOIN month_days d ON true
      WHERE NOT EXISTS (
              SELECT 1 FROM attended t
              WHERE t.user_id = e.user_id
                AND t.attendance_date = d.day
            )
        AND NOT EXISTS (
              SELECT 1 FROM approved_absences a
              WHERE a.user_id = e.user_id
                AND a.day = d.day
            )
      GROUP BY e.user_id
    ),
    late AS (
      SELECT user_id,
             count(*) FILTER (WHERE is_late)::int AS late_days,
             coalesce(sum(late_minutes), 0)::int AS late_minutes,
             count(*) FILTER (
               WHERE NOT is_late AND minutes_after_start > 0
             )::int AS warning_days
      FROM month_records
      GROUP BY user_id
    ),
    late_dates AS (
      SELECT user_id,
             jsonb_agg(
               jsonb_build_object(
                 'date', attendance_date,
                 'check_in_at', check_in_at,
                 'minutes_after_start', minutes_after_start,
                 'late_minutes', late_minutes
               )
               ORDER BY attendance_date
             ) AS items
      FROM month_records
      WHERE is_late
      GROUP BY user_id
    ),
    absence_items AS (
      SELECT a.user_id,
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
        AND a.start_date < p_end
        AND a.end_date >= p_start
      GROUP BY a.user_id
    )
    SELECT jsonb_build_object(
      'employees', coalesce(
        jsonb_agg(
          jsonb_build_object(
            'user_id', e.user_id,
            'display_name', e.display_name,
            'present_days', coalesce(p.days, 0),
            'late_days', coalesce(l.late_days, 0),
            'late_minutes', coalesce(l.late_minutes, 0),
            'warning_days', coalesce(l.warning_days, 0),
            'excused_days', coalesce(x.days, 0),
            'absent_days', coalesce(ab.days, 0),
            'absent_dates', coalesce(ab.dates, '[]'::jsonb),
            'late_dates', coalesce(ld.items, '[]'::jsonb),
            'absences', coalesce(ai.items, '[]'::jsonb)
          )
          ORDER BY e.display_name
        ),
        '[]'::jsonb
      )
    )
    INTO v_result
    FROM employees e
    LEFT JOIN present p ON p.user_id = e.user_id
    LEFT JOIN late l ON l.user_id = e.user_id
    LEFT JOIN excused x ON x.user_id = e.user_id
    LEFT JOIN absent ab ON ab.user_id = e.user_id
    LEFT JOIN late_dates ld ON ld.user_id = e.user_id
    LEFT JOIN absence_items ai ON ai.user_id = e.user_id;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.report_attendance_monthly(date, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.report_attendance_monthly(date, date) FROM anon;
GRANT EXECUTE ON FUNCTION public.report_attendance_monthly(date, date) TO authenticated;
