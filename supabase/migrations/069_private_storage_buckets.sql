UPDATE storage.buckets
SET public = FALSE
WHERE id IN ('avatars', 'flow-media', 'chat-media');

CREATE OR REPLACE FUNCTION public.storage_media_proxy_url(url TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT regexp_replace(
    url,
    '^https?://[^/?#]+/storage/v1/object/public/(avatars|flow-media|chat-media)/((?:account-)?[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/[^?#]+)([?#].*)?$',
    '/api/media/\1/\2'
  );
$$;

CREATE OR REPLACE FUNCTION public.normalize_storage_media_urls()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_TABLE_NAME = 'messages' THEN
    NEW.media_url := public.storage_media_proxy_url(NEW.media_url);
  ELSIF TG_TABLE_NAME = 'profiles' THEN
    NEW.avatar_url := public.storage_media_proxy_url(NEW.avatar_url);
  ELSIF TG_TABLE_NAME = 'message_templates' THEN
    NEW.header_media_url := public.storage_media_proxy_url(NEW.header_media_url);
  ELSIF TG_TABLE_NAME = 'flow_nodes'
        AND jsonb_typeof(NEW.config -> 'media_url') = 'string' THEN
    NEW.config := jsonb_set(
      NEW.config,
      '{media_url}',
      to_jsonb(public.storage_media_proxy_url(NEW.config ->> 'media_url'))
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS normalize_storage_media_urls ON public.messages;
CREATE TRIGGER normalize_storage_media_urls
  BEFORE INSERT OR UPDATE OF media_url ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.normalize_storage_media_urls();

DROP TRIGGER IF EXISTS normalize_storage_media_urls ON public.profiles;
CREATE TRIGGER normalize_storage_media_urls
  BEFORE INSERT OR UPDATE OF avatar_url ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.normalize_storage_media_urls();

DROP TRIGGER IF EXISTS normalize_storage_media_urls ON public.message_templates;
CREATE TRIGGER normalize_storage_media_urls
  BEFORE INSERT OR UPDATE OF header_media_url ON public.message_templates
  FOR EACH ROW EXECUTE FUNCTION public.normalize_storage_media_urls();

DROP TRIGGER IF EXISTS normalize_storage_media_urls ON public.flow_nodes;
CREATE TRIGGER normalize_storage_media_urls
  BEFORE INSERT OR UPDATE OF config ON public.flow_nodes
  FOR EACH ROW EXECUTE FUNCTION public.normalize_storage_media_urls();

UPDATE public.messages
SET media_url = public.storage_media_proxy_url(media_url)
WHERE media_url LIKE '%/storage/v1/object/public/%'
  AND media_url IS DISTINCT FROM public.storage_media_proxy_url(media_url);

UPDATE public.profiles
SET avatar_url = public.storage_media_proxy_url(avatar_url)
WHERE avatar_url LIKE '%/storage/v1/object/public/%'
  AND avatar_url IS DISTINCT FROM public.storage_media_proxy_url(avatar_url);

UPDATE public.message_templates
SET header_media_url = public.storage_media_proxy_url(header_media_url)
WHERE header_media_url LIKE '%/storage/v1/object/public/%'
  AND header_media_url IS DISTINCT FROM public.storage_media_proxy_url(header_media_url);

UPDATE public.flow_nodes
SET config = jsonb_set(
  config,
  '{media_url}',
  to_jsonb(public.storage_media_proxy_url(config ->> 'media_url'))
)
WHERE jsonb_typeof(config -> 'media_url') = 'string'
  AND config ->> 'media_url' LIKE '%/storage/v1/object/public/%'
  AND config ->> 'media_url' IS DISTINCT FROM public.storage_media_proxy_url(config ->> 'media_url');
