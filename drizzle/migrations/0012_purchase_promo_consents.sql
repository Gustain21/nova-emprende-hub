-- Permiso opcional para incluir una invitación en el correo de acceso de UNA compra.
-- Privada: solo la escribe create-paddle-checkout y la lee process-email-outbox.
CREATE TABLE public.purchase_promo_consents (
  transaction_id text PRIMARY KEY,
  email text NOT NULL,
  consent_text text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON public.purchase_promo_consents FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.purchase_promo_consents TO service_role;
ALTER TABLE public.purchase_promo_consents ENABLE ROW LEVEL SECURITY;