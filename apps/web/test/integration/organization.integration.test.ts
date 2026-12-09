// Phase 7: companies and organization (MODULES B and C) against the real database: uniqueness,
// plan limits, gap-free employee numbers, effective-dated settings and their triggers,
// department cycles, scoped roles, holidays and the Saudi preset, QR stations, the logo flow.
import { createHash } from "node:crypto";
import { measureUsage } from "@dmhr/billing";
import { type Tx, withTenant } from "@dmhr/database";
import type { CompanyInput } from "@dmhr/validation";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { TenantContext } from "@/server/context";
import { assignRole, inviteMember } from "@/server/dal/members";
import {
  getBranch,
  pairKiosk,
  saveBranch,
  saveQrStation,
  setBranchActive,
  unpairKiosk,
} from "@/server/dal/organization/branches";
import {
  getCalendar,
  listCalendars,
  proposeHolidayPreset,
  saveCalendar,
  saveHoliday,
  saveHolidayPreset,
  setCalendarActive,
} from "@/server/dal/organization/calendars";
import {
  allocateEmployeeNumber,
  companyOptions,
  confirmLogo,
  getCompany,
  listCompanies,
  requestLogoUpload,
  saveCompany,
  setCompanyActive,
} from "@/server/dal/organization/companies";
import { addSettingsVersion, deleteSettingsVersion, listSettingsVersions } from "@/server/dal/organization/settings";
import { setupStatus } from "@/server/dal/organization/setup";
import {
  listDepartments,
  moveDepartment,
  saveDepartment,
  savePosition,
  saveDesignation,
  setDepartmentActive,
} from "@/server/dal/organization/structure";
import { openSecret } from "@/server/secrets";
import { storage } from "@/server/storage";
import {
  APP_URL,
  type TestTenant,
  addMember,
  closeClients,
  contextFor,
  createTenant,
  db,
  expectCode,
  ownerContext,
  platformClient,
} from "./fixtures";

afterAll(closeClients);

let seq = 0;
/** A company input with a CR number and prefix unique to this run. */
function companyData(over: Partial<CompanyInput> = {}): CompanyInput {
  seq += 1;
  const n = String(Date.now() % 1_000_000).padStart(6, "0");
  return {
    nameAr: "شركة الاختبار",
    nameEn: `Test Company ${seq}`,
    crNumber: `10${n}${String(seq).padStart(2, "0")}`,
    vatNumber: null,
    address: { street: null, building: null, district: null, city: "Riyadh", postalCode: null },
    timezone: "Asia/Riyadh",
    workWeek: [0, 1, 2, 3, 4],
    fiscalYearStartMonth: 1,
    employeeNumberPrefix: `E${String.fromCharCode(65 + (seq % 26))}${seq}`,
    employeeNumberPadding: 4,
    employeeNumberNext: 1,
    ...over,
  };
}

async function setLimit(t: TestTenant, limitCode: string, value: number | null) {
  await platformClient().tenantLimitOverride.upsert({
    where: { tenantId_limitCode: { tenantId: t.tenantId, limitCode } },
    create: { tenantId: t.tenantId, limitCode, value, reason: "test" },
    update: { value },
  });
}

async function setFeature(t: TestTenant, featureCode: string, enabled: boolean) {
  await platformClient().tenantFeatureOverride.upsert({
    where: { tenantId_featureCode: { tenantId: t.tenantId, featureCode } },
    create: { tenantId: t.tenantId, featureCode, enabled, reason: "test" },
    update: { enabled },
  });
}

const asOwner = <T>(t: TestTenant, fn: (tx: Tx) => Promise<T>) =>
  withTenant(db(), { tenantId: t.tenantId, userId: t.owner.id }, fn);

const dept = (companyId: string, code: string, parentId: string | null = null) => ({
  companyId,
  parentId,
  code,
  nameAr: `قسم ${code}`,
  nameEn: `Department ${code}`,
});

