import "server-only";
import type { Prisma, Tx } from "@dmhr/database";
import { HR_REQUEST_PRESETS } from "@dmhr/validation";
import type { TenantContext } from "../../context";

/**
 * A new company's request types: the presets (D66). Kept apart from `hr-requests.ts`, which
 * registers a workflow subject, so creating a company doesn't load the workflow engine early
 * (an import cycle through `workflow.ts`).
 */
export async function seedHrRequestTypes(tx: Tx, ctx: TenantContext, companyId: string): Promise<void> {
  await tx.hrRequestType.createMany({
    data: HR_REQUEST_PRESETS.map((p) => ({
      tenantId: ctx.tenantId,
      companyId,
      code: p.code,
      nameAr: p.nameAr,
      nameEn: p.nameEn,
      formSchema: p.formSchema as Prisma.InputJsonValue,
      requiresResponseFile: p.requiresResponseFile,
      presetCode: p.code,
      createdBy: ctx.userId,
    })),
    skipDuplicates: true,
  });
}
