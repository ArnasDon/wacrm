-- ============================================================
-- 086_whatsapp_user_id
--
-- Un cliente con nombre de usuario de WhatsApp puede escribir sin mostrar su
-- número. Meta lo identifica entonces por un id propio de cada empresa
-- («PE.1349…»), que también sirve para contestarle:
--
--   1. `contacts.wa_user_id` guarda ese id. Dentro de una empresa es de un
--      solo contacto. `phone` sigue siendo obligatorio y vale '' sin número.
--   2. `link_whatsapp_user` lo pasa al contacto que tiene el número cuando
--      Meta manda los dos juntos. Si la persona ya tenía otro chat, no se
--      fusionan: el otro contacto apunta al que sigue en uso y su baja de
--      campañas se copia.
--
-- Va antes del despliegue: solo añade columnas vacías y una función, y la
-- aplicación desplegada hoy no las usa. Idempotente. En una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

ALTER TABLE public.contacts
  ADD COLUMN IF NOT EXISTS wa_user_id text,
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
COMMENT ON COLUMN public.contacts.continues_in_contact_id IS
  'Es la misma persona que este otro contacto, y sus mensajes nuevos llegan allí.';

CREATE UNIQUE INDEX IF NOT EXISTS idx_contacts_account_wa_user
  ON public.contacts (account_id, wa_user_id) WHERE wa_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_contacts_continues_in
  ON public.contacts (continues_in_contact_id) WHERE continues_in_contact_id IS NOT NULL;

-- `p_alias` es el contacto que se creó para ese id antes de que existiera la
-- columna; NULL si no hace falta buscarlo. Devuelve los contactos que dejan de
-- recibir los mensajes de esta persona.
CREATE OR REPLACE FUNCTION public.link_whatsapp_user(
  p_account uuid, p_contact uuid, p_wa_user_id text, p_alias uuid DEFAULT NULL
) RETURNS SETOF uuid
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_other uuid;
BEGIN
  -- Siempre en el mismo orden: dos mensajes a la vez esperan, no se bloquean.
  PERFORM 1 FROM public.contacts
    WHERE account_id = p_account AND (id IN (p_contact, p_alias) OR wa_user_id = p_wa_user_id)
    ORDER BY id FOR NO KEY UPDATE;
  PERFORM 1 FROM public.contacts WHERE id = p_contact AND account_id = p_account;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Contact not found' USING ERRCODE = 'P0002';
  END IF;

  FOR v_other IN
    UPDATE public.contacts SET wa_user_id = NULL, continues_in_contact_id = p_contact
      WHERE account_id = p_account AND id <> p_contact
        AND (wa_user_id = p_wa_user_id
          OR (id = p_alias AND wa_user_id IS NULL AND phone_normalized = '' AND continues_in_contact_id IS NULL))
      RETURNING id
  LOOP
    PERFORM public.set_broadcast_opt_out(p_account, p_contact, true, o.source, o.created_by)
      FROM public.broadcast_opt_outs o
      WHERE o.account_id = p_account AND o.contact_id = v_other AND o.revoked_at IS NULL;
    RETURN NEXT v_other;
  END LOOP;

  UPDATE public.contacts SET wa_user_id = p_wa_user_id, continues_in_contact_id = NULL
    WHERE id = p_contact AND account_id = p_account;
END;
$$;
REVOKE ALL ON FUNCTION public.link_whatsapp_user(uuid, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.link_whatsapp_user(uuid, uuid, text, uuid) TO service_role;

INSERT INTO public.schema_release (version, bundle)
VALUES ('086', 'supabase/migrations/086_whatsapp_user_id.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';