describe("companies (MODULES B)", () => {
  it("creates a company with every settings area from the epoch and a default calendar", async () => {
    const t = await createTenant();
    const owner = await ownerContext(t);
    const { companyId } = await saveCompany(db(), owner, companyData());
    const versions = await asOwner(t, (tx) =>
      tx.companySettingVersion.findMany({ where: { tenantId: t.tenantId, companyId } }),
    );
    expect(versions.map((v) => v.area).sort()).toEqual(["attendance", "general", "leave", "payroll"]);
    expect(versions.every((v) => v.effectiveFrom.toISOString().startsWith("2000-01-01"))).toBe(true);
    const { calendars } = await listCalendars(db(), owner, companyId);
    expect(calendars).toHaveLength(1);
    expect(calendars[0]!.isDefault).toBe(true);
    const detail = await getCompany(db(), owner, companyId);
    expect(detail.nextEmployeeNumber).toMatch(/^E[A-Z]\d+0001$/);
    const status = await setupStatus(db(), owner);
    expect(status.needsCompany).toBe(false);
    expect(status.done.company).toBe(true);
    expect(status.done.branches).toBe(false);
  });

  it("keeps CR numbers and employee-number prefixes unique within a tenant only", async () => {
    const [t, other] = await Promise.all([createTenant(), createTenant()]);
    const owner = await ownerContext(t);
    const first = companyData();
    await saveCompany(db(), owner, first);
    await expectCode(
      saveCompany(db(), owner, companyData({ crNumber: first.crNumber })),
      "BUSINESS_RULE",
      "errors.company.crTaken",
    );
    await expectCode(
      saveCompany(db(), owner, companyData({ employeeNumberPrefix: first.employeeNumberPrefix })),
      "BUSINESS_RULE",
      "errors.company.prefixTaken",
    );
    // Another tenant may register the same CR number.
    await saveCompany(db(), await ownerContext(other), { ...first });
  });

  it("applies the companies and branches limits on creation and reactivation", async () => {
    const t = await createTenant();
    await setLimit(t, "companies", 1);
    await setLimit(t, "branches", 1);
    const owner = await ownerContext(t);
    const { companyId } = await saveCompany(db(), owner, companyData());
    await expectCode(saveCompany(db(), owner, companyData()), "LIMIT_REACHED", "errors.limits.companies");

    const branch = (code: string) => ({
      companyId,
      code,
      nameAr: "فرع",
      nameEn: `Branch ${code}`,
      timezone: null,
      address: { street: null, building: null, district: null, city: null, postalCode: null },
      workCalendarId: null,
    });
    const { branchId } = await saveBranch(db(), owner, branch("RUH"));
    await expectCode(saveBranch(db(), owner, branch("JED")), "LIMIT_REACHED", "errors.limits.branches");
    await setBranchActive(db(), owner, { id: branchId, active: false });
    await saveBranch(db(), owner, branch("JED"));
    await expectCode(setBranchActive(db(), owner, { id: branchId, active: true }), "LIMIT_REACHED");

    await setCompanyActive(db(), owner, { id: companyId, active: false });
    const { companyId: second } = await saveCompany(db(), owner, companyData());
    await expectCode(setCompanyActive(db(), owner, { id: companyId, active: true }), "LIMIT_REACHED");

    const usage = await asOwner(t, (tx) => measureUsage(tx, t.tenantId));
    expect(usage.companies).toBe(1);
    // Branches count while their company is active too: both are in the inactive company.
    expect(usage.branches).toBe(0);
    expect((await listCompanies(db(), owner)).map((c) => c.id)).toContain(second);
  });

  it("gives out employee numbers per company, consecutively and without gaps", async () => {
    const t = await createTenant();
    const owner = await ownerContext(t);
    const a = await saveCompany(db(), owner, companyData({ employeeNumberPrefix: "AA", employeeNumberPadding: 3 }));
    const b = await saveCompany(db(), owner, companyData({ employeeNumberPrefix: "BB", employeeNumberNext: 50 }));

    // A creation that rolls back gives its number back.
    await expect(
      asOwner(t, async (tx) => {
        await allocateEmployeeNumber(tx, t.tenantId, a.companyId);
        throw new Error("rolled back");
      }),
    ).rejects.toThrow("rolled back");

    const numbersA = await Promise.all(
      Array.from({ length: 8 }, () => asOwner(t, (tx) => allocateEmployeeNumber(tx, t.tenantId, a.companyId))),
    );
    const numbersB = await Promise.all(
      Array.from({ length: 3 }, () => asOwner(t, (tx) => allocateEmployeeNumber(tx, t.tenantId, b.companyId))),
    );
    expect(numbersA.sort()).toEqual(["AA001", "AA002", "AA003", "AA004", "AA005", "AA006", "AA007", "AA008"]);
    expect(numbersB.sort()).toEqual(["BB0050", "BB0051", "BB0052"]);

    // From the first number on, the format is fixed: in the DAL and in the database.
    const detail = await getCompany(db(), owner, a.companyId);
    expect(detail.employeeNumbersLocked).toBe(true);
    await expectCode(
      saveCompany(db(), owner, {
        ...companyData({ employeeNumberPrefix: "AZ" }),
        companyId: a.companyId,
        crNumber: detail.crNumber,
      }),
      "BUSINESS_RULE",
      "errors.company.numbersLocked",
    );
    await expect(
      asOwner(t, (tx) => tx.company.update({ where: { id: a.companyId }, data: { employeeNumberNext: 2 } })),
    ).rejects.toThrow();
  });
});

