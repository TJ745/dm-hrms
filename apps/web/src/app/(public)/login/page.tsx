import { Alert, AlertDescription } from "@dmhr/ui/components/alert";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { safeNext } from "@/server/pending-email";
import { getSession } from "@/server/session";
import { AuthCard } from "../auth-card";
import { LoginForm } from "./login-form";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("auth.login"))("title") };
}

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const sp = await searchParams;
  const next = safeNext(sp.next);
  if (await getSession()) redirect(next);
  const t = await getTranslations("auth.login");
  return (
    <AuthCard
      title={t("title")}
      footer={
        <p>
          {t("noAccount")}{" "}
          <Link className="font-medium text-primary underline-offset-4 hover:underline" href="/signup">
            {t("createAccount")}
          </Link>
        </p>
      }
    >
      <div className="flex flex-col gap-4">
        {sp.reset === "1" ? (
          <Alert variant="success" role="status">
            <AlertDescription>{t("passwordReset")}</AlertDescription>
          </Alert>
        ) : null}
        <LoginForm next={next} />
      </div>
    </AuthCard>
  );
}
