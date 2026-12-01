-- Customer-Account-Level Sales Agent Assignment (2026-12-01)
-- Owner rules:
-- 1. Ownership lives on the customer account ("assigned for life").
-- 2. Meta chat assignments auto-assign ONLY when assigned_agent_id IS NULL (never overwrite).
-- 3. Only Admin/Owner can reassign; historical shipped/completed orders stay unchanged.
-- 4. CRM customer owner wins all pop-up, follow-up, note, and order routing.

-- 1. Columns on public.customers
ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS assigned_agent_id uuid,
  ADD COLUMN IF NOT EXISTS assigned_agent_name text,
  ADD COLUMN IF NOT EXISTS assigned_source text,
  ADD COLUMN IF NOT EXISTS assigned_at timestamptz,
  ADD COLUMN IF NOT EXISTS assigned_by_name text;

CREATE INDEX IF NOT EXISTS idx_customers_assigned_agent_id
  ON public.customers (assigned_agent_id)
  WHERE assigned_agent_id IS NOT NULL;

-- 2. Lookup table for Meta Business Suite -> CRM Sales Agent mapping
CREATE TABLE IF NOT EXISTS public.meta_agent_aliases (
  meta_name_lower text PRIMARY KEY,
  meta_name_display text NOT NULL,
  agent_id uuid NOT NULL,
  agent_name text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.meta_agent_aliases ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated users can read meta_agent_aliases" ON public.meta_agent_aliases;
CREATE POLICY "Authenticated users can read meta_agent_aliases"
  ON public.meta_agent_aliases
  FOR SELECT
  TO authenticated
  USING (true);

REVOKE ALL ON public.meta_agent_aliases FROM anon;
GRANT SELECT ON public.meta_agent_aliases TO authenticated;

INSERT INTO public.meta_agent_aliases (meta_name_lower, meta_name_display, agent_id, agent_name, active)
VALUES
  ('jhey em', 'Jhey EM', '88595c11-f764-497e-a3b6-08e4254781f6', 'Jan Marie Sabado', true),
  ('제이엠', '제이엠', '88595c11-f764-497e-a3b6-08e4254781f6', 'Jan Marie Sabado', true),
  ('jan marie pelayan sabado', 'Jan Marie Pelayan Sabado', '88595c11-f764-497e-a3b6-08e4254781f6', 'Jan Marie Sabado', true),
  ('jan marie sabado', 'Jan Marie Sabado', '88595c11-f764-497e-a3b6-08e4254781f6', 'Jan Marie Sabado', true),
  ('czarina almondia suyat', 'Czarina Almondia Suyat', 'fd0abfef-9489-4641-8cf5-e6ace9d71b6c', 'Czarina Suyat', true),
  ('cza ri na', 'Cza Ri Na', 'fd0abfef-9489-4641-8cf5-e6ace9d71b6c', 'Czarina Suyat', true),
  ('czrn almnd syt', 'Czrn Almnd Syt', 'fd0abfef-9489-4641-8cf5-e6ace9d71b6c', 'Czarina Suyat', true),
  ('czrn syt', 'Czrn Syt', 'fd0abfef-9489-4641-8cf5-e6ace9d71b6c', 'Czarina Suyat', true),
  ('czarina syt', 'Czarina Syt', 'fd0abfef-9489-4641-8cf5-e6ace9d71b6c', 'Czarina Suyat', true),
  ('czarina suyat', 'Czarina Suyat', 'fd0abfef-9489-4641-8cf5-e6ace9d71b6c', 'Czarina Suyat', true),
  ('jessa dalangin - vergara', 'Jessa Dalangin - Vergara', 'f9662356-d2b5-4d67-aeb1-c8d13f105160', 'jessa vergara', true),
  ('jessa vergara', 'jessa vergara', 'f9662356-d2b5-4d67-aeb1-c8d13f105160', 'jessa vergara', true)
ON CONFLICT (meta_name_lower) DO UPDATE
SET meta_name_display = EXCLUDED.meta_name_display,
    agent_id = EXCLUDED.agent_id,
    agent_name = EXCLUDED.agent_name,
    active = EXCLUDED.active;

-- 3. Audit log table for customer ownership changes
CREATE TABLE IF NOT EXISTS public.customer_assignment_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  from_agent_id uuid,
  from_agent_name text,
  to_agent_id uuid,
  to_agent_name text,
  source text NOT NULL,
  reason text,
  changed_by_id uuid,
  changed_by_name text,
  transferred_open_orders integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_customer_assignment_logs_cust_created
  ON public.customer_assignment_logs (customer_id, created_at DESC);

ALTER TABLE public.customer_assignment_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated users can read customer_assignment_logs" ON public.customer_assignment_logs;
CREATE POLICY "Authenticated users can read customer_assignment_logs"
  ON public.customer_assignment_logs
  FOR SELECT
  TO authenticated
  USING (true);

REVOKE ALL ON public.customer_assignment_logs FROM anon;
GRANT SELECT ON public.customer_assignment_logs TO authenticated;

-- 4. Helper to extract Meta assignee name & source from conversation_logs.message_text
CREATE OR REPLACE FUNCTION public.extract_meta_assigned_agent(msg text)
RETURNS TABLE(meta_name text, assign_source text)
LANGUAGE plpgsql
IMMUTABLE
AS $function$
DECLARE
  v_trimmed text;
  v_match text[];
BEGIN
  IF msg IS NULL THEN
    RETURN;
  END IF;
  v_trimmed := btrim(msg);

  v_match := regexp_match(v_trimmed, '^This chat was assigned to (.+?) through an automation\.?$', 'i');
  IF v_match IS NOT NULL AND btrim(v_match[1]) <> '' THEN
    meta_name := btrim(v_match[1]);
    assign_source := 'meta_auto';
    RETURN NEXT;
    RETURN;
  END IF;

  v_match := regexp_match(v_trimmed, '^.+? assigned this conversation to (.+?)\.?$', 'i');
  IF v_match IS NOT NULL AND btrim(v_match[1]) <> '' THEN
    meta_name := btrim(v_match[1]);
    assign_source := 'meta_manual';
    RETURN NEXT;
    RETURN;
  END IF;
END;
$function$;

-- 5. Trigger on conversation_logs: sticky auto-assign ONLY when customer has no owner yet
CREATE OR REPLACE FUNCTION public.trg_fn_auto_assign_customer_from_meta()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_meta_name text;
  v_source text;
  v_agent_id uuid;
  v_agent_name text;
BEGIN
  IF NEW.customer_psid IS NULL OR NEW.message_text IS NULL OR NEW.message_text NOT ILIKE '%assigned%' THEN
    RETURN NEW;
  END IF;

  SELECT e.meta_name, e.assign_source
  INTO v_meta_name, v_source
  FROM public.extract_meta_assigned_agent(NEW.message_text) e
  LIMIT 1;

  IF v_meta_name IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT m.agent_id, m.agent_name
  INTO v_agent_id, v_agent_name
  FROM public.meta_agent_aliases m
  WHERE m.meta_name_lower = lower(btrim(v_meta_name))
    AND m.active = true
  LIMIT 1;

  IF v_agent_id IS NULL THEN
    RETURN NEW;
  END IF;

  UPDATE public.customers
  SET assigned_agent_id = v_agent_id,
      assigned_agent_name = v_agent_name,
      assigned_source = v_source,
      assigned_at = COALESCE(NEW.created_at, now())
  WHERE psid = NEW.customer_psid
    AND assigned_agent_id IS NULL;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_auto_assign_customer_from_meta ON public.conversation_logs;
CREATE TRIGGER trg_auto_assign_customer_from_meta
  AFTER INSERT ON public.conversation_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_auto_assign_customer_from_meta();

-- 6. Trigger on customers insert: if a chat customer row is inserted after a Meta assignment log
CREATE OR REPLACE FUNCTION public.trg_fn_auto_assign_new_chat_customer()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_meta_name text;
  v_source text;
  v_agent_id uuid;
  v_agent_name text;
  v_created_at timestamptz;
BEGIN
  IF NEW.psid IS NULL OR NEW.assigned_agent_id IS NOT NULL THEN
    RETURN NEW;
  END IF;

  SELECT e.meta_name, e.assign_source, cl.created_at
  INTO v_meta_name, v_source, v_created_at
  FROM public.conversation_logs cl
  CROSS JOIN LATERAL public.extract_meta_assigned_agent(cl.message_text) e
  WHERE cl.customer_psid = NEW.psid
    AND cl.message_text ILIKE '%assigned%'
  ORDER BY cl.created_at DESC
  LIMIT 1;

  IF v_meta_name IS NOT NULL THEN
    SELECT m.agent_id, m.agent_name
    INTO v_agent_id, v_agent_name
    FROM public.meta_agent_aliases m
    WHERE m.meta_name_lower = lower(btrim(v_meta_name))
      AND m.active = true
    LIMIT 1;

    IF v_agent_id IS NOT NULL THEN
      NEW.assigned_agent_id := v_agent_id;
      NEW.assigned_agent_name := v_agent_name;
      NEW.assigned_source := v_source;
      NEW.assigned_at := COALESCE(v_created_at, now());
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_auto_assign_new_chat_customer ON public.customers;
CREATE TRIGGER trg_auto_assign_new_chat_customer
  BEFORE INSERT ON public.customers
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_auto_assign_new_chat_customer();

-- 7. Update link_chat_psid_to_customer so merging a chat stub preserves target's owner or inherits chat's owner
CREATE OR REPLACE FUNCTION public.link_chat_psid_to_customer(p_psid text, p_customer_id uuid, p_merge_accounts boolean DEFAULT false, p_method text DEFAULT 'manual'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_target public.customers%ROWTYPE;
  v_target_before jsonb;
  v_chat public.customers%ROWTYPE;
  v_has_chat boolean := false;
  v_orders uuid[];
  v_entries uuid[];
  v_carry uuid[];
  v_emails uuid[];
  v_bus uuid[];
  v_bus_req uuid[];
  v_log_ids uuid[];
  v_chat_credit numeric := 0;
  v_chat_legacy numeric := 0;
  v_calc_spend numeric := 0;
  v_mobile text;
  v_take_address boolean := false;
  v_merged boolean := false;
BEGIN
  IF p_psid IS NULL OR TRIM(p_psid) = '' OR p_customer_id IS NULL THEN
    RAISE EXCEPTION 'Both p_psid and p_customer_id are required';
  END IF;

  -- Server callers (the Messenger webhook, no logged-in user) must say how they matched.
  -- Blocks the old webhook version that auto-linked on a name alone.
  IF auth.uid() IS NULL AND COALESCE(p_method, 'manual') = 'manual' THEN
    RAISE EXCEPTION 'AUTO_LINK_NEEDS_METHOD: automatic links must pass p_method';
  END IF;

  SELECT * INTO v_target FROM public.customers WHERE id = p_customer_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Customer account % not found', p_customer_id;
  END IF;

  v_target_before := to_jsonb(v_target);

  IF v_target.psid = p_psid THEN
    RETURN to_jsonb(v_target);  -- already linked
  END IF;

  IF v_target.psid IS NOT NULL AND TRIM(v_target.psid) <> '' THEN
    RAISE EXCEPTION 'TARGET_HAS_OTHER_CHAT: % is already connected to another Messenger chat. Disconnect it first.',
      COALESCE(v_target.full_name, 'This account')
      USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_chat FROM public.customers WHERE psid = p_psid FOR UPDATE;
  v_has_chat := FOUND;

  IF v_has_chat THEN
    SELECT COALESCE(ARRAY_AGG(id), '{}') INTO v_orders FROM public.orders WHERE customer_id = v_chat.id;
    SELECT COALESCE(ARRAY_AGG(id), '{}') INTO v_entries FROM public.store_credit_entries WHERE customer_id = v_chat.id;
    SELECT COALESCE(ARRAY_AGG(id), '{}') INTO v_carry FROM public.customer_carryovers WHERE customer_id = v_chat.id;
    SELECT COALESCE(ARRAY_AGG(id), '{}') INTO v_emails FROM public.customer_email_logs WHERE customer_id = v_chat.id;
    SELECT COALESCE(ARRAY_AGG(id), '{}') INTO v_bus FROM public.bus_shipments WHERE customer_id = v_chat.id;
    SELECT COALESCE(ARRAY_AGG(order_id), '{}') INTO v_bus_req FROM public.bus_ship_requests WHERE customer_id = v_chat.id;
    v_chat_credit := COALESCE(v_chat.store_credit, 0);
    v_chat_legacy := COALESCE(v_chat.legacy_spend, 0);

    v_merged := CARDINALITY(v_orders) > 0 OR CARDINALITY(v_carry) > 0 OR CARDINALITY(v_bus) > 0
      OR CARDINALITY(v_bus_req) > 0 OR ABS(v_chat_credit) > 0.009;

    IF v_merged AND NOT p_merge_accounts THEN
      RAISE EXCEPTION 'ACCOUNT_MERGE_REQUIRED: This Messenger contact already has its own account'
        USING ERRCODE = 'P0001',
              DETAIL = jsonb_build_object(
                'name', v_chat.full_name,
                'orders', CARDINALITY(v_orders),
                'store_credit', v_chat_credit,
                'carryovers', CARDINALITY(v_carry),
                'bus_shipments', CARDINALITY(v_bus) + CARDINALITY(v_bus_req)
              )::text;
    END IF;

    -- Move everything the Messenger record owns onto the account
    UPDATE public.orders SET customer_id = p_customer_id WHERE id = ANY(v_orders);
    UPDATE public.store_credit_entries SET customer_id = p_customer_id WHERE id = ANY(v_entries);
    UPDATE public.customer_carryovers SET customer_id = p_customer_id WHERE id = ANY(v_carry);
    UPDATE public.customer_email_logs SET customer_id = p_customer_id WHERE id = ANY(v_emails);
    UPDATE public.bus_shipments SET customer_id = p_customer_id WHERE id = ANY(v_bus);
    UPDATE public.bus_ship_requests SET customer_id = p_customer_id WHERE order_id = ANY(v_bus_req);

    -- conversation_logs.customer_psid references customers.psid: detach, move the PSID, reattach
    SELECT COALESCE(ARRAY_AGG(id), '{}') INTO v_log_ids FROM public.conversation_logs WHERE customer_psid = p_psid;
    UPDATE public.conversation_logs SET customer_psid = NULL WHERE id = ANY(v_log_ids);
    UPDATE public.customers SET psid = NULL, mobile_number = NULL, store_credit = 0 WHERE id = v_chat.id;
  END IF;

  -- Mobile: keep the account's; take the chat's only if the account has none and nobody else uses it
  v_mobile := NULLIF(TRIM(v_target.mobile_number), '');
  IF v_mobile IS NULL AND v_has_chat AND NULLIF(TRIM(v_chat.mobile_number), '') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.customers WHERE mobile_number = v_chat.mobile_number AND id <> p_customer_id) THEN
    v_mobile := v_chat.mobile_number;
  END IF;

  v_take_address := v_has_chat
    AND NULLIF(TRIM(v_target.address_line), '') IS NULL AND NULLIF(TRIM(v_target.city), '') IS NULL
    AND (NULLIF(TRIM(v_chat.address_line), '') IS NOT NULL OR NULLIF(TRIM(v_chat.city), '') IS NOT NULL);

  SELECT COALESCE(SUM(total_amount), 0) INTO v_calc_spend
  FROM public.orders
  WHERE customer_id = p_customer_id AND COALESCE(status, '') NOT IN ('Cancelled', 'Returned');

  UPDATE public.customers SET
    psid = p_psid,
    full_name = COALESCE(NULLIF(TRIM(v_target.full_name), ''), NULLIF(TRIM(v_chat.full_name), '')),
    mobile_number = v_mobile,
    email = COALESCE(NULLIF(TRIM(v_target.email), ''), NULLIF(TRIM(v_chat.email), '')),
    facebook_profile_link = COALESCE(NULLIF(TRIM(v_target.facebook_profile_link), ''), NULLIF(TRIM(v_chat.facebook_profile_link), '')),
    birthday_month = COALESCE(v_target.birthday_month, v_chat.birthday_month),
    birthday_day = CASE WHEN v_target.birthday_month IS NOT NULL THEN v_target.birthday_day ELSE v_chat.birthday_day END,
    stove_type = COALESCE(v_target.stove_type, v_chat.stove_type),
    family_size = COALESCE(v_target.family_size, v_chat.family_size),
    specialty_cuisine = COALESCE(v_target.specialty_cuisine, v_chat.specialty_cuisine),
    preferred_payment = COALESCE(v_target.preferred_payment, v_chat.preferred_payment),
    preferred_honorific = COALESCE(v_target.preferred_honorific, v_chat.preferred_honorific),
    location_city = COALESCE(v_target.location_city, v_chat.location_city),
    location_barangay = COALESCE(v_target.location_barangay, v_chat.location_barangay),
    pain_points = COALESCE(v_target.pain_points, v_chat.pain_points),
    ai_summary_notes = CASE
      WHEN v_target.ai_summary_notes IS NOT NULL AND v_chat.ai_summary_notes IS NOT NULL
           AND v_target.ai_summary_notes <> v_chat.ai_summary_notes
      THEN v_target.ai_summary_notes || E'\n' || v_chat.ai_summary_notes
      ELSE COALESCE(v_target.ai_summary_notes, v_chat.ai_summary_notes)
    END,
    address_line = CASE WHEN v_take_address THEN v_chat.address_line ELSE v_target.address_line END,
    region = CASE WHEN v_take_address THEN v_chat.region ELSE v_target.region END,
    province = CASE WHEN v_take_address THEN v_chat.province ELSE v_target.province END,
    city = CASE WHEN v_take_address THEN v_chat.city ELSE v_target.city END,
    barangay = CASE WHEN v_take_address THEN v_chat.barangay ELSE v_target.barangay END,
    postal_code = CASE WHEN v_take_address THEN v_chat.postal_code ELSE v_target.postal_code END,
    street_address = CASE WHEN v_take_address THEN v_chat.street_address ELSE v_target.street_address END,
    legacy_spend = CASE WHEN v_target.legacy_spend IS NULL AND v_chat_legacy = 0 THEN NULL
                        ELSE COALESCE(v_target.legacy_spend, 0) + v_chat_legacy END,
    total_lifetime_spend = GREATEST(COALESCE(v_target.total_lifetime_spend, 0), v_calc_spend),
    store_credit = COALESCE(v_target.store_credit, 0) + v_chat_credit,
    assigned_agent_id = COALESCE(v_target.assigned_agent_id, v_chat.assigned_agent_id),
    assigned_agent_name = CASE WHEN v_target.assigned_agent_id IS NOT NULL THEN v_target.assigned_agent_name ELSE v_chat.assigned_agent_name END,
    assigned_source = CASE WHEN v_target.assigned_agent_id IS NOT NULL THEN v_target.assigned_source ELSE v_chat.assigned_source END,
    assigned_at = CASE WHEN v_target.assigned_agent_id IS NOT NULL THEN v_target.assigned_at ELSE v_chat.assigned_at END,
    assigned_by_name = CASE WHEN v_target.assigned_agent_id IS NOT NULL THEN v_target.assigned_by_name ELSE v_chat.assigned_by_name END
  WHERE id = p_customer_id
  RETURNING * INTO v_target;

  IF v_has_chat THEN
    UPDATE public.conversation_logs
    SET customer_psid = p_psid,
        customer_name = COALESCE(v_target.full_name, customer_name)
    WHERE id = ANY(v_log_ids);

    IF ABS(v_chat_credit) > 0.009 THEN
      INSERT INTO public.store_credit_entries (customer_id, amount, balance_after, reason, created_by_name)
      VALUES (p_customer_id, 0, v_target.store_credit, 'account_merge',
              'Merged ' || COALESCE(v_chat.full_name, 'Messenger contact') || ' (₱' || v_chat_credit || ' credit)');
    END IF;

    -- The emptied Messenger record is no longer needed
    BEGIN
      DELETE FROM public.customers WHERE id = v_chat.id;
    EXCEPTION WHEN foreign_key_violation THEN
      UPDATE public.customers SET full_name = NULL, address_line = NULL WHERE id = v_chat.id;
    END;
  END IF;

  INSERT INTO public.customer_merges (
    psid, target_customer_id, source_customer_id, method, merged_accounts,
    target_before, source_before, moved, linked_by
  ) VALUES (
    p_psid, p_customer_id, CASE WHEN v_has_chat THEN v_chat.id END, COALESCE(p_method, 'manual'), v_merged,
    v_target_before,
    CASE WHEN v_has_chat THEN to_jsonb(v_chat) END,
    jsonb_build_object(
      'orders', to_jsonb(COALESCE(v_orders, '{}')),
      'store_credit_entries', to_jsonb(COALESCE(v_entries, '{}')),
      'customer_carryovers', to_jsonb(COALESCE(v_carry, '{}')),
      'customer_email_logs', to_jsonb(COALESCE(v_emails, '{}')),
      'bus_shipments', to_jsonb(COALESCE(v_bus, '{}')),
      'bus_ship_requests', to_jsonb(COALESCE(v_bus_req, '{}')),
      'store_credit', v_chat_credit,
      'legacy_spend', v_chat_legacy
    ),
    auth.uid()
  );

  RETURN to_jsonb(v_target);
END;
$function$;

-- 8. One-Time Backfill
-- Pass 1: Customers with non-cancelled orders (latest active Sales agent on their orders)
WITH latest_order_agent AS (
  SELECT DISTINCT ON (o.customer_id)
    o.customer_id,
    o.sales_person_id::uuid AS agent_uuid,
    CASE o.sales_person_id
      WHEN '88595c11-f764-497e-a3b6-08e4254781f6' THEN 'Jan Marie Sabado'
      WHEN 'fd0abfef-9489-4641-8cf5-e6ace9d71b6c' THEN 'Czarina Suyat'
      WHEN 'f9662356-d2b5-4d67-aeb1-c8d13f105160' THEN 'jessa vergara'
      ELSE o.sales_person_name
    END AS canonical_name,
    o.created_at
  FROM public.orders o
  WHERE o.customer_id IS NOT NULL
    AND o.status IS DISTINCT FROM 'Cancelled'
    AND o.sales_person_id IN (
      '88595c11-f764-497e-a3b6-08e4254781f6',
      'fd0abfef-9489-4641-8cf5-e6ace9d71b6c',
      'f9662356-d2b5-4d67-aeb1-c8d13f105160'
    )
  ORDER BY o.customer_id, o.created_at DESC
)
UPDATE public.customers c
SET assigned_agent_id = loa.agent_uuid,
    assigned_agent_name = loa.canonical_name,
    assigned_source = 'order_history',
    assigned_at = loa.created_at
FROM latest_order_agent loa
WHERE c.id = loa.customer_id
  AND c.assigned_agent_id IS NULL;

-- Pass 2: Remaining unassigned customers with a Meta assignment log
WITH latest_meta AS (
  SELECT DISTINCT ON (cl.customer_psid)
    cl.customer_psid,
    m.agent_id,
    m.agent_name,
    e.assign_source,
    cl.created_at
  FROM public.conversation_logs cl
  CROSS JOIN LATERAL public.extract_meta_assigned_agent(cl.message_text) e
  JOIN public.meta_agent_aliases m
    ON m.meta_name_lower = lower(btrim(e.meta_name))
   AND m.active = true
  WHERE cl.customer_psid IS NOT NULL
    AND cl.message_text ILIKE '%assigned%'
  ORDER BY cl.customer_psid, cl.created_at DESC
)
UPDATE public.customers c
SET assigned_agent_id = lm.agent_id,
    assigned_agent_name = lm.agent_name,
    assigned_source = lm.assign_source,
    assigned_at = lm.created_at
FROM latest_meta lm
WHERE c.psid = lm.customer_psid
  AND c.assigned_agent_id IS NULL;