describe("company settings versions", () => {
  let t: TestTenant;
  let owner: TenantContext;
  let companyId: string;
  const at = (iso: string): TenantContext => ({ ...owner, now: () => new Date(`${iso}T09:00:00+03:00`) });

  beforeAll(async () => {
    t = await createTenant();
    owner = await ownerContext(t);
    ({ companyId } = await saveCompany(db(), owner, companyData()));
  });

  it("adds future versions, keeps history fixed and replaces a future version on the same date", async () => {
    const now = at("2027-03-10");
    const base = (await listSettingsVersions(db(), now, companyId, "attendance")).versions;
    expect(base).toHaveLength(1);
    expect(base[0]!.current).toBe(true);
    const settings = { ...(base[0]!.settings as Record<string, unknown>), graceMinutes: 15 };

    await expectCode(
      addSettingsVersion(db(), now, { companyId, area: "attendance", effectiveFrom: "2027-03-09", settings }),
      "BUSINESS_RULE",
      "errors.settings.pastDate",
    );
    const future = await addSettingsVersion(db(), now, {
      companyId,
      area: "attendance",
      effectiveFrom: "2027-04-01",
      settings,
    });
    // Same date again, still in the future: replaces it.
    await addSettingsVersion(db(), now, {
      companyId,
      area: "attendance",
      effectiveFrom: "2027-04-01",
      settings: { ...settings, graceMinutes: 20 },
    });
    let list = (await listSettingsVersions(db(), now, companyId, "attendance")).versions;
    expect(list).toHaveLength(2);
    expect(list[0]!.future).toBe(true);
    expect(list[0]!.settings.graceMinutes).toBe(20);
    await expectCode(deleteSettingsVersion(db(), now, future.versionId), "NOT_FOUND");

    // Once it starts it is history: the DAL refuses, and so does the database.
    const later = at("2027-04-02");
    list = (await listSettingsVersions(db(), later, companyId, "attendance")).versions;
    expect(list[0]!.current).toBe(true);
    await expectCode(deleteSettingsVersion(db(), later, list[0]!.id), "BUSINESS_RULE", "errors.settings.inEffect");
    await expect(asOwner(t, (tx) => tx.companySettingVersion.delete({ where: { id: base[0]!.id } }))).rejects.toThrow();
    await expect(
      asOwner(t, (tx) => tx.companySettingVersion.update({ where: { id: list[0]!.id }, data: { settings: {} } })),
    ).rejects.toThrow();
  });

  it("validates each area's document and refuses areas outside the plan", async () => {
    await expectCode(
      addSettingsVersion(db(), owner, {
        companyId,
        area: "payroll",
        effectiveFrom: "2099-01-01",
        settings: { deductionCapPercent: 500 },
      }),
      "VALIDATION",
    );
    await setFeature(t, "payroll", false);
    const restricted = await ownerContext(t);
    await expectCode(listSettingsVersions(db(), restricted, companyId, "payroll"), "FEATURE_DISABLED");
    // The general area belongs to the organization module and stays.
    await listSettingsVersions(db(), restricted, companyId, "general");
    await setFeature(t, "payroll", true);
  });
});

