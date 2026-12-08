import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { safeNext } from "@/server/pending-email";
import { AuthCard } from "../auth-card";
import { TwoFactorForm } from "./two-factor-form";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("auth.twoFactor"))("title") };
}

const METHODS = ["totp", "email", "backup"] as const;
type Method = (typeof METHODS)[number];

/** Second sign-in step: authenticator app, emailed code (D32) or a backup code. */
export default async function TwoFactorPage({ searchParams }: PageProps<"/two-factor">) {
  const sp = await searchParams;
  const t = await getTranslations("auth.twoFactor");
  const next = safeNext(sp.next);
  const method: Method = METHODS.includes(sp.method as Method) ? (sp.method as Method) : "totp";
  const others = METHODS.filter((m) => m !== method);
  return (
    <AuthCard
      title={t("title")}
      description={t(`${method}.description`)}
      footer={
        <ul className="flex flex-col gap-1">
          {others.map((m) => (
            <li key={m}>
              <Link
                className="text-primary underline-offset-4 hover:underline"
                href={`/two-factor?method=${m}&next=${encodeURIComponent(next)}`}
              >
                {t(`${m}.switch`)}
              </Link>
            </li>
          ))}
        </ul>
      }
    >
      <TwoFactorForm method={method} next={next} />
    </AuthCard>
  );
}
