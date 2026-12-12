import "server-only";
import type { DbClient, Tx } from "@dmhr/database";
import { hasPermission, type PermissionCode } from "@dmhr/permissions";
import ExcelJS from "exceljs";
import { audit } from "../audit";
import { type TenantContext, inTenant, requirePermission } from "../context";
import { DomainError } from "../result";

/**
 * Data export (MODULES A; Q12: a cancelled workspace keeps a read-only export for 90 days).
 * Each dataset needs `tenant.data.export` plus the permission that guards it in the app, so an
 * export never shows more than its holder could read on the page (master prompt: sensitive
 * data only to authorized users). Modules register their datasets here as they arrive.
 */

type Column = { key: string; header: string; width?: number };
type Dataset = {
  /** Beyond tenant.data.export. Checked even for suspended or cancelled workspaces. */
  requires: PermissionCode[];
  columns: (lang: "ar" | "en") => Column[];
  rows: (tx: Tx, ctx: TenantContext, lang: "ar" | "en") => Promise<Record<string, unknown>[]>;
};

/** The most rows one export holds: the newest first. */
export const EXPORT_MAX_ROWS = 50_000;

const H = {
  en: {
    name: "Name",
    email: "Email",
    status: "Status",
    roles: "Roles",
    joined: "Joined",
    number: "Number",
    kind: "Type",
    issued: "Issued",
    subtotal: "Subtotal (SAR)",
    vat: "VAT (SAR)",
    total: "Total (SAR)",
    zatca: "ZATCA",
    when: "When",
    actorType: "Actor type",
    actor: "Actor",
    action: "Action",
    entityType: "Entity",
    entityId: "Entity ID",
    changes: "Changes",
    ip: "IP address",
  },
  ar: {
    name: "الاسم",
    email: "البريد الإلكتروني",
    status: "الحالة",
    roles: "الأدوار",
    joined: "تاريخ الانضمام",
    number: "الرقم",
    kind: "النوع",
    issued: "تاريخ الإصدار",
    subtotal: "المبلغ قبل الضريبة (ريال)",
    vat: "ضريبة القيمة المضافة (ريال)",
    total: "الإجمالي (ريال)",
    zatca: "هيئة الزكاة والضريبة والجمارك",
    when: "الوقت",
    actorType: "نوع المنفّذ",
    actor: "المنفّذ",
    action: "الإجراء",
    entityType: "السجل",
    entityId: "معرّف السجل",
    changes: "التغييرات",
    ip: "عنوان IP",
  },
} as const;

const cols = (lang: "ar" | "en", spec: [key: keyof (typeof H)["en"], width?: number][]): Column[] =>
  spec.map(([key, width]) => ({ key, header: H[lang][key], width }));

export const DATASETS = {
  members: {
    requires: ["user.view"],
    columns: (lang) =>
      cols(lang, [
        ["name", 28],
        ["email", 32],
        ["status", 14],
        ["roles", 40],
        ["joined", 20],
      ]),
    rows: async (tx, ctx, lang) => {
      const members = await tx.tenantMembership.findMany({
        where: { tenantId: ctx.tenantId, isSupportGrant: false },
        orderBy: { createdAt: "asc" },
        take: EXPORT_MAX_ROWS,
        include: { user: { select: { name: true, email: true } }, roles: { include: { role: true } } },
      });
      return members.map((m) => ({
        name: m.user.name,
        email: m.user.email,
        status: m.status,
        roles: m.roles.map((r) => (lang === "ar" ? r.role.nameAr : r.role.nameEn)).join(", "),
        joined: m.createdAt,
      }));
    },
  },
  invoices: {
    requires: ["tenant.billing.manage"],
    columns: (lang) =>
      cols(lang, [
        ["number", 16],
        ["kind", 14],
        ["issued", 20],
        ["subtotal", 16],
        ["vat", 16],
        ["total", 16],
        ["status", 12],
        ["zatca", 12],
      ]),
    rows: async (tx, ctx) => {
      const invoices = await tx.invoice.findMany({
        where: { tenantId: ctx.tenantId, status: { not: "draft" } },
        orderBy: { issuedAt: "desc" },
        take: EXPORT_MAX_ROWS,
      });
      // Amounts as text: exact decimals, never a float in the file.
      return invoices.map((i) => ({
        number: i.number,
        kind: i.kind,
        issued: i.issuedAt,
        subtotal: i.subtotal.toFixed(2),
        vat: i.vatAmount.toFixed(2),
        total: i.total.toFixed(2),
        status: i.status,
        zatca: i.zatcaStatus,
      }));
    },
  },
  audit_log: {
    // The audit log is a sensitive group (PERMISSIONS §3): entries hold before and after values.
    requires: ["audit.view"],
    columns: (lang) =>
      cols(lang, [
        ["when", 20],
        ["actorType", 12],
        ["actor", 24],
        ["action", 28],
        ["entityType", 18],
        ["entityId", 38],
        ["changes", 60],
        ["ip", 16],
      ]),
    rows: async (tx, ctx) => {
      const rows = await tx.auditLog.findMany({
        where: { tenantId: ctx.tenantId },
        orderBy: { occurredAt: "desc" },
        take: EXPORT_MAX_ROWS,
      });
      const ids = [...new Set(rows.map((r) => r.actorUserId).filter((v): v is string => v !== null))];
      const names = new Map(
        (ids.length
          ? await tx.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })
          : []
        ).map((u) => [u.id, u.name]),
      );
      return rows.map((r) => ({
        when: r.occurredAt,
        actorType: r.actorType,
        actor: r.actorUserId ? (names.get(r.actorUserId) ?? "") : "",
        action: r.action,
        entityType: r.entityType,
        entityId: r.entityId ?? "",
        changes: r.changes ? JSON.stringify(r.changes) : "",
        ip: r.ip ?? "",
      }));
    },
  },
} satisfies Record<string, Dataset>;

