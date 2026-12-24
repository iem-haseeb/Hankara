-- Images may live in S3 instead of the database.
ALTER TABLE "BrandAsset" ALTER COLUMN "bytes" DROP NOT NULL, ADD COLUMN "storageKey" TEXT;
ALTER TABLE "BrandAsset" ADD CONSTRAINT "BrandAsset_stored" CHECK (("bytes" IS NULL) <> ("storageKey" IS NULL));

-- Supabase publishes the public schema through its own web API, to the roles below.
-- Hankra never uses that API, and sign-in tables must not be reachable through it.
-- On any other PostgreSQL these roles do not exist and nothing happens.
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM %I', r);
      EXECUTE format('REVOKE ALL ON SCHEMA public FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I', r);
    END IF;
  END LOOP;
END $$;
