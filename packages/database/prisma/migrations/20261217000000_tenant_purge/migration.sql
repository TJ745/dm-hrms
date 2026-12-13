-- Phase 17: the tenant purge after cancellation (PRD §12.2, Q12; ARCHITECTURE §31).
--
-- purge_tenant(tenant) deletes a cancelled tenant's data once its 90-day export window
-- (tenant.purge_after) has passed, and marks the tenant purged. It keeps what the platform must
-- keep: Dm HR's own tax invoices, credit notes, payments and the billing profile they were
-- issued to, the subscription and usage history, and the payroll and financial audit entries
-- (7 years, PRD §12.3). Everything else with the tenant's ID goes, in foreign-key order.
--
-- It runs as the schema owner (SECURITY DEFINER) and only the platform role may call it. The
-- guards that make locked payroll, ledgers and attendance immutable let these rows go only
-- inside that call, for that tenant: dmhr_purging() needs both the transaction setting the
-- function makes and the owner as the current user, so the app role can't use it.

CREATE FUNCTION dmhr_purging(p_tenant uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT p_tenant IS NOT NULL
     AND current_setting('dmhr.purge_tenant', true) = p_tenant::text
     AND current_user = (SELECT pg_get_userbyid(c.relowner) FROM pg_class c WHERE c.oid = 'public.tenant'::regclass)
$$;

-- The guards, each with the purge bypass first.
CREATE OR REPLACE FUNCTION public.attendance_day_lock_guard()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  -- Phase 17: the tenant purge (purge_tenant) may remove this tenant's rows.
  IF TG_OP <> 'INSERT' THEN
    IF dmhr_purging(OLD."tenant_id") THEN
      IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
      RETURN NEW;
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD."payroll_locked" THEN
      RAISE EXCEPTION 'a payroll-locked attendance day cannot be deleted' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD."payroll_locked" AND (NEW."payroll_locked"
     OR (to_jsonb(NEW) - ARRAY['payroll_locked', 'version']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['payroll_locked', 'version'])) THEN
    RAISE EXCEPTION 'a payroll-locked attendance day cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.attendance_event_guard()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  -- Phase 17: the tenant purge (purge_tenant) may remove this tenant's rows.
  IF TG_OP <> 'INSERT' THEN
    IF dmhr_purging(OLD."tenant_id") THEN
      IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
      RETURN NEW;
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'attendance events cannot be deleted; void them' USING ERRCODE = 'check_violation';
  END IF;
  IF (to_jsonb(NEW) - ARRAY['voided_at', 'voided_by', 'void_reason', 'review', 'reviewed_at', 'reviewed_by'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['voided_at', 'voided_by', 'void_reason', 'review', 'reviewed_at', 'reviewed_by']) THEN
    RAISE EXCEPTION 'attendance events cannot be changed; void them' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."voided_at" IS NOT NULL THEN
    RAISE EXCEPTION 'a voided attendance event cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."review", NEW."reviewed_at", NEW."reviewed_by") IS DISTINCT FROM (OLD."review", OLD."reviewed_at", OLD."reviewed_by")
     AND NOT (OLD."review" = 'pending' AND NEW."review" = 'accepted') THEN
    RAISE EXCEPTION 'only a pending attendance event can be accepted' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.company_setting_version_guard()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE today date; has_any boolean;
BEGIN
  -- Phase 17: the tenant purge (purge_tenant) may remove this tenant's rows.
  IF TG_OP <> 'INSERT' THEN
    IF dmhr_purging(OLD."tenant_id") THEN
      IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
      RETURN NEW;
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'company settings versions cannot be changed; add a new version'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT (now() AT TIME ZONE c."timezone")::date INTO today FROM "company" c
    WHERE c."tenant_id" = (CASE WHEN TG_OP = 'DELETE' THEN OLD."tenant_id" ELSE NEW."tenant_id" END)
      AND c."id" = (CASE WHEN TG_OP = 'DELETE' THEN OLD."company_id" ELSE NEW."company_id" END);
  IF TG_OP = 'DELETE' THEN
    IF OLD."effective_from" <= today THEN
      RAISE EXCEPTION 'a settings version already in effect cannot be deleted' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  SELECT EXISTS (SELECT 1 FROM "company_setting_version" v
    WHERE v."tenant_id" = NEW."tenant_id" AND v."company_id" = NEW."company_id" AND v."area" = NEW."area")
    INTO has_any;
  IF has_any AND NEW."effective_from" < today THEN
    RAISE EXCEPTION 'a new settings version cannot start in the past' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.final_settlement_guard()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  open_cols text[] := ARRAY['status', 'statement_file_id', 'paid_at', 'paid_by', 'paid_on', 'payment_reference',
                            'reversed_at', 'reversed_by', 'reversal_reason', 'version', 'updated_at'];
BEGIN
  -- Phase 17: the tenant purge (purge_tenant) may remove this tenant's rows.
  IF TG_OP <> 'INSERT' THEN
    IF dmhr_purging(OLD."tenant_id") THEN
      IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
      RETURN NEW;
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'final settlements cannot be deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" IN ('locked', 'paid', 'reversed') THEN
    IF NOT ((OLD."status" = NEW."status" AND OLD."status" <> 'reversed')
            OR (OLD."status" = 'locked' AND NEW."status" IN ('paid', 'reversed')))
       OR (OLD."statement_file_id" IS NOT NULL AND NEW."statement_file_id" IS DISTINCT FROM OLD."statement_file_id")
       OR (OLD."status" = 'paid' AND (to_jsonb(NEW) - ARRAY['statement_file_id', 'version', 'updated_at'])
                                     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['statement_file_id', 'version', 'updated_at']))
       OR (to_jsonb(NEW) - open_cols) IS DISTINCT FROM (to_jsonb(OLD) - open_cols) THEN
      RAISE EXCEPTION 'a locked final settlement cannot be changed' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.leave_ledger_guard()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  -- Phase 17: the tenant purge (purge_tenant) may remove this tenant's rows.
  IF TG_OP <> 'INSERT' THEN
    IF dmhr_purging(OLD."tenant_id") THEN
      IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'leave ledger entries cannot be changed or deleted; add an entry' USING ERRCODE = 'check_violation';
END $function$;

CREATE OR REPLACE FUNCTION public.leave_policy_version_guard()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE today date; has_any boolean;
BEGIN
  -- Phase 17: the tenant purge (purge_tenant) may remove this tenant's rows.
  IF TG_OP <> 'INSERT' THEN
    IF dmhr_purging(OLD."tenant_id") THEN
      IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
      RETURN NEW;
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'leave policy versions cannot be changed; add a new version' USING ERRCODE = 'check_violation';
  END IF;
  SELECT (now() AT TIME ZONE c."timezone")::date INTO today
    FROM "leave_policy" p JOIN "company" c ON c."tenant_id" = p."tenant_id" AND c."id" = p."company_id"
    WHERE p."tenant_id" = (CASE WHEN TG_OP = 'DELETE' THEN OLD."tenant_id" ELSE NEW."tenant_id" END)
      AND p."id" = (CASE WHEN TG_OP = 'DELETE' THEN OLD."policy_id" ELSE NEW."policy_id" END);
  IF TG_OP = 'DELETE' THEN
    IF OLD."effective_from" <= today THEN
      RAISE EXCEPTION 'a leave policy version already in effect cannot be deleted' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  SELECT EXISTS (SELECT 1 FROM "leave_policy_version" v WHERE v."tenant_id" = NEW."tenant_id" AND v."policy_id" = NEW."policy_id")
    INTO has_any;
  IF has_any AND NEW."effective_from" < today THEN
    RAISE EXCEPTION 'a new leave policy version cannot start in the past' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.loan_installment_guard()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE run_status text;
BEGIN
  -- Phase 17: the tenant purge (purge_tenant) may remove this tenant's rows.
  IF TG_OP <> 'INSERT' THEN
    IF dmhr_purging(OLD."tenant_id") THEN
      IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
      RETURN NEW;
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'loan installments cannot be deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" = 'deducted' THEN
    SELECT r."status" INTO run_status FROM "payroll_run_employee" e
      JOIN "payroll_run" r ON r."tenant_id" = e."tenant_id" AND r."id" = e."run_id"
      WHERE e."tenant_id" = OLD."tenant_id" AND e."id" = OLD."deducted_run_employee_id";
    IF run_status IS DISTINCT FROM 'reversed' OR NEW."status" <> 'due' OR NEW."deducted_run_employee_id" IS NOT NULL
       OR NEW."amount" <> OLD."amount" OR NEW."period" <> OLD."period" THEN
      RAISE EXCEPTION 'a deducted loan installment cannot be changed' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF OLD."status" = 'settled' THEN
    RAISE EXCEPTION 'a settled loan installment cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.payroll_input_guard()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE r record; closed boolean;
BEGIN
  -- Phase 17: the tenant purge (purge_tenant) may remove this tenant's rows.
  IF TG_OP <> 'INSERT' THEN
    IF dmhr_purging(OLD."tenant_id") THEN
      IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
      RETURN NEW;
    END IF;
  END IF;
  r := COALESCE(NEW, OLD);
  IF r."run_id" IS NULL THEN
    SELECT EXISTS (SELECT 1 FROM "payroll_run" x WHERE x."tenant_id" = r."tenant_id" AND x."period_id" = r."period_id"
                     AND x."type" = 'regular' AND x."status" IN ('approved', 'locked', 'paid')) INTO closed;
  ELSE
    SELECT EXISTS (SELECT 1 FROM "payroll_run" x WHERE x."tenant_id" = r."tenant_id" AND x."id" = r."run_id"
                     AND x."status" IN ('approved', 'locked', 'paid', 'reversed')) INTO closed;
  END IF;
  IF closed THEN
    RAISE EXCEPTION 'the inputs of an approved or locked payroll run cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.payroll_result_guard()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE run_status text;
BEGIN
  -- Phase 17: the tenant purge (purge_tenant) may remove this tenant's rows.
  IF TG_OP <> 'INSERT' THEN
    IF dmhr_purging(OLD."tenant_id") THEN
      IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
      RETURN NEW;
    END IF;
  END IF;
  IF TG_TABLE_NAME = 'payroll_run_employee' THEN
    SELECT r."status" INTO run_status FROM "payroll_run" r
      WHERE r."tenant_id" = COALESCE(NEW."tenant_id", OLD."tenant_id") AND r."id" = COALESCE(NEW."run_id", OLD."run_id");
  ELSE
    SELECT r."status" INTO run_status FROM "payroll_run_employee" e
      JOIN "payroll_run" r ON r."tenant_id" = e."tenant_id" AND r."id" = e."run_id"
      WHERE e."tenant_id" = COALESCE(NEW."tenant_id", OLD."tenant_id") AND e."id" = COALESCE(NEW."run_employee_id", OLD."run_employee_id");
  END IF;
  IF run_status IN ('approved', 'locked', 'paid', 'reversed') THEN
    RAISE EXCEPTION 'the results of an approved or locked payroll run cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.payroll_run_guard()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  -- Phase 17: the tenant purge (purge_tenant) may remove this tenant's rows.
  IF TG_OP <> 'INSERT' THEN
    IF dmhr_purging(OLD."tenant_id") THEN
      IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
      RETURN NEW;
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'payroll runs cannot be deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" IN ('locked', 'paid', 'reversed') THEN
    IF OLD."status" = 'reversed'
       OR NOT ((OLD."status" = 'locked' AND NEW."status" IN ('paid', 'reversed'))
               OR (OLD."status" = 'paid' AND NEW."status" = 'reversed'))
       OR (to_jsonb(NEW) - ARRAY['status', 'paid_at', 'paid_by', 'version', 'updated_at'])
          IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'paid_at', 'paid_by', 'version', 'updated_at']) THEN
      RAISE EXCEPTION 'a locked payroll run cannot be changed' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.payslip_guard()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  -- Phase 17: the tenant purge (purge_tenant) may remove this tenant's rows.
  IF TG_OP <> 'INSERT' THEN
    IF dmhr_purging(OLD."tenant_id") THEN
      IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
      RETURN NEW;
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'payslips cannot be deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF (OLD."file_id" IS NOT NULL AND NEW."file_id" IS DISTINCT FROM OLD."file_id")
     OR (OLD."published_at" IS NOT NULL AND NEW."published_at" IS DISTINCT FROM OLD."published_at")
     OR (OLD."first_viewed_at" IS NOT NULL AND NEW."first_viewed_at" IS DISTINCT FROM OLD."first_viewed_at")
     OR (to_jsonb(NEW) - ARRAY['file_id', 'published_at', 'first_viewed_at'])
        IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['file_id', 'published_at', 'first_viewed_at']) THEN
    RAISE EXCEPTION 'a payslip cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.settlement_line_guard()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE s_status text;