describe("departments (MODULES C)", () => {
  it("refuses cycles, in the DAL and in the database, and deactivates bottom-up", async () => {
    const t = await createTenant();
    const owner = await ownerContext(t);
    const { companyId } = await saveCompany(db(), owner, companyData());
    const a = await saveDepartment(db(), owner, dept(companyId, "A"));
    const b = await saveDepartment(db(), owner, dept(companyId, "B", a.departmentId));
    const c = await saveDepartment(db(), owner, dept(companyId, "C", b.departmentId));

    await expectCode(
      moveDepartment(db(), owner, { departmentId: a.departmentId, parentId: c.departmentId }),
      "BUSINESS_RULE",
      "errors.department.cycle",
    );
    await expect(
      asOwner(t, (tx) => tx.department.update({ where: { id: a.departmentId }, data: { parentId: c.departmentId } })),
    ).rejects.toThrow();
    await expectCode(saveDepartment(db(), owner, dept(companyId, "A")), "BUSINESS_RULE", "errors.org.codeTaken");

    // Moving C to the top keeps its own subtree.
    await moveDepartment(db(), owner, { departmentId: c.departmentId, parentId: null });
    await moveDepartment(db(), owner, { departmentId: c.departmentId, parentId: b.departmentId });

    await expectCode(
      setDepartmentActive(db(), owner, { id: a.departmentId, active: false }),
      "BUSINESS_RULE",
      "errors.department.hasActive",
    );
    await setDepartmentActive(db(), owner, { id: c.departmentId, active: false });
    await setDepartmentActive(db(), owner, { id: b.departmentId, active: false });
    await expectCode(
      setDepartmentActive(db(), owner, { id: c.departmentId, active: true }),
      "BUSINESS_RULE",
      "errors.department.parentInactive",
    );
    const tree = await listDepartments(db(), owner, companyId);
    expect(tree.find((d) => d.id === c.departmentId)!.parentId).toBe(b.departmentId);
  });

  it("keeps positions to designations of the same company", async () => {
    const t = await createTenant();
    const owner = await ownerContext(t);
    const one = await saveCompany(db(), owner, companyData());
    const two = await saveCompany(db(), owner, companyData());
    const d = await saveDepartment(db(), owner, dept(one.companyId, "OPS"));
    const foreignTitle = await saveDesignation(db(), owner, {
      companyId: two.companyId,
      code: "ENG",
      nameAr: "مهندس",
      nameEn: "Engineer",
    });
    await expectCode(
      savePosition(db(), owner, {
        companyId: one.companyId,
        departmentId: d.departmentId,
        designationId: foreignTitle.id,
        gradeId: null,
        code: "P1",
        nameAr: "وظيفة",
        nameEn: "Position",
        headcount: 1,
      }),
      "NOT_FOUND",
    );
  });
});

