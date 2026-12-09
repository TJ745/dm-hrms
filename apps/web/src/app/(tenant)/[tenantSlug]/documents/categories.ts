import "server-only";
import { type TenantContext, allows } from "@/server/context";
import type { DocumentCategoryView } from "@/server/dal/documents";
import type { CategoryChoice } from "./document-controls";

/**
 * Active categories for an owner type that this member could upload to: a sensitive category
 * needs its permission somewhere. The server checks each upload at the owner's position.
 */
export function categoryChoices(
  ctx: TenantContext,
  categories: DocumentCategoryView[],
  ownerType: "employee" | "company",
): CategoryChoice[] {
  return categories
    .filter((c) => c.active && c.appliesTo === ownerType)
    .filter(
      (c) =>
        c.sensitivity === "normal" ||
        allows(ctx, c.sensitivity === "identity" ? "document.identity.view" : "document.confidential.view"),
    )
    .map((c) => ({
      id: c.id,
      nameAr: c.nameAr,
      nameEn: c.nameEn,
      tracksExpiry: c.tracksExpiry,
      sensitivity: c.sensitivity,
    }));
}
