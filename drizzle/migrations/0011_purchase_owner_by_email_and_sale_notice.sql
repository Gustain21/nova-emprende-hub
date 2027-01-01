-- 1) El acceso de una compra pertenece SIEMPRE al titular verificado del email del formulario.
--    p_user_id se conserva solo por compatibilidad de firma y se IGNORA.
CREATE OR REPLACE FUNCTION public.record_paddle_payment(p_transaction_id text, p_product_id uuid, p_user_id uuid, p_email text, p_amount numeric, p_currency text, p_purchase_id uuid DEFAULT NULL::uuid, p_attribution jsonb DEFAULT NULL::jsonb, p_event_id text DEFAULT NULL::text)
 RETURNS TABLE(purchase_id uuid, purchase_status text, purchase_user_id uuid, purchase_product_id uuid, granted boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_id uuid; v_status text; v_user uuid; v_product uuid;
  v_email text := nullif(lower(trim(coalesce(p_email,''))), '');
  v_owner uuid;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(7300431001);
  IF p_transaction_id IS NULL OR p_product_id IS NULL THEN
    RAISE EXCEPTION 'record_paddle_payment: transaction_id y product_id requeridos';
  END IF;
  SELECT id INTO v_id FROM purchases WHERE provider_payment_id = p_transaction_id FOR UPDATE;
  IF v_id IS NULL AND p_purchase_id IS NOT NULL THEN
    SELECT id INTO v_id FROM purchases WHERE id = p_purchase_id AND provider_payment_id IS NULL
      AND status IN ('pending','failed','cancelled') FOR UPDATE;
  END IF;
  -- Una compra ya confirmada conserva su email original aunque llegue otro evento.
  IF v_id IS NOT NULL THEN
    SELECT CASE WHEN p.status IN ('pending','failed','cancelled')
                THEN coalesce(v_email, nullif(lower(trim(coalesce(p.email,''))), ''))
                ELSE coalesce(nullif(lower(trim(coalesce(p.email,''))), ''), v_email) END
      INTO v_email FROM purchases p WHERE p.id = v_id;
  END IF;
  -- Sin cuenta verificada => queda sin titular hasta que claim_purchases_by_email la reclame.
  IF v_email IS NOT NULL THEN
    SELECT u.id INTO v_owner FROM auth.users u
    WHERE lower(u.email) = v_email AND u.email_confirmed_at IS NOT NULL AND u.deleted_at IS NULL
    ORDER BY u.created_at ASC LIMIT 1;
  END IF;
  IF v_id IS NULL THEN
    INSERT INTO purchases (user_id, product_id, status, provider, provider_payment_id, email,
                           amount, total_amount, currency, buyer_currency, attribution, last_provider_event_at)
    VALUES (v_owner, p_product_id, 'paid', 'paddle', p_transaction_id, v_email,
            p_amount, p_amount, coalesce(p_currency,'EUR'), p_currency, p_attribution, now())
    ON CONFLICT (provider_payment_id) WHERE provider_payment_id IS NOT NULL DO NOTHING
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN
      SELECT id INTO v_id FROM purchases WHERE provider_payment_id = p_transaction_id FOR UPDATE;
    END IF;
  END IF;
  SELECT product_id INTO v_product FROM purchases WHERE id = v_id;
  IF v_product IS DISTINCT FROM p_product_id THEN
    PERFORM record_paddle_deadletter(p_event_id, 'transaction', p_transaction_id, 'product_mismatch',
      jsonb_build_object('purchase_id', v_id, 'persisted_product_id', v_product, 'event_product_id', p_product_id));
    SELECT status, user_id INTO v_status, v_user FROM purchases WHERE id = v_id;
    purchase_id := v_id; purchase_status := 'blocked_product_mismatch'; purchase_user_id := v_user;
    purchase_product_id := v_product; granted := false;
    RETURN NEXT; RETURN;
  END IF;
  UPDATE purchases SET
    provider = 'paddle',
    provider_payment_id = p_transaction_id,
    status = CASE WHEN status IN ('refunded','partially_refunded') THEN status ELSE 'paid' END,
    user_id = CASE WHEN status IN ('pending','failed','cancelled') THEN v_owner ELSE coalesce(user_id, v_owner) END,
    email = CASE WHEN status IN ('pending','failed','cancelled') THEN v_email ELSE coalesce(email, v_email) END,
    amount = coalesce(amount, p_amount),
    total_amount = coalesce(total_amount, p_amount),
    buyer_currency = coalesce(buyer_currency, p_currency),
    attribution = coalesce(attribution, p_attribution),
    last_provider_event_at = now()
  WHERE id = v_id
  RETURNING status, user_id INTO v_status, v_user;
  granted := false;
  IF v_user IS NOT NULL AND v_status IN ('paid','partially_refunded') THEN
    PERFORM grant_purchase_entitlements(v_user, v_product, v_id);
    granted := true;
  END IF;
  purchase_id := v_id; purchase_status := v_status; purchase_user_id := v_user; purchase_product_id := v_product;
  RETURN NEXT;
END;
$function$;

-- 2) Solo reclama el titular con email verificado; la identidad sale de auth.users, no del token.
CREATE OR REPLACE FUNCTION public.claim_purchases_by_email()
 RETURNS TABLE(claimed_count integer, entitlements_granted integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_email text;
  v_claimed integer := 0; v_granted integer := 0; r record;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(7300431001);
  SELECT lower(trim(u.email)) INTO v_email FROM auth.users u
  WHERE u.id = v_uid AND u.email_confirmed_at IS NOT NULL AND u.deleted_at IS NULL;
  IF v_uid IS NULL OR coalesce(v_email,'') = '' THEN
    claimed_count := 0; entitlements_granted := 0; RETURN NEXT; RETURN;
  END IF;
  FOR r IN
    SELECT id, product_id, user_id FROM public.purchases
    WHERE status IN ('paid','partially_refunded')
      AND lower(email) = v_email
      AND (user_id IS NULL OR user_id = v_uid)
    ORDER BY id
    FOR UPDATE
  LOOP
    IF r.user_id IS NULL THEN
      UPDATE public.purchases SET user_id = v_uid WHERE id = r.id;
      v_claimed := v_claimed + 1;
    END IF;
    PERFORM public.grant_purchase_entitlements(v_uid, r.product_id, r.id);
    v_granted := v_granted + 1;
  END LOOP;
  claimed_count := v_claimed; entitlements_granted := v_granted; RETURN NEXT;
END;
$function$;

-- 3) Aviso interno de venta: misma cola persistente, tipo propio y corte sin retroactividad.
ALTER TABLE public.email_outbox DROP CONSTRAINT email_outbox_kind_check;
ALTER TABLE public.email_outbox ADD CONSTRAINT email_outbox_kind_check
  CHECK (kind IN ('contact_notification','purchase_access','sale_notification'));