describe("scoped roles (PERMISSIONS §1, §7)", () => {
  let t: TestTenant;
  let owner: TenantContext;
  let one: string;
  let two: string;
  let deptA: string;
  let deptB: string;

  beforeAll(async () => {
    t = await createTenant();
    owner = await ownerContext(t);
    one = (await saveCompany(db(), owner, companyData())).companyId;
    two = (await saveCompany(db(), owner, companyData())).companyId;
    deptA = (await saveDepartment(db(), owner, dept(one, "A"))).departmentId;
    deptB = (await saveDepartment(db(), owner, dept(one, "B", deptA))).departmentId;
  });

  async function scopedAdmin(scope: Parameters<typeof assignRole>[2]["scope"]) {
    const m = await addMember(t, ["employee"]);
    await assignRole(db(), owner, {
      membershipId: m.membershipId,
      roleId: t.roles.hr_admin,
      scope,
      includeSensitive: false,
    });
    return contextFor(m.userId, t.slug);
  }

  it("limits a company-scoped admin to that company", async () => {
    const ctx = await scopedAdmin({ type: "company", companyId: one });
    expect((await listCompanies(db(), ctx)).map((c) => c.id)).toEqual([one]);
    expect((await companyOptions(db(), ctx)).map((c) => c.id)).toEqual([one, two]); // role.assign sees all
    await saveDepartment(db(), ctx, dept(one, "C"));
    await expectCode(saveDepartment(db(), ctx, dept(two, "X")), "NOT_FOUND");
    await expectCode(getCompany(db(), ctx, two), "NOT_FOUND");
    // Creating a company needs the permission tenant-wide.
    await expectCode(saveCompany(db(), ctx, companyData()), "NOT_FOUND");
    // No escalation: it may grant within its company, not elsewhere or tenant-wide.
    const m = await addMember(t, ["employee"]);
    const grant = (scope: Parameters<typeof assignRole>[2]["scope"]) =>
      assignRole(db(), ctx, {
        membershipId: m.membershipId,
        roleId: t.roles.hr_officer,
        scope,
        includeSensitive: false,
      });
    await grant({ type: "company", companyId: one });
    await expectCode(grant({ type: "company", companyId: two }), "FORBIDDEN", "errors.roles.escalation");
    await expectCode(grant({ type: "tenant" }), "FORBIDDEN", "errors.roles.escalation");
    await grant({ type: "department", departmentId: deptB });
  });

  it("limits a department-scoped admin to its subtree", async () => {
    const ctx = await scopedAdmin({ type: "department", departmentId: deptA });
    const visible = (await listDepartments(db(), ctx, one)).map((d) => d.id).sort();
    expect(visible).toEqual(expect.arrayContaining([deptA, deptB]));
    await saveDepartment(db(), ctx, dept(one, "B1", deptB));
    await expectCode(saveDepartment(db(), ctx, dept(one, "TOP")), "NOT_FOUND");
    await expectCode(listCalendars(db(), ctx, one), "NOT_FOUND");

    const narrow = await scopedAdmin({ type: "department", departmentId: deptB });
    expect((await listDepartments(db(), narrow, one)).map((d) => d.id)).not.toContain(deptA);
    await expectCode(moveDepartment(db(), narrow, { departmentId: deptB, parentId: null }), "NOT_FOUND");
  });

  it("refuses scopes that don't exist, are inactive, or give the owner role a narrower reach", async () => {
    const m = await addMember(t, ["employee"]);
    const other = await createTenant();
    const foreign = (await saveCompany(db(), await ownerContext(other), companyData())).companyId;
    const grant = (roleId: string, scope: Parameters<typeof assignRole>[2]["scope"]) =>
      assignRole(db(), owner, { membershipId: m.membershipId, roleId, scope, includeSensitive: false });
    await expectCode(grant(t.roles.hr_officer, { type: "company", companyId: foreign }), "NOT_FOUND");
    const inactive = (await saveCompany(db(), owner, companyData())).companyId;
    await setCompanyActive(db(), owner, { id: inactive, active: false });
    await expectCode(grant(t.roles.hr_officer, { type: "company", companyId: inactive }), "NOT_FOUND");
    await expectCode(
      grant(t.roles.account_owner, { type: "company", companyId: one }),
      "BUSINESS_RULE",
      "errors.roles.ownerTenantWide",
    );
    // Invitations carry the scope through to acceptance.
    await inviteMember(
      db(),
      owner,
      {
        email: "scoped-invitee@example.com",
        roleGrants: [
          { roleId: t.roles.hr_officer, scope: { type: "branch", branchId: foreign }, includeSensitive: false },
        ],
      },
      APP_URL,
    ).then(
      () => expect.fail("a foreign branch must not be grantable"),
      (e: { code?: string }) => expect(e.code).toBe("NOT_FOUND"),
    );
  });
});

