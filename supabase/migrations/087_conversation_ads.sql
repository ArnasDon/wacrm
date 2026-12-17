-- ============================================================
-- 087_conversation_ads
--
-- El anuncio del que viene el cliente, dentro del chat.
--
--   1. `conversation_ads`: lo que enseña la tarjeta de cada anuncio. Es
--      contexto interno, y lo lee quien puede leer la conversación.
--      `attribution_events` sigue pidiendo `contacts.read`.
--   2. Se rellena sola al guardar un origen de Meta, venga de la aplicación
--      que venga. Si trae imagen, deja el trabajo de copiarla: Meta no dice
--      cuánto dura su dirección.
--   3. Al borrarse la tarjeta, queda anotado que hay que borrar esa copia.
--   4. `attribution_events` recuerda si el origen llegó en un aviso de álbum,
--      que no es un mensaje, y si ese aviso abrió la ficha del cliente.
--
-- Los orígenes ya guardados tienen su tarjeta, sin imagen: no se pide nada a
-- Meta.
--
-- Se aplica ANTES de desplegar; la aplicación anterior sigue igual. Necesita
-- la 078 y la 085. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

ALTER TABLE public.attribution_events
  ADD COLUMN IF NOT EXISTS album_notice boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS opened_contact boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.attribution_events.album_notice IS
  'El origen llegó en el aviso de un álbum: `wamid` no es de ningún mensaje del chat.';
COMMENT ON COLUMN public.attribution_events.opened_contact IS
  'Ese aviso creó la ficha: el primer mensaje que llegue después es el de un contacto nuevo.';

-- ------------------------------------------------------------
-- 1. Tarjetas
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.conversation_ads (
  id uuid PRIMARY KEY REFERENCES public.attribution_events(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  wamid text NOT NULL,
  album boolean NOT NULL DEFAULT false,
  is_post boolean NOT NULL DEFAULT false,
  is_video boolean NOT NULL DEFAULT false,
  reference text,
  headline text,
  body text,
  source_url text CHECK (source_url ~* '^https://'),
  image_path text,
  occurred_at timestamptz NOT NULL
);

COMMENT ON TABLE public.conversation_ads IS
  'Anuncio de Meta que trajo cada mensaje. Solo para el equipo. Lo escribe el servidor.';
COMMENT ON COLUMN public.conversation_ads.album IS
  '`wamid` es el de un aviso de álbum: la tarjeta va en la primera foto que le sigue.';
COMMENT ON COLUMN public.conversation_ads.image_path IS
  'Copia de la imagen en `chat-media`. Nulo si no hay o todavía no se copió.';

CREATE INDEX IF NOT EXISTS idx_conversation_ads_conversation
  ON public.conversation_ads (conversation_id);
CREATE INDEX IF NOT EXISTS idx_conversation_ads_account
  ON public.conversation_ads (account_id);

ALTER TABLE public.conversation_ads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.conversation_ads FROM anon, authenticated;
GRANT SELECT ON public.conversation_ads TO authenticated;
GRANT ALL ON public.conversation_ads TO service_role;

DROP POLICY IF EXISTS conversation_ads_select ON public.conversation_ads;
CREATE POLICY conversation_ads_select ON public.conversation_ads FOR SELECT TO authenticated
  USING (account_id = (SELECT public.permitted_account('conversations.read')));

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_publication WHERE pubname = 'supabase_realtime')
    AND NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'conversation_ads')
  THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.conversation_ads;
  END IF;
END;
$$;

-- ------------------------------------------------------------
-- 2. Cada origen de Meta deja su tarjeta
-- ------------------------------------------------------------

-- Devuelve si la creó. Un enlace propio o un origen puesto a mano no la tienen.
CREATE OR REPLACE FUNCTION public.record_conversation_ad(p_event public.attribution_events, p_album boolean)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF p_event.conversation_id IS NULL OR p_event.wamid IS NULL
    OR btrim(concat(p_event.raw ->> 'source_id', p_event.raw ->> 'ctwa_clid')) = ''
  THEN RETURN false; END IF;

  INSERT INTO public.conversation_ads (id, account_id, conversation_id, wamid, album, is_post, is_video,
    reference, headline, body, source_url, occurred_at)
  SELECT p_event.id, p_event.account_id, p_event.conversation_id, p_event.wamid, p_album,
    coalesce(lower(btrim(p_event.raw ->> 'source_type')) = 'post', false),
    coalesce(lower(btrim(p_event.raw ->> 'media_type')) = 'video', false),
    nullif(left(btrim(p_event.raw ->> 'source_id'), 200), ''),
    nullif(left(btrim(p_event.raw ->> 'headline'), 300), ''),
    nullif(left(btrim(p_event.raw ->> 'body'), 1000), ''),
    (SELECT url FROM (SELECT btrim(p_event.raw ->> 'source_url') AS url) AS link
      WHERE url ~* '^https://' AND char_length(url) <= 2000),
    p_event.occurred_at
  ON CONFLICT (id) DO NOTHING;
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.attribution_event_ad()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF public.record_conversation_ad(NEW, NEW.album_notice)
    AND (btrim(NEW.raw ->> 'image_url') ~* '^https://' OR btrim(NEW.raw ->> 'thumbnail_url') ~* '^https://')
  THEN
    -- Con la conversación, para que al borrarla se descarte (085).
    INSERT INTO public.background_jobs (account_id, kind, payload, dedupe_key)
      VALUES (NEW.account_id, 'attribution.image',
        jsonb_build_object('ad', NEW.id, 'conversation', NEW.conversation_id), NEW.id::text)
      ON CONFLICT (account_id, kind, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE TRIGGER attribution_event_ad
  AFTER INSERT ON public.attribution_events
  FOR EACH ROW EXECUTE FUNCTION public.attribution_event_ad();

-- ------------------------------------------------------------
-- 3. La copia se borra con la tarjeta
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.release_conversation_ad()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- Aunque `image_path` sea nulo: la copia pudo subirse y no quedar anotada, y
  -- borrar un archivo que no existe no es un error. Si se borra la empresa
  -- entera, su cola se va con ella.
  INSERT INTO public.background_jobs (account_id, kind, payload)
    SELECT id, 'storage.delete',
      jsonb_build_object('paths', jsonb_build_array('account-' || OLD.account_id || '/ads/' || OLD.id))
    FROM public.accounts WHERE id = OLD.account_id;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE TRIGGER release_conversation_ad
  AFTER DELETE ON public.conversation_ads
  FOR EACH ROW EXECUTE FUNCTION public.release_conversation_ad();

-- ------------------------------------------------------------
-- 4. Los que ya estaban guardados
-- ------------------------------------------------------------

-- Sin un mensaje con ese id, lo trajo el aviso de un álbum.
SELECT count(public.record_conversation_ad(e, NOT EXISTS (
    SELECT 1 FROM public.messages m WHERE m.conversation_id = e.conversation_id AND m.message_id = e.wamid)))
  FROM public.attribution_events e
  WHERE e.conversation_id IS NOT NULL AND e.wamid IS NOT NULL AND e.raw IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.conversation_ads a WHERE a.id = e.id);

-- ------------------------------------------------------------
-- Permisos: solo el servidor
-- ------------------------------------------------------------

REVOKE ALL ON FUNCTION public.record_conversation_ad(public.attribution_events, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.attribution_event_ad() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_conversation_ad() FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('087', 'supabase/migrations/087_conversation_ads.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';