export type DatasetCode = keyof typeof DATASETS;
export const DATASET_CODES = Object.keys(DATASETS) as DatasetCode[];

export function isDatasetCode(value: string): value is DatasetCode {
  return Object.hasOwn(DATASETS, value);
}

function mayExport(ctx: TenantContext, code: DatasetCode): boolean {
  return (DATASETS[code].requires as PermissionCode[]).every((p) => hasPermission(ctx.access, p));
}

/** The datasets this member may export, for the export page. */
export function exportableDatasets(ctx: TenantContext): DatasetCode[] {
  requirePermission(ctx, "tenant.data.export");
  return DATASET_CODES.filter((c) => mayExport(ctx, c));
}

/** Riyadh is UTC+3 all year (no daylight saving): Excel dates have no zone, so they're written as Riyadh time. */
const RIYADH_OFFSET_MS = 3 * 3_600_000;

/** Cells that start like a formula are kept as text (formula injection); dates in Riyadh time. */
export function safeCell(v: unknown): unknown {
  if (v instanceof Date) return new Date(v.getTime() + RIYADH_OFFSET_MS);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(v)) return `'${v}`;
  return v;
}

/** Builds the workbook and records the export in the audit log. */
export async function exportDataset(
  db: DbClient,
  ctx: TenantContext,
  code: DatasetCode,
  lang: "ar" | "en",
): Promise<{ filename: string; body: Buffer }> {
  requirePermission(ctx, "tenant.data.export");
  if (!mayExport(ctx, code)) throw new DomainError("FORBIDDEN");
  const ds = DATASETS[code] as Dataset;
  const rows = await inTenant(db, ctx, async (tx) => {
    const data = await ds.rows(tx, ctx, lang);
    await audit(tx, ctx, {
      action: "data.export",
      entityType: "tenant",
      entityId: ctx.tenantId,
      changes: { dataset: code, rows: data.length },
    });
    return data;
  });

  const wb = new ExcelJS.Workbook();
  wb.creator = "Dm HR";
  wb.created = ctx.now();
  const ws = wb.addWorksheet(code, { views: [{ rightToLeft: lang === "ar", state: "frozen", ySplit: 1 }] });
  ws.columns = ds.columns(lang).map((c) => ({ header: c.header, key: c.key, width: c.width ?? 18 }));
  ws.getRow(1).font = { bold: true };
  for (const row of rows) {
    ws.addRow(Object.fromEntries(Object.entries(row).map(([k, v]) => [k, safeCell(v)])));
  }
  for (const col of ws.columns) {
    if (["joined", "issued", "when"].includes(String(col.key))) col.numFmt = "yyyy-mm-dd hh:mm";
  }
  const body = Buffer.from(await wb.xlsx.writeBuffer());
  const date = ctx.now().toISOString().slice(0, 10);
  return { filename: `${ctx.tenantSlug}-${code}-${date}.xlsx`, body };
}
