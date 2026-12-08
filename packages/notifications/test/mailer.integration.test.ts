import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createMailer } from "../src";

/** Delivery over real SMTP to the local Mailpit (docker-compose.yml), checked through its API. */
function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set (copy .env.example to .env and run docker compose up -d)`);
  return value;
}

const MAILPIT_API = "http://localhost:8025/api/v1";

type MailpitSummary = { ID: string; Subject: string; To: { Address: string }[] };

async function findMessage(to: string): Promise<MailpitSummary | undefined> {
  for (let attempt = 0; attempt < 20; attempt++) {
    const res = await fetch(`${MAILPIT_API}/search?query=${encodeURIComponent(`to:${to}`)}`);
    const { messages } = (await res.json()) as { messages: MailpitSummary[] };
    if (messages[0]) return messages[0];
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return undefined;
}

describe("SMTP mailer", () => {
  it("delivers an Arabic message with its language header", async () => {
    const mailer = createMailer({
      host: required("SMTP_HOST"),
      port: Number(required("SMTP_PORT")),
      secure: required("SMTP_SECURE") === "true",
      from: required("EMAIL_FROM"),
    });
    const to = `${randomUUID()}@example.test`;
    const subject = "تم اعتماد طلب الإجازة";

    await mailer.send({
      to,
      subject,
      text: "تم اعتماد طلب إجازتك.",
      html: '<div dir="rtl" lang="ar">تم اعتماد طلب إجازتك.</div>',
      lang: "ar",
    });

    const message = await findMessage(to);
    expect(message?.Subject).toBe(subject);

    const headers = (await (await fetch(`${MAILPIT_API}/message/${message!.ID}/headers`)).json()) as Record<
      string,
      string[]
    >;
    expect(headers["Content-Language"]).toEqual(["ar"]);
  });
});
