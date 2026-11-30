-- 0050_audit_log.sql
-- Audit log transaksi + item. Ditulis oleh trigger DB supaya perubahan lewat
-- PostgREST (bukan cuma route aplikasi) tetap tercatat.
--
-- Cakupan v1 sengaja hanya transactions & transaction_items. Menu, user/role,
-- printer, dan absensi belum masuk audit.

CREATE TABLE audit_log (
  id             bigserial PRIMARY KEY,
  occurred_at    timestamptz NOT NULL DEFAULT now(),
  actor_user_id  uuid,
  actor_name     text NOT NULL DEFAULT 'Sistem',
  action         text NOT NULL CHECK (action IN ('insert', 'update', 'delete')),
  table_name     text NOT NULL CHECK (table_name IN ('transactions', 'transaction_items')),
  row_pk         uuid NOT NULL,
  transaction_id uuid,
  before         jsonb,
  after          jsonb,
  changed_fields text[],
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_audit_log_occurred_at ON audit_log(occurred_at DESC);
CREATE INDEX idx_audit_log_transaction ON audit_log(transaction_id, occurred_at DESC);
CREATE INDEX idx_audit_log_actor ON audit_log(actor_user_id, occurred_at DESC);
CREATE INDEX idx_audit_log_retention ON audit_log(occurred_at);

ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;

CREATE POLICY audit_log_read ON audit_log
  FOR SELECT TO authenticated
  USING (public.has_permission(auth.uid(), 'audit.view'));

-- Sengaja tidak ada policy INSERT/UPDATE/DELETE. Trigger SECURITY DEFINER yang
-- menulis; user tidak bisa memalsukan atau menghapus audit dari client.

CREATE OR REPLACE FUNCTION public.audit_row_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_before       jsonb;
  v_after        jsonb;
  v_changed      text[];
  v_actor        uuid := auth.uid();
  v_actor_name   text;
  v_row_pk       uuid;
  v_transaction  uuid;
  v_action       text := lower(TG_OP);
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_before := NULL;
    v_after := to_jsonb(NEW);
    v_changed := NULL;
  ELSIF TG_OP = 'UPDATE' THEN
    v_before := to_jsonb(OLD);
    v_after := to_jsonb(NEW);
    SELECT array_agg(k ORDER BY k)
      INTO v_changed
      FROM jsonb_object_keys(v_after) AS k
      WHERE k <> 'updated_at'
        AND (v_before -> k) IS DISTINCT FROM (v_after -> k);

    -- Trigger set_updated_at() selalu mengubah updated_at. Kalau itu satu-satunya
    -- perubahan, jangan kotori audit.
    IF v_changed IS NULL OR cardinality(v_changed) = 0 THEN
      RETURN NULL;
    END IF;
  ELSIF TG_OP = 'DELETE' THEN
    v_before := to_jsonb(OLD);
    v_after := NULL;
    v_changed := NULL;
  ELSE
    RETURN NULL;
  END IF;

  v_row_pk := COALESCE(
    (v_after ->> 'id')::uuid,
    (v_before ->> 'id')::uuid
  );

  IF TG_TABLE_NAME = 'transaction_items' THEN
    v_transaction := COALESCE(
      (v_after ->> 'transaction_id')::uuid,
      (v_before ->> 'transaction_id')::uuid
    );
  ELSE
    v_transaction := v_row_pk;
  END IF;

  SELECT display_name
    INTO v_actor_name
    FROM profiles
    WHERE user_id = v_actor;

  IF v_actor_name IS NULL THEN
    v_actor_name := 'Sistem';
  END IF;

  INSERT INTO audit_log (
    actor_user_id,
    actor_name,
    action,
    table_name,
    row_pk,
    transaction_id,
    before,
    after,
    changed_fields
  ) VALUES (
    v_actor,
    v_actor_name,
    v_action,
    TG_TABLE_NAME,
    v_row_pk,
    v_transaction,
    v_before,
    v_after,
    v_changed
  );

  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.audit_row_change() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.audit_row_change() FROM anon;
-- Trigger functions tidak bisa dipanggil langsung, tapi grant ini menghindari
-- masalah privilege saat trigger dijalankan oleh sesi authenticated/service_role.
GRANT EXECUTE ON FUNCTION public.audit_row_change() TO authenticated;
GRANT EXECUTE ON FUNCTION public.audit_row_change() TO service_role;

CREATE TRIGGER trg_audit_transactions
  AFTER INSERT OR UPDATE OR DELETE ON transactions
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change();

CREATE TRIGGER trg_audit_transaction_items
  AFTER INSERT OR UPDATE OR DELETE ON transaction_items
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change();
