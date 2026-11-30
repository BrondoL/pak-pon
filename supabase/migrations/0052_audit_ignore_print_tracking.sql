-- 0052_audit_ignore_print_tracking.sql
-- Jejak cetak (`printed_dapur_at` / `printed_minuman_at`) bukan perubahan isi
-- pesanan. Kalau ikut diaudit, kartu "Ubah item" muncul tanpa detail yang bisa
-- dibaca owner. Trigger tetap mencatat qty, nama, harga, catatan, dan chip.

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
      WHERE k NOT IN ('updated_at', 'printed_dapur_at', 'printed_minuman_at')
        AND (v_before -> k) IS DISTINCT FROM (v_after -> k);

    -- set_updated_at() selalu mengubah updated_at. Kalau itu (atau penanda
    -- cetak) satu-satunya perubahan, jangan kotori audit.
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
