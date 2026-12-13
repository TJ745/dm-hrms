-- Phase 17 query review: per-employee lookups that had no index (profile contacts and
-- dependants, an employee's payroll history and payslips) and a loan's installments and
-- repayments. Each also covers its foreign key, so checks on parent changes don't scan.
CREATE INDEX "emergency_contact_tenant_id_employee_id_idx" ON "emergency_contact"("tenant_id", "employee_id");
CREATE INDEX "dependant_tenant_id_employee_id_idx" ON "dependant"("tenant_id", "employee_id");
CREATE INDEX "payroll_run_employee_tenant_id_employee_id_idx" ON "payroll_run_employee"("tenant_id", "employee_id");
CREATE INDEX "payslip_tenant_id_employee_id_idx" ON "payslip"("tenant_id", "employee_id");
CREATE INDEX "loan_installment_tenant_id_loan_id_idx" ON "loan_installment"("tenant_id", "loan_id");
CREATE INDEX "loan_repayment_tenant_id_loan_id_idx" ON "loan_repayment"("tenant_id", "loan_id");
