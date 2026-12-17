-- ============================================================
-- 086_whatsapp_user_id
--
-- Un cliente con nombre de usuario de WhatsApp puede escribir sin mostrar su
-- número. Meta lo identifica entonces por un id propio de cada empresa
-- («PE.1349…»), que también sirve para contestarle:
--
--   1. `contacts.wa_user_id` guarda ese id. Dentro de una empresa es de un
--      solo contacto. `phone` sigue siendo obligatorio y vale '' sin número.
--   2. `contacts.wa_phone` guarda el número que Meta mandó junto con ese id.
--      Solo a ese número se le contesta: uno anotado a mano en la ficha de
--      quien oculta el suyo puede ser de otra persona.
--   3. `link_whatsapp_user` lo pasa al contacto que tiene el número cuando
--      Meta manda los dos juntos. Si la persona ya tenía otro chat, no se
--      fusionan: el otro contacto apunta al que sigue en uso y su baja de
--      campañas se copia. Si Meta avisa de que la persona cambió de número, el
--      anterior se retira de la ficha y queda en una nota.
--
-- Va antes del despliegue: solo añade columnas vacías y una función, y la
-- aplicación desplegada hoy no las usa. Idempotente. En una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

ALTER TABLE public.contacts
  ADD COLUMN IF NOT EXISTS wa_user_id text,
  ADD COLUMN IF NOT EXISTS wa_phone text,
  ADD COLUMN IF NOT EXISTS continues_in_contact_id uuid;

ALTER TABLE public.contacts DROP CONSTRAINT IF EXISTS contacts_wa_user_id_check;
ALTER TABLE public.contacts ADD CONSTRAINT contacts_wa_user_id_check
  CHECK (wa_user_id <> '' AND char_length(wa_user_id) <= 200);

-- Con la empresa en la clave, un contacto solo puede apuntar a otro de la suya.
ALTER TABLE public.contacts DROP CONSTRAINT IF EXISTS contacts_continues_in_fkey;
ALTER TABLE public.contacts ADD CONSTRAINT contacts_continues_in_fkey
  FOREIGN KEY (continues_in_contact_id, account_id) REFERENCES public.contacts (id, account_id)
  ON DELETE SET NULL (continues_in_contact_id);

COMMENT ON COLUMN public.contacts.wa_user_id IS
  'Id de la persona en WhatsApp para esta empresa. Lo asigna Meta; permite reconocerla y contestarle sin su número.';
COMMENT ON COLUMN public.contacts.wa_phone IS
  'Número, solo dígitos, que Meta mandó junto con `wa_user_id`. Mientras no coincida con `phone`, se contesta al id.';
COMMENT ON COLUMN public.contacts.continues_in_contact_id IS
  'Es la misma persona que este otro contacto, y sus mensajes nuevos llegan allí.';

CREATE UNIQUE INDEX IF NOT EXISTS idx_contacts_account_wa_user
  ON public.contacts (account_id, wa_user_id) WHERE wa_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_contacts_continues_in
  ON public.contacts (continues_in_contact_id) WHERE continues_in_contact_id IS NOT NULL;

-- Retira de una ficha un número que ya no es de esa persona. Queda en una nota
-- del equipo, porque pudo anotarlo alguien a mano.
CREATE OR REPLACE FUNCTION public.release_contact_phone(p_account uuid, p_contact uuid, p_note text)
RETURNS void
LANGUAGE sql
SET search_path = ''
AS $$
  WITH released AS (
    SELECT id, phone FROM public.contacts
      WHERE id = p_contact AND account_id = p_account AND phone_normalized <> '' FOR NO KEY UPDATE
  ), noted AS (
    INSERT INTO public.contact_notes (account_id, contact_id, note_text)
      SELECT p_account, id, p_note || ' ' || phone FROM released
  )
  UPDATE public.contacts c SET phone = '', wa_phone = NULL, updated_at = now()
    FROM released WHERE c.id = released.id;
$$;
REVOKE ALL ON FUNCTION public.release_contact_phone(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_contact_phone(uuid, uuid, text) TO service_role;

-- `p_alias`: el contacto que se creó para ese id antes de que existiera la
-- columna; NULL si no hace falta buscarlo. `p_phone`: el número que Meta manda
-- con el id, solo dígitos; NULL si no manda ninguno. `p_previous`: el id al que
-- sustituye, cuando Meta avisa de que la persona cambió de número. Devuelve los
-- contactos que dejan de recibir los mensajes de esta persona.
CREATE OR REPLACE FUNCTION public.link_whatsapp_user(
  p_account uuid, p_contact uuid, p_wa_user_id text, p_alias uuid DEFAULT NULL,
  p_phone text DEFAULT NULL, p_previous text DEFAULT NULL
) RETURNS SETOF uuid
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_other uuid;
  v_contact public.contacts;
BEGIN
  -- Siempre en el mismo orden: dos mensajes a la vez esperan, no se bloquean.
  PERFORM 1 FROM public.contacts
    WHERE account_id = p_account AND (id IN (p_contact, p_alias) OR wa_user_id IN (p_wa_user_id, p_previous))
    ORDER BY id FOR NO KEY UPDATE;

  -- El número que Meta mandaba con el id anterior puede ser ya de otra persona.
  PERFORM public.release_contact_phone(p_account, id, 'Cambió de número. El anterior era')
    FROM public.contacts
    WHERE account_id = p_account AND wa_user_id = p_previous
      AND wa_phone = phone_normalized AND phone_normalized IS DISTINCT FROM p_phone;

  SELECT * INTO v_contact FROM public.contacts WHERE id = p_contact AND account_id = p_account;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Contact not found' USING ERRCODE = 'P0002';
  END IF;

  FOR v_other IN
    UPDATE public.contacts SET wa_user_id = NULL, wa_phone = NULL, continues_in_contact_id = p_contact
      WHERE account_id = p_account AND id <> p_contact
        AND (wa_user_id IN (p_wa_user_id, p_previous)
          OR (id = p_alias AND wa_user_id IS NULL AND phone_normalized = '' AND continues_in_contact_id IS NULL))
      RETURNING id
  LOOP
    PERFORM public.set_broadcast_opt_out(p_account, p_contact, true, o.source, o.created_by)
      FROM public.broadcast_opt_outs o
      WHERE o.account_id = p_account AND o.contact_id = v_other AND o.revoked_at IS NULL;
    RETURN NEXT v_other;
  END LOOP;

  IF p_phone IS NOT NULL AND v_contact.phone_normalized <> p_phone THEN
    PERFORM public.release_contact_phone(p_account, p_contact, 'WhatsApp indica otro número. El anotado era');
    UPDATE public.contacts SET phone = p_phone WHERE id = p_contact AND account_id = p_account;
  END IF;
  UPDATE public.contacts SET
      wa_user_id = p_wa_user_id,
      wa_phone = CASE WHEN p_phone IS NULL AND wa_user_id = p_wa_user_id THEN wa_phone ELSE p_phone END,
      continues_in_contact_id = NULL
    WHERE id = p_contact AND account_id = p_account;
END;
$$;
REVOKE ALL ON FUNCTION public.link_whatsapp_user(uuid, uuid, text, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.link_whatsapp_user(uuid, uuid, text, uuid, text, text) TO service_role;

INSERT INTO public.schema_release (version, bundle)
VALUES ('086', 'supabase/migrations/086_whatsapp_user_id.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';
