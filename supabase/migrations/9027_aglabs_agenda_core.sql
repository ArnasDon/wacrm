-- Agenda interna. Sem rotas públicas nem concessão a sessões do navegador.
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;

CREATE TABLE public.aglabs_agenda_professionals (
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  display_name text NOT NULL CHECK (length(btrim(display_name)) BETWEEN 1 AND 120),
  active boolean NOT NULL DEFAULT true,
  PRIMARY KEY (account_id, id)
);

CREATE TABLE public.aglabs_agenda_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL,
  professional_id uuid NOT NULL,
  request_id uuid NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  cancelled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (account_id, professional_id)
    REFERENCES public.aglabs_agenda_professionals (account_id, id) ON DELETE CASCADE,
  UNIQUE (account_id, request_id),
  CHECK (isfinite(starts_at) AND isfinite(ends_at) AND starts_at < ends_at),
  CONSTRAINT aglabs_agenda_no_overlap EXCLUDE USING gist (
    account_id WITH =,
    professional_id WITH =,
    tstzrange(starts_at, ends_at, '[)') WITH &&
  ) WHERE (cancelled_at IS NULL)
);

CREATE INDEX idx_aglabs_agenda_professional_start
  ON public.aglabs_agenda_reservations (account_id, professional_id, starts_at);

ALTER TABLE public.aglabs_agenda_professionals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.aglabs_agenda_reservations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.aglabs_agenda_professionals, public.aglabs_agenda_reservations
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.aglabs_agenda_professionals, public.aglabs_agenda_reservations
  TO service_role;
-- FOR NO KEY UPDATE requires UPDATE on at least one column.
GRANT UPDATE (active) ON public.aglabs_agenda_professionals TO service_role;
GRANT INSERT (account_id, professional_id, request_id, starts_at, ends_at)
  ON public.aglabs_agenda_reservations TO service_role;

-- Low-level atomic storage operation. Before exposing it, the server must resolve
-- the tenant from authenticated context, check entitlement and validate opening hours.
CREATE FUNCTION public.aglabs_agenda_reserve_internal(
  p_account_id uuid,
  p_professional_id uuid,
  p_request_id uuid,
  p_starts_at timestamptz,
  p_ends_at timestamptz
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_existing public.aglabs_agenda_reservations%ROWTYPE;
  v_active boolean;
BEGIN
  IF p_account_id IS NULL OR p_professional_id IS NULL OR p_request_id IS NULL
     OR p_starts_at IS NULL OR p_ends_at IS NULL
     OR NOT isfinite(p_starts_at) OR NOT isfinite(p_ends_at)
     OR p_starts_at >= p_ends_at THEN
    RETURN jsonb_build_object('status', 'invalid_interval_or_identity');
  END IF;

  -- Serialize reservations for this professional. The exclusion constraint
  -- remains the final guarantee even for trusted writes outside the function.
  SELECT active INTO v_active FROM public.aglabs_agenda_professionals
   WHERE account_id = p_account_id AND id = p_professional_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'professional_unavailable');
  END IF;

  SELECT * INTO v_existing FROM public.aglabs_agenda_reservations
   WHERE account_id = p_account_id AND request_id = p_request_id;
  IF NOT FOUND THEN
    IF NOT v_active THEN
      RETURN jsonb_build_object('status', 'professional_unavailable');
    END IF;
    BEGIN
      INSERT INTO public.aglabs_agenda_reservations (
        account_id, professional_id, request_id, starts_at, ends_at
      ) VALUES (
        p_account_id, p_professional_id, p_request_id, p_starts_at, p_ends_at
      ) ON CONFLICT (account_id, request_id) DO NOTHING
      RETURNING * INTO v_existing;
      IF FOUND THEN
        RETURN jsonb_build_object('status', 'reserved', 'id', v_existing.id);
      END IF;
    EXCEPTION WHEN exclusion_violation THEN
      RETURN jsonb_build_object('status', 'slot_unavailable');
    END;
    -- Another professional in the same tenant might have used this request ID
    -- concurrently. Compare the original payload rather than treating it as a retry.
    SELECT * INTO STRICT v_existing FROM public.aglabs_agenda_reservations
     WHERE account_id = p_account_id AND request_id = p_request_id;
  END IF;

  IF v_existing.professional_id <> p_professional_id
     OR v_existing.starts_at <> p_starts_at OR v_existing.ends_at <> p_ends_at THEN
    RETURN jsonb_build_object('status', 'request_mismatch');
  END IF;
  RETURN jsonb_build_object(
    'status', CASE WHEN v_existing.cancelled_at IS NULL THEN 'reserved' ELSE 'cancelled' END,
    'id', v_existing.id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.aglabs_agenda_reserve_internal(uuid, uuid, uuid, timestamptz, timestamptz)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.aglabs_agenda_reserve_internal(uuid, uuid, uuid, timestamptz, timestamptz)
  TO service_role;