describe("work calendars and holidays", () => {
  it("keeps one default calendar per company", async () => {
    const t = await createTenant();
    const owner = await ownerContext(t);
    const { companyId } = await saveCompany(db(), owner, companyData());
    const [main] = (await listCalendars(db(), owner, companyId)).calendars;
    const ramadan = await saveCalendar(db(), owner, {
      companyId,
      nameAr: "رمضان",
      nameEn: "Ramadan",
      workWeekOverride: [0, 1, 2, 3, 4, 6],
      isDefault: true,
    });
    const { calendars } = await listCalendars(db(), owner, companyId);
    expect(calendars.filter((c) => c.isDefault).map((c) => c.id)).toEqual([ramadan.workCalendarId]);
    await expectCode(
      saveCalendar(db(), owner, {
        workCalendarId: ramadan.workCalendarId,
        companyId,
        nameAr: "رمضان",
        nameEn: "Ramadan",
        workWeekOverride: null,
        isDefault: false,
      }),
      "BUSINESS_RULE",
      "errors.calendar.needsDefault",
    );
    await expectCode(
      setCalendarActive(db(), owner, { id: ramadan.workCalendarId, active: false }),
      "BUSINESS_RULE",
      "errors.calendar.isDefault",
    );
    await setCalendarActive(db(), owner, { id: main!.id, active: false });
  });

  it("refuses overlapping holidays and imports the reviewed Saudi preset once", async () => {
    const t = await createTenant();
    const owner = await ownerContext(t);
    const { companyId } = await saveCompany(db(), owner, companyData());
    const [cal] = (await listCalendars(db(), owner, companyId)).calendars;
    const workCalendarId = cal!.id;

    await saveHoliday(db(), owner, {
      workCalendarId,
      dateFrom: "2026-02-22",
      dateTo: "2026-02-22",
      nameAr: "يوم خاص",
      nameEn: "Company day",
      kind: "company",
    });
    await expectCode(
      saveHoliday(db(), owner, {
        workCalendarId,
        dateFrom: "2026-02-21",
        dateTo: "2026-02-23",
        nameAr: "تداخل",
        nameEn: "Overlap",
        kind: "company",
      }),
      "BUSINESS_RULE",
      "errors.holiday.overlap",
    );

    const proposal = await proposeHolidayPreset(db(), owner, { workCalendarId, year: 2026 });
    expect(proposal.map((p) => p.presetCode).sort()).toEqual([
      "sa.eid_al_adha",
      "sa.eid_al_fitr",
      "sa.founding_day",
      "sa.national_day",
    ]);
    expect(proposal.find((p) => p.presetCode === "sa.founding_day")!.clashesWith?.nameEn).toBe("Company day");
    const reviewed = proposal.filter((p) => p.presetCode !== "sa.founding_day");
    await expectCode(
      saveHolidayPreset(db(), owner, { workCalendarId, year: 2026, holidays: proposal }),
      "BUSINESS_RULE",
      "errors.holiday.overlap",
    );
    expect(await saveHolidayPreset(db(), owner, { workCalendarId, year: 2026, holidays: reviewed })).toEqual({
      added: 3,
      skipped: 0,
    });
    expect(await saveHolidayPreset(db(), owner, { workCalendarId, year: 2026, holidays: reviewed })).toEqual({
      added: 0,
      skipped: 3,
    });
    const again = await proposeHolidayPreset(db(), owner, { workCalendarId, year: 2026 });
    expect(again.filter((p) => p.imported)).toHaveLength(3);
    expect((await getCalendar(db(), owner, workCalendarId, 2026)).holidays).toHaveLength(4);
    // The exclusion constraint backs up the check.
    await expect(
      asOwner(t, (tx) =>
        tx.holiday.create({
          data: {
            tenantId: t.tenantId,
            workCalendarId,
            dateFrom: new Date("2026-09-22T00:00:00Z"),
            dateTo: new Date("2026-09-24T00:00:00Z"),
            nameAr: "تداخل",
            nameEn: "Overlap",
            kind: "company",
          },
        }),
      ),
    ).rejects.toThrow();
  });
});

