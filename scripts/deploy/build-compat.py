#!/usr/bin/env python3
"""
Genera los tres archivos que abren, cierran o revierten la convivencia de
la aplicacion c0fbc4a con el esquema de WACRM Next.

Lo que se vuelve a cerrar se COPIA de las migraciones 061, 062, 064 y 065,
en vez de escribirlo aqui otra vez: si cambian, o esto las sigue o falla.
Lo llama build-wacrm-next.sh.
"""
import re
import sys
from glob import glob


def migration(number):
    return open(glob(f"supabase/migrations/{number}_*.sql")[0]).read()


def take(number, pattern):
    found = re.findall(pattern, migration(number), re.S)
    if len(found) != 1:
        sys.exit(f"build-compat: {len(found)} coincidencias en la {number} de {pattern!r}; revisar este script")
    return found[0]


AUDIT = take("062", r"CREATE OR REPLACE FUNCTION public\.audit_ai_conversation_state\(\).*?\n\$\$;")
CLOSE_BLOCK = r"  IF OLD\.ai_pause_reason IS NULL AND NOT OLD\.ai_autoreply_disabled.*?  END IF;\n"
audit_compat, hits = re.subn(CLOSE_BLOCK, "", AUDIT, count=1, flags=re.S)
if hits != 1 or "commercial_closed" in audit_compat:
    sys.exit("build-compat: cambio el bloque commercial_closed de la 062; revisar este script")

closing = "\n\n".join([
    take("061", r"REVOKE SELECT ON public\.ad_accounts .*?;"),
    take("061", r"GRANT SELECT \([^)]*\) ON public\.ad_accounts TO authenticated;"),
    take("064", r"REVOKE ALL ON public\.ai_configs .*?;"),
    take("064", r"GRANT SELECT \([^)]*\) ON public\.ai_configs TO authenticated;"),
    take("065", r"REVOKE SELECT ON public\.call_sessions FROM [^;]*;"),
    take("065", r"GRANT SELECT \([^)]*\)\s+ON public\.call_sessions TO authenticated;"),
])

RULE = "-- ============================================================"


def header(title, body):
    lines = [RULE, f"-- CRM — {title}", "--",
             "-- GENERATED FILE — do not edit. Regenerate with:",
             "--   ./scripts/deploy/build-wacrm-next.sh", "--"]
    return "\n".join(lines + [f"-- {l}".rstrip() for l in body.strip().split("\n")] + [RULE]) + "\n\n"


GUARD = """DO $guard$
BEGIN
  IF to_regclass('public.conversations') IS NULL OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'conversations' AND column_name = 'snoozed_until') THEN
    RAISE EXCEPTION 'Este archivo solo tiene sentido con wacrm-next-2-main.sql ya aplicado';
  END IF;
END
$guard$;

"""

OPEN = f"""-- Credencial de WhatsApp legible por el equipo, como hasta la 058.
DROP POLICY IF EXISTS whatsapp_config_select_compat ON public.whatsapp_config;
CREATE POLICY whatsapp_config_select_compat ON public.whatsapp_config FOR SELECT TO authenticated
  USING (public.is_account_member(account_id));

-- Privilegios de tabla de la 058. Las politicas RLS siguen mandando.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_configs TO authenticated;
GRANT SELECT ON public.ad_accounts, public.call_sessions TO authenticated;

-- Cerrar un chat deja de pausar la IA: c0fbc4a no sabe reanudarla sola.
-- La version nueva funciona igual con o sin esa marca.
{audit_compat}
UPDATE public.conversations SET ai_autoreply_disabled = false
WHERE ai_autoreply_disabled AND ai_pause_reason = 'commercial_closed';
"""

NOTIFY = "\nNOTIFY pgrst, 'reload schema';\n"

files = {
    "docs/deploy/wacrm-next-3-compat-open.sql": header(
        "WACRM Next: puente para la aplicacion anterior (c0fbc4a)", """
Para que la version anterior siga funcionando con el esquema nuevo.
Pegarlo a continuacion de wacrm-next-2-main.sql, en la MISMA consulta,
para que no haya ni un segundo de corte.

No abre nada que no estuviera abierto en la 058, pero deja pendiente el
cierre de credenciales. Al retirar la version anterior hay que aplicar
wacrm-next-4-compat-close.sql. Reejecutable.""") + GUARD + OPEN + NOTIFY,

    "docs/deploy/wacrm-next-4-compat-close.sql": header(
        "WACRM Next: retirar el puente y cerrar credenciales", """
Aplicar cuando NINGUNA instalacion use ya c0fbc4a contra esta base.
Deja el esquema exactamente como lo definen las migraciones 059 a 069.
Reejecutable.""") + GUARD + f"""DROP POLICY IF EXISTS whatsapp_config_select_compat ON public.whatsapp_config;

{closing}

{AUDIT}
""" + NOTIFY,

    "docs/deploy/wacrm-next-rollback.sql": header(
        "WACRM Next: volver a la imagen anterior (c0fbc4a)", """
Prepara la base para volver a desplegar c0fbc4a SIN deshacer la 059 a
069 y sin perder datos. Ejecutarlo justo antes de cambiar la imagen.

1. Abre el mismo puente que wacrm-next-3-compat-open.sql.
2. Reabre los chats pospuestos: la imagen anterior no tiene el cron que
   los devuelve a la bandeja y se quedarian escondidos.
3. Pasa a los supervisores a agente: la imagen anterior no conoce el
   rol y los dejaria fuera. El resultado que muestra el editor es la
   lista de afectados: GUARDARLA para devolverles el rol despues.

Reejecutable.""") + GUARD + OPEN + """
UPDATE public.conversations SET status = 'open', snoozed_until = NULL
WHERE status = 'pending' AND snoozed_until IS NOT NULL;

DELETE FROM public.account_invitations WHERE role = 'supervisor' AND accepted_at IS NULL;

NOTIFY pgrst, 'reload schema';

UPDATE public.profiles SET account_role = 'agent' WHERE account_role = 'supervisor'
RETURNING user_id, account_id, 'era supervisor' AS nota;
""",
}

for path, sql in files.items():
    open(path, "w").write(sql)
    print(f"Wrote {path} ({sql.count(chr(10))} lines)")
