-- Copia literal de cada tabla de public antes de actualizar.
CREATE SCHEMA proof_before;
DO $$ DECLARE t text; BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('CREATE TABLE proof_before.%I AS TABLE public.%I', t, t);
  END LOOP;
END $$;
