import { effectiveFeatures, effectiveLimits, type Limits } from "@dmhr/business-logic";
import type { SubscriptionStatus, Tx } from "@dmhr/database";
import { type FeatureCode, isFeatureCode } from "@dmhr/permissions";

export type Entitlements = {
  planCode: string;
  planVersionId: string;
  status: SubscriptionStatus;
  features: ReadonlySet<FeatureCode>;
  limits: Limits;
};

/**
 * A tenant's effective features and limits (ARCHITECTURE §6.3): the subscribed plan version's
 * defaults plus super-admin overrides. A trial runs on the trial plan (every feature, D11).
 * Works under RLS (app role, tenant set) and on the platform role.
 */
export async function loadEntitlements(tx: Tx, tenantId: string): Promise<Entitlements | null> {
  const sub = await tx.subscription.findUnique({
    where: { tenantId },
    select: {
      status: true,
      planVersion: {
        select: {
          id: true,
          plan: { select: { code: true } },
          features: { select: { featureCode: true } },
          limits: { select: { limitCode: true, value: true } },
        },
      },
    },
  });
  if (!sub) return null;
  // Sequential: one transaction is one connection, which runs one query at a time.
  const featureOverrides = await tx.tenantFeatureOverride.findMany({
    where: { tenantId },
    select: { featureCode: true, enabled: true },
  });
  const limitOverrides = await tx.tenantLimitOverride.findMany({
    where: { tenantId },
    select: { limitCode: true, value: true },
  });
  const features = effectiveFeatures(
    sub.planVersion.features.map((f) => f.featureCode),
    featureOverrides.map((o) => ({ code: o.featureCode, value: o.enabled })),
  );
  return {
    planCode: sub.planVersion.plan.code,
    planVersionId: sub.planVersion.id,
    status: sub.status,
    features: new Set([...features].filter(isFeatureCode)),
    limits: effectiveLimits(
      sub.planVersion.limits.map((l) => ({ code: l.limitCode, value: l.value })),
      limitOverrides.map((o) => ({ code: o.limitCode, value: o.value })),
    ),
  };
}

/** The trial plan's published version, for new workspaces (D33). */
export async function trialPlanVersionId(tx: Tx): Promise<string> {
  const version = await tx.planVersion.findFirst({
    where: { plan: { isTrialPlan: true }, publishedAt: { not: null } },
    orderBy: { version: "desc" },
    select: { id: true },
  });
  if (!version) throw new Error("No published trial plan: run the Phase 6 migration seed");
  return version.id;
}
