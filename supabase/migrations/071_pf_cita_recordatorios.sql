-- Power Flow: cita con fecha y hora exactas + recordatorios.
--
-- La ficha guarda la cita como texto ("2026-12-15" + "6 pm" o "18:00").
-- Esta migración agrega `cita_at` (fecha y hora en Costa Rica, como
-- timestamptz) calculada por un trigger, para que el cron de
-- recordatorios pueda buscar las citas que vienen. El trigger también
-- corre cuando alguien edita la ficha a mano desde el CRM.
--
-- Si la cita cambia, se reinician los recordatorios y la confirmación.

ALTER TABLE pf_contact_memory
  ADD COLUMN IF NOT EXISTS cita_at            TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS rec_dia_antes_at   TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS rec_hora_antes_at  TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS rec_nota           TEXT,
  ADD COLUMN IF NOT EXISTS confirmacion       TEXT
    CHECK (confirmacion IS NULL OR confirmacion IN ('confirmada', 'reagendar')),
  ADD COLUMN IF NOT EXISTS confirmacion_at    TIMESTAMPTZ;

-- "6 pm", "6:30 am", "6 p. m.", "18:00", "18 h" → time. Sin am/pm y con
-- hora de 1 a 12 es ambiguo (el gym tiene clases a las 6 am y a las 6 pm):
-- devuelve NULL para no mandar un recordatorio a la hora equivocada.
CREATE OR REPLACE FUNCTION pf_parse_hora(raw TEXT)
RETURNS TIME
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  s   TEXT;
  m   TEXT[];
  h   INT;
  mi  INT;
  suf TEXT;
BEGIN
  IF raw IS NULL THEN RETURN NULL; END IF;
  s := lower(regexp_replace(raw, '[\s\.]', '', 'g'));
  m := regexp_match(s, '^(\d{1,2})(?::|h)?(\d{2})?(am|pm|hrs|hr|h)?$');
  IF m IS NULL THEN RETURN NULL; END IF;
  h := m[1]::INT;
  mi := COALESCE(m[2], '0')::INT;
  suf := m[3];
  IF mi > 59 THEN RETURN NULL; END IF;
  IF suf = 'am' THEN
    IF h < 1 OR h > 12 THEN RETURN NULL; END IF;
    IF h = 12 THEN h := 0; END IF;
  ELSIF suf = 'pm' THEN
    IF h < 1 OR h > 12 THEN RETURN NULL; END IF;
    IF h < 12 THEN h := h + 12; END IF;
  ELSE
    -- Sin am/pm: solo formato de 24 horas sin ambigüedad ("18:00",
    -- "06:30", "0:15"). "6" o "6:30" quedan en NULL.
    IF h > 23 THEN RETURN NULL; END IF;
    IF NOT (h = 0 OR h >= 13 OR s ~ '^\d{2}') THEN RETURN NULL; END IF;
  END IF;
  RETURN make_time(h, mi, 0);
END;
$$;

CREATE OR REPLACE FUNCTION pf_contact_memory_cita()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  f DATE;
  h TIME;
BEGIN
  BEGIN
    f := NULLIF(NEW.ficha->>'cita_fecha', '')::DATE;
  EXCEPTION WHEN others THEN
    f := NULL;
  END;
  h := COALESCE(pf_parse_hora(NEW.ficha->>'cita_hora24'), pf_parse_hora(NEW.ficha->>'cita_hora'));
  IF f IS NOT NULL AND h IS NOT NULL THEN
    NEW.cita_at := (f + h) AT TIME ZONE 'America/Costa_Rica';
  ELSE
    NEW.cita_at := NULL;
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.cita_at IS DISTINCT FROM OLD.cita_at THEN
    NEW.rec_dia_antes_at := NULL;
    NEW.rec_hora_antes_at := NULL;
    NEW.rec_nota := NULL;
    NEW.confirmacion := NULL;
    NEW.confirmacion_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_pf_contact_memory_cita ON pf_contact_memory;
CREATE TRIGGER trg_pf_contact_memory_cita
  BEFORE INSERT OR UPDATE ON pf_contact_memory
  FOR EACH ROW EXECUTE FUNCTION pf_contact_memory_cita();

-- Recalcular las fichas que ya existen.
UPDATE pf_contact_memory SET ficha = ficha;

CREATE INDEX IF NOT EXISTS idx_pf_contact_memory_cita_at
  ON pf_contact_memory(cita_at)
  WHERE cita_at IS NOT NULL;
