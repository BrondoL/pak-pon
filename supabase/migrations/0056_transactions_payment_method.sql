-- 0056_transactions_payment_method.sql
-- Metode bayar per transaksi: cash atau qris.
-- Data lama otomatis 'cash' lewat DEFAULT; transaksi belum bayar tetap tidak
-- muncul di filter metode sampai paid_at terisi.

ALTER TABLE transactions
  ADD COLUMN payment_method text NOT NULL DEFAULT 'cash';

ALTER TABLE transactions
  ADD CONSTRAINT transactions_payment_method_check
  CHECK (payment_method IN ('cash', 'qris'));

CREATE INDEX idx_transactions_payment_method
  ON transactions(payment_method)
  WHERE deleted_at IS NULL AND paid_at IS NOT NULL;

-- Ringkasan history ikut filter metode bayar. Signature lama (5 argumen)
-- sengaja dibiarkan supaya deployment web yang belum memuat kode baru tetap
-- jalan; kode baru memanggil signature 6 argumen. Setelah web baru live,
-- fungsi 5 argumen bisa dihapus lewat migration pembersih terpisah.
CREATE OR REPLACE FUNCTION public.report_transactions_summary(
  p_start          timestamptz,
  p_end            timestamptz,
  p_q              text,
  p_status         text,
  p_takeaway       boolean,
  p_payment_method text DEFAULT NULL
) RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH scope AS (
    SELECT t.id, t.status
    FROM transactions t
    WHERE t.deleted_at IS NULL
      AND t.created_at >= p_start
      AND t.created_at <  p_end
      AND (p_q IS NULL OR p_q = '' OR t.customer_name ILIKE '%' || p_q || '%')
      AND (p_status IS NULL OR t.status = p_status)
      AND (p_takeaway IS NULL OR t.is_takeaway = p_takeaway)
      AND (
        p_payment_method IS NULL
        OR (t.payment_method = p_payment_method AND t.paid_at IS NOT NULL)
      )
  ),
  counts AS (
    SELECT
      count(*)::int                                          AS total_count,
      count(*) FILTER (WHERE status = 'confirmed')::int      AS confirmed_count,
      count(*) FILTER (WHERE status = 'pending_review')::int AS pending_count
    FROM scope
  ),
  revenue AS (
    SELECT coalesce(sum(ti.qty * ti.unit_price_snapshot), 0)::bigint AS confirmed_total
    FROM scope s
    JOIN transaction_items ti ON ti.transaction_id = s.id
    WHERE s.status = 'confirmed'
  )
  SELECT jsonb_build_object(
    'total_count',     (SELECT total_count     FROM counts),
    'confirmed_total', (SELECT confirmed_total FROM revenue),
    'confirmed_count', (SELECT confirmed_count FROM counts),
    'pending_count',   (SELECT pending_count   FROM counts)
  );
$$;

REVOKE ALL ON FUNCTION public.report_transactions_summary(
  timestamptz, timestamptz, text, text, boolean, text
) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.report_transactions_summary(
  timestamptz, timestamptz, text, text, boolean, text
) FROM anon;
GRANT EXECUTE ON FUNCTION public.report_transactions_summary(
  timestamptz, timestamptz, text, text, boolean, text
) TO authenticated;
