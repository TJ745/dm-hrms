-- ===================== Hand-written objects Prisma can't express =====================

CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE FUNCTION app_tenant() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid $$;
CREATE FUNCTION app_user() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT NULLIF(current_setting('app.user_id', true), '')::uuid $$;

-- Row-level security, enabled AND forced (applies to the table owner too).
ALTER TABLE tenant ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_visibility ON tenant USING (id = app_tenant());

ALTER TABLE department ENABLE ROW LEVEL SECURITY;
ALTER TABLE department FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON department USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());

ALTER TABLE employee ENABLE ROW LEVEL SECURITY;
ALTER TABLE employee FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON employee USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());

ALTER TABLE salary ENABLE ROW LEVEL SECURITY;
ALTER TABLE salary FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON salary USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant());

-- Effective dating: no overlapping salary periods per employee.
ALTER TABLE salary ADD CONSTRAINT salary_no_overlap
  EXCLUDE USING gist (tenant_id WITH =, employee_id WITH =, daterange(effective_from, effective_to, '[)') WITH &&);

-- Immutability: locked rows can't be changed or deleted (pattern for locked payroll).
CREATE FUNCTION forbid_locked_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.locked THEN
    RAISE EXCEPTION 'row % is locked', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER salary_locked BEFORE UPDATE OR DELETE ON salary FOR EACH ROW EXECUTE FUNCTION forbid_locked_change();

-- Grants: least privilege per role (ARCHITECTURE §10.2).
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO dmhr_app, dmhr_platform;
GRANT SELECT ON tenant TO dmhr_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON department, employee, salary TO dmhr_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON tenant, department, employee, salary TO dmhr_platform;
GRANT EXECUTE ON FUNCTION app_tenant(), app_user() TO dmhr_app, dmhr_platform;

-- Spike 4: BetterAuth identity tables are global (class A): no RLS, app role reads and writes.
GRANT SELECT, INSERT, UPDATE, DELETE ON "user", session, account, verification, two_factor, rate_limit TO dmhr_app;