BEGIN
  -- Phase 17: the tenant purge (purge_tenant) may remove this tenant's rows.
  IF TG_OP <> 'INSERT' THEN
    IF dmhr_purging(OLD."tenant_id") THEN
      IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
      RETURN NEW;
    END IF;
  END IF;
  SELECT s."status" INTO s_status FROM "final_settlement" s
    WHERE s."tenant_id" = COALESCE(NEW."tenant_id", OLD."tenant_id") AND s."id" = COALESCE(NEW."settlement_id", OLD."settlement_id");
  IF s_status IN ('approved', 'locked', 'paid', 'reversed') THEN
    RAISE EXCEPTION 'the lines of an approved or locked final settlement cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.shift_version_guard()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE today date; has_any boolean;
BEGIN
  -- Phase 17: the tenant purge (purge_tenant) may remove this tenant's rows.
  IF TG_OP <> 'INSERT' THEN
    IF dmhr_purging(OLD."tenant_id") THEN
      IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
      RETURN NEW;
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'shift versions cannot be changed; add a new version' USING ERRCODE = 'check_violation';
  END IF;
  SELECT (now() AT TIME ZONE c."timezone")::date INTO today
    FROM "shift" s JOIN "company" c ON c."tenant_id" = s."tenant_id" AND c."id" = s."company_id"
    WHERE s."tenant_id" = (CASE WHEN TG_OP = 'DELETE' THEN OLD."tenant_id" ELSE NEW."tenant_id" END)
      AND s."id" = (CASE WHEN TG_OP = 'DELETE' THEN OLD."shift_id" ELSE NEW."shift_id" END);
  IF TG_OP = 'DELETE' THEN
    IF OLD."effective_from" <= today THEN
      RAISE EXCEPTION 'a shift version already in effect cannot be deleted' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  SELECT EXISTS (SELECT 1 FROM "shift_version" v WHERE v."tenant_id" = NEW."tenant_id" AND v."shift_id" = NEW."shift_id")
    INTO has_any;
  IF has_any AND NEW."effective_from" < today THEN
    RAISE EXCEPTION 'a new shift version cannot start in the past' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $function$;