ALTER TABLE public.email_delivery_config
  ADD COLUMN IF NOT EXISTS sale_notifications_since timestamptz NOT NULL DEFAULT now();

CREATE FUNCTION public.enqueue_sale_notification(p_transaction_id text, p_purchase_id uuid, p_occurred_at timestamptz, p_totals jsonb)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_id uuid;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM purchases p, email_delivery_config c
    WHERE c.id AND p.id = p_purchase_id AND p.provider = 'paddle' AND p.provider_payment_id = p_transaction_id
      AND p.status IN ('paid','partially_refunded','refunded')
      AND p.purchased_at >= c.sale_notifications_since
  ) THEN RETURN 'not_eligible'; END IF;
  INSERT INTO email_outbox (kind, idempotency_key, recipient, template_data)
  VALUES ('sale_notification', 'sale-notify-' || p_transaction_id, 'hola@editorialnovaemprende.com',
          jsonb_build_object('purchase_id', p_purchase_id, 'transaction_id', p_transaction_id,
                             'occurred_at', p_occurred_at, 'totals', coalesce(p_totals,'{}'::jsonb)))
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING id INTO v_id;
  RETURN CASE WHEN v_id IS NULL THEN 'duplicate' ELSE 'queued' END;
END $$;

-- Estado de acceso real de una compra (producto y, en packs, todos los incluidos).
CREATE FUNCTION public.sale_access_status(p_purchase_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT CASE
    WHEN p.status = 'refunded' THEN 'refunded'
    WHEN p.user_id IS NULL THEN 'pending_claim'
    WHEN EXISTS (
      SELECT 1 FROM (SELECT p.product_id AS pid
                     UNION SELECT b.included_product_id FROM bundle_items b WHERE b.bundle_product_id = p.product_id) x
      WHERE NOT EXISTS (SELECT 1 FROM entitlements e WHERE e.user_id = p.user_id AND e.product_id = x.pid
                        AND e.active AND (e.expires_at IS NULL OR e.expires_at > now()))
    ) THEN 'incomplete'
    ELSE 'active' END
  FROM purchases p WHERE p.id = p_purchase_id;
$$;

REVOKE ALL ON FUNCTION public.enqueue_sale_notification(text, uuid, timestamptz, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sale_access_status(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_sale_notification(text, uuid, timestamptz, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.sale_access_status(uuid) TO service_role;
