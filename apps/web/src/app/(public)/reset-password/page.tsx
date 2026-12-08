import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { getPendingEmail } from "@/server/pending-email";
import { AuthCard } from "../auth-card";
import { RequestResetForm, ResetPasswordForm } from "./reset-form";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("auth.reset"))("title") };
}

/** Password reset by emailed code (D32). Every session of the account ends afterwards. */
export default async function ResetPasswordPage({ searchParams }: PageProps<"/reset-password">) {
  const t = await getTranslations("auth.reset");
  const step = (await searchParams).step;
  const email = step === "code" ? await getPendingEmail("reset") : null;
  const back = (
    <Link className="font-medium text-primary underline-offset-4 hover:underline" href="/login">
      {t("backToSignIn")}
    </Link>
  );
  if (email) {
    return (
      <AuthCard
        title={t("codeTitle")}
        description={t.rich("codeDescription", {
          email: () => <bdi className="font-medium text-foreground">{email}</bdi>,
        })}
        footer={back}
      >
        <ResetPasswordForm />
      </AuthCard>
    );
  }
  return (
    <AuthCard title={t("title")} description={t("description")} footer={back}>
      <RequestResetForm />
    </AuthCard>
  );
}
