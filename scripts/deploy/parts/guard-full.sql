-- ############################################################
-- ##  COMPROBACION PREVIA (no cambia nada)
-- ############################################################
-- Reejecutar este archivo sobre una base en uso NO es inocuo: la 054
-- confirma su propia transaccion, asi que las funciones y politicas
-- viejas de la 001 a la 054 quedarian puestas encima de las nuevas.
DO $guard$
BEGIN
  IF to_regclass('public.accounts') IS NOT NULL THEN
    RAISE EXCEPTION 'Esta base ya tiene el CRM instalado: usa los bundles de cada entrega, no full-install.sql';
  END IF;
END
$guard$;
