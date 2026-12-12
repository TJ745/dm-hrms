import { type Href, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { Row, Screen, Section } from "../../../components/ui";
import { useApp } from "../../../lib/session";

/** Everything else, by permission and module (D74). */
export default function More() {
  const { t } = useTranslation();
  const router = useRouter();
  const { can, modules, employeeId } = useApp();
  const on = (m: string) => modules.includes(m);
  const links: { show: boolean; label: string; href: Href }[] = [
    { show: on("payroll") && can.payslips, label: t("me.tabs.payslips"), href: "/payslips" },
    { show: on("documents") && can.documents && !!employeeId, label: t("me.documentsTitle"), href: "/documents" },
    { show: on("engagement") && can.hrRequests, label: t("nav.hrRequests"), href: "/hr-requests" },
    { show: on("loans") && can.loans && !!employeeId, label: t("nav.loans"), href: "/loans" },
    { show: can.team, label: t("nav.team"), href: "/team" },
    { show: on("engagement"), label: t("nav.announcements"), href: "/announcements" },
  ];
  return (
    <Screen>
      <Section title={t("mobile.more.mine")}>
        {links
          .filter((l) => l.show)
          .map((l) => (
            <Row key={l.label} title={l.label} onPress={() => router.push(l.href)} />
          ))}
      </Section>
      <Section title={t("mobile.more.app")}>
        <Row title={t("nav.notifications")} onPress={() => router.push("/notifications")} />
        <Row title={t("mobile.settings.title")} onPress={() => router.push("/settings")} />
      </Section>
    </Screen>
  );
}