describe("QR stations", () => {
  it("seals the station secret and stores only a hash of the one-time device credential", async () => {
    const t = await createTenant();
    const owner = await ownerContext(t);
    const { companyId } = await saveCompany(db(), owner, companyData());
    const { branchId } = await saveBranch(db(), owner, {
      companyId,
      code: "HQ",
      nameAr: "المقر",
      nameEn: "Head office",
      timezone: null,
      address: { street: null, building: null, district: null, city: null, postalCode: null },
      workCalendarId: null,
    });
    const { qrStationId } = await saveQrStation(db(), owner, { branchId, name: "Gate", rotationSeconds: 30 });
    const row = () => asOwner(t, (tx) => tx.qrStation.findUniqueOrThrow({ where: { id: qrStationId } }));
    const sealed = (await row()).secretEnc;
    expect(sealed.startsWith("v1.")).toBe(true);
    expect(openSecret(sealed, `qr_station:${qrStationId}:secret`)).toHaveLength(43);
    expect(() => openSecret(sealed, `qr_station:${branchId}:secret`)).toThrow();

    const { credential } = await pairKiosk(db(), owner, qrStationId);
    expect(credential.startsWith("dmk_")).toBe(true);
    expect((await row()).deviceCredentialHash).toBe(createHash("sha256").update(credential).digest("hex"));
    const replaced = await pairKiosk(db(), owner, qrStationId);
    expect(replaced.credential).not.toBe(credential);
    const view = await getBranch(db(), owner, branchId);
    expect(view.qrStations[0]).toMatchObject({ paired: true });
    expect(JSON.stringify(view)).not.toContain((await row()).deviceCredentialHash!);
    await unpairKiosk(db(), owner, qrStationId);
    expect((await row()).deviceCredentialHash).toBeNull();

    await pairKiosk(db(), owner, qrStationId);
    await setBranchActive(db(), owner, { id: branchId, active: false });
    expect((await row()).deviceCredentialHash).toBeNull();
  });
});

describe("company logo (D44)", () => {
  // A 1×1 PNG and the first bytes of a JPEG.
  const PNG = Buffer.from(
    "89504e470d0a1a0a0000000d4948445200000001000000010806000000" +
      "1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082",
    "hex",
  );
  const JPEG = Buffer.concat([Buffer.from("ffd8ffe000104a464946", "hex"), Buffer.alloc(60)]);

  let storageUp = false;
  beforeAll(async () => {
    try {
      await storage().head("t/00000000-0000-0000-0000-000000000000/logos/00000000-0000-0000-0000-000000000000");
      storageUp = true;
    } catch {
      storageUp = false;
    }
  });

  it("refuses an upload beyond the storage limit", async () => {
    const t = await createTenant();
    await setLimit(t, "storage_gb", 0);
    const owner = await ownerContext(t);
    const { companyId } = await saveCompany(db(), owner, companyData());
    await expectCode(
      requestLogoUpload(db(), owner, { companyId, fileName: "logo.png", contentType: "image/png", size: 100 }),
      "LIMIT_REACHED",
      "errors.limits.storage",
    );
  });

  it("checks the uploaded bytes before the logo is used", async (ctx) => {
    if (!storageUp) ctx.skip();
    const t = await createTenant();
    const owner = await ownerContext(t);
    const { companyId } = await saveCompany(db(), owner, companyData());

    const upload = async (bytes: Buffer, contentType: "image/png" | "image/jpeg") => {
      const { fileId, uploadUrl } = await requestLogoUpload(db(), owner, {
        companyId,
        fileName: "logo",
        contentType,
        size: bytes.length,
      });
      const res = await fetch(uploadUrl, {
        method: "PUT",
        body: new Uint8Array(bytes),
        headers: { "content-type": contentType },
      });
      expect(res.ok).toBe(true);
      return fileId;
    };

    // Declared PNG, but the bytes are a JPEG: discarded.
    const fake = await upload(JPEG, "image/png");
    await expectCode(
      confirmLogo(db(), owner, { companyId, fileId: fake }),
      "BUSINESS_RULE",
      "errors.files.typeMismatch",
    );
    const rejected = await asOwner(t, (tx) => tx.fileObject.findUniqueOrThrow({ where: { id: fake } }));
    expect(rejected.state).toBe("deleted");

    const real = await upload(PNG, "image/png");
    await confirmLogo(db(), owner, { companyId, fileId: real });
    const company = await getCompany(db(), owner, companyId);
    expect(company.logo?.fileId).toBe(real);
    const shown = await fetch(company.logo!.url);
    expect(shown.headers.get("content-type")).toBe("image/png");

    const usage = await asOwner(t, (tx) => measureUsage(tx, t.tenantId));
    expect(usage.storageBytes).toBe(PNG.length);
  });
});
