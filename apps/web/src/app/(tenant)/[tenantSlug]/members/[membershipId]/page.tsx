import { Badge } from "@dmhr/ui/components/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@dmhr/ui/components/card";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { uuid } from "@dmhr/validation";
import { DateTime } from "@/components/dates";
import { PageHeader } from "@/components/page-header";
import { allows } from "@/server/context";
import { getMember } from "@/server/dal/members";
import { scopeOptions } from "@/server/dal/organization/options";
import { listRoles } from "@/server/dal/roles";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import {
  assignRoleAction,
  deactivateMemberAction,
  reactivateMemberAction,
  removeRoleAssignmentAction,
  revokeMemberSessionsAction,
} from "../actions";
import { scopeChoices } from "../scope-choices";
import { AssignRoleForm, MemberActions, RemoveRoleButton } from "./member-controls";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("members"))("detailTitle") };
}

const STATUS_VARIANT = { active: "success", invited: "info", deactivated: "neutral" } as const;

export default async function MemberPage({ params }: PageProps<"/[tenantSlug]/members/[membershipId]">) {
  const { tenantSlug, membershipId } = await params;
  if (!uuid.safeParse(membershipId).success) notFound();
  const ctx = await getTenantContext(tenantSlug);
  const member = await pageRead(getMember(appDb(), ctx, membershipId));
  const t = await getTranslations("members");
  const ar = (await getLocale()) === "ar";
  const canAssign = allows(ctx, "role.assign") && member.status === "active";
  const canManage = allows(ctx, "user.manage") && member.membershipId !== ctx.membershipId;
  const roles = canAssign ? await listRoles(appDb(), ctx) : [];
  const places = canAssign ? await scopeOptions(appDb(), ctx) : null;
  const slug = ctx.tenantSlug;
  const held = new Set(member.roles.map((r) => r.roleId));

  return (
    <>
      <Link className="text-primary underline-offset-4 hover:underline" href={`/${slug}/members`}>
        {t("back")}
      </Link>
      <PageHeader
        title={member.name}
        description={<bdi>{member.email}</bdi>}
        actions={
          canManage ? (
            <MemberActions
              status={member.status}
              name={member.name}
              deactivate={deactivateMemberAction.bind(null, slug, member.membershipId)}
              reactivate={reactivateMemberAction.bind(null, slug, member.membershipId)}
              revokeSessions={revokeMemberSessionsAction.bind(null, slug, member.membershipId)}
            />
          ) : null
        }
      />
      <div className="flex flex-wrap gap-2">
        <Badge variant={STATUS_VARIANT[member.status]}>{t(`statuses.${member.status}`)}</Badge>
        {member.isOwner ? <Badge variant="default">{t("owner")}</Badge> : null}
        <span className="text-muted-foreground">
          {t("joinedOn")} <DateTime value={member.joinedAt} withTime={false} />
        </span>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>{t("rolesHeading")}</h2>
          </CardTitle>
          <CardDescription>{t("rolesDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {member.roles.length === 0 ? <p className="text-muted-foreground">{t("noRoles")}</p> : null}
          <ul className="flex flex-col divide-y rounded-lg border">
            {member.roles.map((r) => (
              <li key={r.assignmentId} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <span className="flex flex-col">
                  <span className="font-medium">{ar ? r.nameAr : r.nameEn}</span>
                  <span className="text-caption text-muted-foreground">
                    {r.scopeName
                      ? t("scopeOf", {
                          scope: t(`scopes.${r.scope.type}`),
                          name: ar ? r.scopeName.nameAr : r.scopeName.nameEn,
                        })
                      : t(`scopes.${r.scope.type}`)}
                    {r.scopeName && !r.scopeName.active ? ` · ${t("scopeInactive")}` : ""}
                    {r.includeSensitive ? ` · ${t("withSensitive")}` : ""}
                  </span>
                </span>
                {allows(ctx, "role.assign") ? (
                  <RemoveRoleButton
                    action={removeRoleAssignmentAction.bind(null, slug, r.assignmentId)}
                    role={ar ? r.nameAr : r.nameEn}
                    name={member.name}
                  />
                ) : null}
              </li>
            ))}
          </ul>
          {canAssign ? (
            <AssignRoleForm
              action={assignRoleAction.bind(null, slug, member.membershipId)}
              roles={roles
                .filter((r) => !r.isOwnerRole || (ctx.isOwner && !held.has(r.id)))
                .map((r) => ({ id: r.id, name: ar ? r.nameAr : r.nameEn, sensitiveOptIn: r.sensitiveOptIn }))}
              scopes={places ? scopeChoices(places, ar, t("scopes.tenant")) : []}
            />
          ) : null}
        </CardContent>
      </Card>
    </>
  );
}
