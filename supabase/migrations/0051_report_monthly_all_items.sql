-- 0051_report_monthly_all_items.sql
-- Laporan bulanan: tambah semua menu (termasuk menu aktif qty 0 dan menu
-- nonaktif yang masih terjual) + breakdown kategori.
--
-- ⚠️ report_monthly adalah wrapper SECURITY DEFINER yang memanggil fungsi ini
-- (migrasi 0043). CREATE OR REPLACE mempertahankan ACL lama, jadi setelah
-- replace kita tetap REVOKE dari PUBLIC/anon/authenticated. Wrapper tetap
-- satu-satunya pintu yang di-grant ke authenticated.

CREATE OR REPLACE FUNCTION public.report_monthly_data(
  p_start         timestamptz,
  p_end           timestamptz,
  p_cutoff_hours  int
) RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH scope AS (
    SELECT
      t.id,
      ((t.created_at AT TIME ZONE 'Asia/Jakarta') - make_interval(hours => p_cutoff_hours))::date
        AS business_date
    FROM transactions t
    WHERE t.status = 'confirmed'
      AND t.deleted_at IS NULL
      AND t.created_at >= p_start
      AND t.created_at <  p_end
  ),
  tx_totals AS (
    SELECT s.id, s.business_date,
      coalesce(sum(ti.qty * ti.unit_price_snapshot), 0)::bigint AS tx_total
    FROM scope s
    LEFT JOIN transaction_items ti ON ti.transaction_id = s.id
    GROUP BY s.id, s.business_date
  ),
  by_day AS (
    SELECT business_date,
      count(*)::int         AS n,
      sum(tx_total)::bigint AS total
    FROM tx_totals
    GROUP BY business_date
  ),
  overall AS (
    SELECT
      count(*)::int                       AS n,
      coalesce(sum(tx_total), 0)::bigint  AS total
    FROM tx_totals
  ),
  top_items AS (
    SELECT ti.menu_name_snapshot AS menu_name,
      sum(ti.qty)::int                              AS qty,
      sum(ti.qty * ti.unit_price_snapshot)::bigint  AS revenue
    FROM scope s
    JOIN transaction_items ti ON ti.transaction_id = s.id
    GROUP BY ti.menu_name_snapshot
    ORDER BY sum(ti.qty) DESC, ti.menu_name_snapshot ASC
    LIMIT 5
  ),
  sold AS (
    SELECT
      ti.menu_id,
      CASE WHEN ti.menu_id IS NULL THEN ti.menu_name_snapshot END AS fallback_name,
      sum(ti.qty)::int                              AS qty,
      sum(ti.qty * ti.unit_price_snapshot)::bigint  AS revenue
    FROM scope s
    JOIN transaction_items ti ON ti.transaction_id = s.id
    GROUP BY
      ti.menu_id,
      CASE WHEN ti.menu_id IS NULL THEN ti.menu_name_snapshot END
  ),
  sold_rows AS (
    SELECT
      s.menu_id,
      s.qty,
      s.revenue,
      coalesce(m.name, s.fallback_name, 'Menu terhapus') AS menu_name,
      m.category,
      m.is_active
    FROM sold s
    LEFT JOIN menus m ON m.id = s.menu_id
  ),
  all_items AS (
    SELECT
      m.id AS menu_id,
      m.name AS menu_name,
      m.category,
      coalesce(s.qty, 0)::int AS qty,
      coalesce(s.revenue, 0)::bigint AS revenue,
      CASE
        WHEN coalesce(s.qty, 0) = 0 THEN 0
        ELSE (coalesce(s.revenue, 0) / s.qty)::bigint
      END AS unit_price_avg,
      true AS is_active
    FROM menus m
    LEFT JOIN sold s ON s.menu_id = m.id
    WHERE m.is_active

    UNION ALL

    SELECT
      r.menu_id,
      r.menu_name,
      r.category,
      r.qty,
      r.revenue,
      CASE WHEN r.qty = 0 THEN 0 ELSE (r.revenue / r.qty)::bigint END,
      coalesce(r.is_active, false)
    FROM sold_rows r
    WHERE r.menu_id IS NULL OR r.is_active IS DISTINCT FROM true
  ),
  by_category AS (
    SELECT
      coalesce(r.category, 'Tanpa kategori') AS category,
      sum(r.qty)::int AS qty,
      sum(r.revenue)::bigint AS revenue
    FROM sold_rows r
    GROUP BY coalesce(r.category, 'Tanpa kategori')
  )
  SELECT jsonb_build_object(
    'total', (SELECT total FROM overall),
    'count', (SELECT n FROM overall),
    'by_day', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'date',  to_char(business_date, 'YYYY-MM-DD'),
        'total', total,
        'count', n
      ) ORDER BY business_date) FROM by_day
    ), '[]'::jsonb),
    'top_items', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'menu_name', menu_name,
        'qty',       qty,
        'revenue',   revenue
      ) ORDER BY qty DESC, menu_name ASC) FROM top_items
    ), '[]'::jsonb),
    'all_items', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'menu_id',        menu_id,
        'menu_name',      menu_name,
        'category',       category,
        'qty',            qty,
        'revenue',        revenue,
        'unit_price_avg', unit_price_avg,
        'is_active',      is_active
      ) ORDER BY qty DESC, revenue DESC, menu_name ASC) FROM all_items
    ), '[]'::jsonb),
    'by_category', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'category', category,
        'qty',      qty,
        'revenue',  revenue
      ) ORDER BY revenue DESC, category ASC) FROM by_category
    ), '[]'::jsonb)
  );
$$;

REVOKE ALL ON FUNCTION public.report_monthly_data(timestamptz, timestamptz, int) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.report_monthly_data(timestamptz, timestamptz, int) FROM anon;
REVOKE ALL ON FUNCTION public.report_monthly_data(timestamptz, timestamptz, int) FROM authenticated;
