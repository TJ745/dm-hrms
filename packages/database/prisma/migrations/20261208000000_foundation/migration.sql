-- Foundation (Phase 4). No business tables: those arrive with their modules.
-- Runs as dmhr_owner over the direct connection. Roles are created by `pnpm db:bootstrap`.

-- Effective-dating exclusion constraints (DATABASE.md §integrity).
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- RLS helpers (DATABASE.md). STABLE, and fail closed: NULL when unset or empty.
CREATE FUNCTION app_tenant() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid $$;
CREATE FUNCTION app_user() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT NULLIF(current_setting('app.user_id', true), '')::uuid $$;

-- Nobody gets anything by default. Each table grants exactly what DATABASE.md allows.
REVOKE ALL ON SCHEMA public FROM PUBLIC;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

GRANT USAGE ON SCHEMA public TO dmhr_app, dmhr_platform;
GRANT EXECUTE ON FUNCTION app_tenant(), app_user() TO dmhr_app, dmhr_platform;
