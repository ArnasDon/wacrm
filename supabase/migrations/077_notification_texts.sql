-- ============================================================
-- 077_notification_texts
--
-- Los avisos de asignación los redacta un trigger, y lo hacía en inglés
-- (UI-004). La regla nueva: el aviso guarda su tipo y sus datos, y la
-- pantalla lo redacta en su idioma. Para no romper a nadie:
--
--   * `title` y `body` siguen escribiéndose, ahora en español legible. La
--     aplicación desplegada antes de esta entrega solo lee esas dos
--     columnas y sigue mostrando un aviso completo.
--   * `data` es una columna nueva con los datos del aviso (quién, con qué
--     contacto, qué negocio). Una aplicación que no la conoce la ignora:
--     `select *` y Realtime solo añaden un campo.
--   * Los avisos ya guardados no cambian de texto; solo se les rellena
--     `data` cuando el texto antiguo se puede leer sin ambigüedad.
--
-- Va antes de desplegar la aplicación. Idempotente. Ejecutar en una
-- transacción.
-- ============================================================


SET LOCAL lock_timeout = '3s';

ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS data JSONB NOT NULL DEFAULT '{}'::jsonb;

-- ------------------------------------------------------------
-- 1. Conversación asignada
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.notify_conversation_assigned()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_contact_name TEXT;
  v_actor_name TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.assigned_agent_id IS NULL THEN
      RETURN NEW;
    END IF;
  ELSE
    IF NEW.assigned_agent_id IS NULL
       OR NEW.assigned_agent_id IS NOT DISTINCT FROM OLD.assigned_agent_id THEN
      RETURN NEW;
    END IF;
  END IF;

  -- Una autoasignación no avisa a nadie.
  IF auth.uid() IS NOT NULL AND auth.uid() = NEW.assigned_agent_id THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(NULLIF(name, ''), phone) INTO v_contact_name
  FROM contacts WHERE id = NEW.contact_id;

  IF auth.uid() IS NOT NULL THEN
    SELECT full_name INTO v_actor_name
    FROM profiles WHERE user_id = auth.uid();
  END IF;

  INSERT INTO notifications (
    account_id, user_id, type, conversation_id, contact_id,
    actor_user_id, title, body, data
  ) VALUES (
    NEW.account_id,
    NEW.assigned_agent_id,
    'conversation_assigned',
    NEW.id,
    NEW.contact_id,
    auth.uid(),
    'Conversación asignada',
    COALESCE(v_actor_name, 'Alguien') || ' te asignó una conversación con '
      || COALESCE(v_contact_name, 'un contacto'),
    jsonb_strip_nulls(jsonb_build_object(
      'actor_name', v_actor_name,
      'contact_name', v_contact_name
    ))
  );

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Un fallo del aviso nunca debe impedir la asignación.
  RAISE WARNING 'Failed to create assignment notification for conversation %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;

-- ------------------------------------------------------------
-- 2. Negocio asignado
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.notify_deal_assigned()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_assignee_user_id UUID;
  v_contact_name TEXT;
  v_actor_name TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.assigned_to IS NULL THEN
      RETURN NEW;
    END IF;
  ELSE
    IF NEW.assigned_to IS NULL
       OR NEW.assigned_to IS NOT DISTINCT FROM OLD.assigned_to THEN
      RETURN NEW;
    END IF;
  END IF;

  SELECT user_id INTO v_assignee_user_id FROM profiles WHERE id = NEW.assigned_to;
  -- assigned_to sin perfil que se pueda resolver (clave antigua o datos de
  -- otra empresa): no hay a quién avisar.
  IF v_assignee_user_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF auth.uid() IS NOT NULL AND auth.uid() = v_assignee_user_id THEN
    RETURN NEW;
  END IF;

  IF NEW.contact_id IS NOT NULL THEN
    SELECT COALESCE(NULLIF(name, ''), phone) INTO v_contact_name
    FROM contacts WHERE id = NEW.contact_id;
  END IF;

  IF auth.uid() IS NOT NULL THEN
    SELECT full_name INTO v_actor_name
    FROM profiles WHERE user_id = auth.uid();
  END IF;

  INSERT INTO notifications (
    account_id, user_id, type, conversation_id, contact_id,
    actor_user_id, title, body, data
  ) VALUES (
    NEW.account_id,
    v_assignee_user_id,
    'deal_assigned',
    NEW.conversation_id,
    NEW.contact_id,
    auth.uid(),
    'Negocio asignado',
    COALESCE(v_actor_name, 'Alguien') || ' te asignó un negocio: ' ||
      COALESCE(NULLIF(NEW.title, ''), 'Negocio sin título') ||
      CASE WHEN v_contact_name IS NOT NULL THEN ' (' || v_contact_name || ')' ELSE '' END,
    jsonb_strip_nulls(jsonb_build_object(
      'actor_name', v_actor_name,
      'contact_name', v_contact_name,
      'deal_title', NULLIF(NEW.title, '')
    ))
  );

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Failed to create deal-assignment notification for deal %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.notify_conversation_assigned() OWNER TO postgres;
ALTER FUNCTION public.notify_deal_assigned() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.notify_conversation_assigned() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notify_deal_assigned() FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------
-- 3. Avisos ya guardados: solo `data`, y solo si el texto antiguo se lee
--    sin ambigüedad. `title` y `body` no se tocan.
-- ------------------------------------------------------------
UPDATE public.notifications n
SET data = jsonb_strip_nulls(jsonb_build_object(
  'actor_name', NULLIF(NULLIF(m[1], 'Someone'), ''),
  'contact_name', NULLIF(NULLIF(m[2], 'a contact'), '')
))
FROM (
  SELECT id, regexp_match(body, '^(.+?) assigned you a conversation with (.+)$') AS m
  FROM public.notifications
  WHERE type = 'conversation_assigned' AND data = '{}'::jsonb AND body IS NOT NULL
) parsed
WHERE n.id = parsed.id AND parsed.m IS NOT NULL;

INSERT INTO public.schema_release (version, bundle)
VALUES ('077', 'supabase/migrations/077_notification_texts.sql')
ON CONFLICT (version) DO NOTHING;