CREATE FUNCTION purge_tenant(p_tenant uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  -- Kept tables: the platform's own records about the tenant.
  kept text[] := ARRAY['invoice', 'invoice_line', 'payment', 'subscription', 'tenant_billing_profile',
                       'usage_snapshot', 'audit_log'];
  remaining oid[];
  broken oid[] := '{}';
  tbl oid;
  edge record;
  progress boolean;
  n bigint;
  counts jsonb := '{}';
BEGIN
  -- Row-level security applies to the owner too (FORCE): act as this tenant only.
  PERFORM set_config('app.tenant_id', p_tenant::text, true);
  PERFORM 1 FROM tenant
    WHERE id = p_tenant AND status = 'cancelled' AND purge_after IS NOT NULL AND purge_after <= now()
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'tenant % is not due for purging', p_tenant USING ERRCODE = 'check_violation';
  END IF;
  PERFORM set_config('dmhr.purge_tenant', p_tenant::text, true);

  -- Audit entries: payroll and financial ones stay for their retention (PRD §12.3).
  DELETE FROM audit_log
    WHERE tenant_id = p_tenant
      AND entity_type <> ALL (ARRAY['payroll_run', 'payslip', 'payroll_input', 'payroll_adjustment', 'loan',
                                    'loan_type', 'final_settlement', 'eos_rule_set', 'salary_component',
                                    'salary_structure', 'si_scheme', 'tenant', 'tenant_billing_profile'])
      AND action NOT LIKE 'employee_salary.%'
      AND action <> 'employee.si_membership';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n > 0 THEN counts := counts || jsonb_build_object('audit_log', n); END IF;

  -- The subscription stays but stops pointing at the saved card, which goes.
  UPDATE subscription SET payment_method_id = NULL WHERE tenant_id = p_tenant;

  SELECT array_agg(c.oid) INTO remaining
  FROM pg_class c
  WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
    AND c.relname <> ALL (kept)
    AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped);

  -- Children before parents: a table goes once no other remaining table references it.
  -- Rows of one table that reference each other go in the same statement.
  WHILE cardinality(remaining) > 0 LOOP
    progress := false;
    FOREACH tbl IN ARRAY remaining LOOP
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint f
        WHERE f.contype = 'f' AND f.confrelid = tbl AND f.conrelid <> tbl
          AND f.conrelid = ANY (remaining) AND f.oid <> ALL (broken)
      ) THEN
        EXECUTE format('DELETE FROM %s WHERE tenant_id = $1', tbl::regclass) USING p_tenant;
        GET DIAGNOSTICS n = ROW_COUNT;
        IF n > 0 THEN counts := counts || jsonb_build_object(tbl::regclass::text, n); END IF;
        remaining := array_remove(remaining, tbl);
        progress := true;
      END IF;
    END LOOP;
    IF NOT progress THEN
      -- A cycle (document and its current version): clear one nullable reference inside it.
      SELECT f.oid, f.conrelid, f.conkey INTO edge
      FROM pg_constraint f
      WHERE f.contype = 'f' AND f.conrelid = ANY (remaining) AND f.confrelid = ANY (remaining)
        AND f.conrelid <> f.confrelid AND f.oid <> ALL (broken)
        AND NOT EXISTS (
          SELECT 1 FROM unnest(f.conkey) k JOIN pg_attribute a ON a.attrelid = f.conrelid AND a.attnum = k
          WHERE a.attnotnull AND a.attname <> 'tenant_id')
      ORDER BY f.conname
      LIMIT 1;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'purge_tenant: no order for %', remaining::regclass[];
      END IF;
      EXECUTE format('UPDATE %s SET %s WHERE tenant_id = $1', edge.conrelid::regclass,
        (SELECT string_agg(format('%I = NULL', a.attname), ', ')
           FROM unnest(edge.conkey) k JOIN pg_attribute a ON a.attrelid = edge.conrelid AND a.attnum = k
          WHERE a.attname <> 'tenant_id'))
        USING p_tenant;
      broken := broken || edge.oid;
    END IF;
  END LOOP;

  UPDATE tenant SET status = 'purged', suspended_reason = NULL, updated_at = now() WHERE id = p_tenant;
  RETURN counts;
END $$;

-- Row-level security binds the owner too, and these two tables have no policy that lets
-- anyone read or delete a tenant's rows (memberships are seen by user, the outbox is
-- insert-only). This policy opens them to the owner during a purge only; the app and platform
-- roles never evaluate it.
CREATE POLICY tenant_purge ON tenant_membership FOR ALL TO dmhr_owner
  USING (dmhr_purging(tenant_id)) WITH CHECK (dmhr_purging(tenant_id));
CREATE POLICY tenant_purge ON outbox_event FOR ALL TO dmhr_owner
  USING (dmhr_purging(tenant_id)) WITH CHECK (dmhr_purging(tenant_id));

REVOKE ALL ON FUNCTION purge_tenant(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION purge_tenant(uuid) TO dmhr_platform;
REVOKE ALL ON FUNCTION dmhr_purging(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dmhr_purging(uuid) TO dmhr_app, dmhr_platform;
