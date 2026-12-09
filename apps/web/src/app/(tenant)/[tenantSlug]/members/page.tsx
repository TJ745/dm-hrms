import { Badge } from "@dmhr/ui/components/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { DateTime } from "@/components/dates";
import { EmptyState, PageHeader } from "@/components/page-header";
import { allows } from "@/server/context";
import { listMembers, listOpenInvitations } from "@/server/dal/members";
import { scopeOptions } from "@/server/dal/organization/options";
import { listRoles } from "@/server/dal/roles";
import { appDb } from "@/server/db";
import { getTenantContext } from "@/server/tenant-context";
import { resendInvitationAction, revokeInvitationAction } from "./actions";
import { InvitationActions } from "./invitation-actions";
import { InviteDialog } from "./invite-dialog";
import { scopeChoices } from "./scope-choices";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("members"))("title") };
}

const STATUS_VARIANT = { active: "success", invited: "info", deactivated: "neutral" } as const;

/** Members and invitations (MODULES D). */
export default async function MembersPage({ params }: PageProps<"/[tenantSlug]/members">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  const t = await getTranslations("members");
  const ar = (await getLocale()) === "ar";
  const canInvite = allows(ctx, "user.invite") && allows(ctx, "role.assign");
  const [members, invitations, roles, places] = await Promise.all([
    listMembers(appDb(), ctx),
    listOpenInvitations(appDb(), ctx),
    canInvite ? listRoles(appDb(), ctx) : Promise.resolve([]),
    canInvite ? scopeOptions(appDb(), ctx) : Promise.resolve(null),
  ]);
  const base = `/${ctx.tenantSlug}/members`;

  return (
    <>
      <PageHeader
        title={t("title")}
        description={t("description")}
        actions={
          canInvite ? (
            <InviteDialog
              slug={ctx.tenantSlug}
              roles={roles
                .filter((r) => !r.isOwnerRole || ctx.isOwner)
                .map((r) => ({ id: r.id, name: ar ? r.nameAr : r.nameEn, sensitiveOptIn: r.sensitiveOptIn }))}
              scopes={places ? scopeChoices(places, ar, t("scopes.tenant")) : []}
            />
          ) : null
        }
      />

      <section aria-labelledby="members-h" className="flex flex-col gap-3">
        <h2 id="members-h" className="text-h3 font-semibold">
          {t("membersHeading", { count: members.length })}
        </h2>
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("name")}</TableHead>
                <TableHead>{t("email")}</TableHead>
                <TableHead>{t("roles")}</TableHead>
                <TableHead>{t("status")}</TableHead>
                <TableHead>{t("joined")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {members.map((m) => (
                <TableRow key={m.membershipId}>
                  <TableCell>
                    <Link
                      className="font-medium text-primary underline-offset-4 hover:underline"
                      href={`${base}/${m.membershipId}`}
                    >
                      {m.name}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <bdi>{m.email}</bdi>
                  </TableCell>
                  <TableCell>{m.roles.map((r) => (ar ? r.nameAr : r.nameEn)).join(ar ? "، " : ", ")}</TableCell>
                  <TableCell>
                    <Badge variant={STATUS_VARIANT[m.status]}>{t(`statuses.${m.status}`)}</Badge>
                  </TableCell>
                  <TableCell>
                    <DateTime value={m.joinedAt} withTime={false} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </section>

      <section aria-labelledby="invitations-h" className="flex flex-col gap-3">
        <h2 id="invitations-h" className="text-h3 font-semibold">
          {t("invitationsHeading")}
        </h2>
        {invitations.length === 0 ? (
          <EmptyState title={t("noInvitations")} />
        ) : (
          <div className="overflow-x-auto rounded-lg border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("email")}</TableHead>
                  <TableHead>{t("invitedBy")}</TableHead>
                  <TableHead>{t("expires")}</TableHead>
                  {allows(ctx, "user.invite") ? <TableHead className="text-end">{t("actions")}</TableHead> : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {invitations.map((i) => (
                  <TableRow key={i.id}>
                    <TableCell>
                      <bdi>{i.email}</bdi>
                    </TableCell>
                    <TableCell>{i.invitedBy}</TableCell>
                    <TableCell>
                      {i.expired ? (
                        <Badge variant="warning">{t("expired")}</Badge>
                      ) : (
                        <DateTime value={i.expiresAt} withTime={false} />
                      )}
                    </TableCell>
                    {allows(ctx, "user.invite") ? (
                      <TableCell className="text-end">
                        <InvitationActions
                          resend={resendInvitationAction.bind(null, ctx.tenantSlug, i.id)}
                          revoke={revokeInvitationAction.bind(null, ctx.tenantSlug, i.id)}
                          email={i.email}
                        />
                      </TableCell>
                    ) : null}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </section>
    </>
  );
}
