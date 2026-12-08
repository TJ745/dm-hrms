import { createTransport } from "nodemailer";
import { describe, expect, it, vi } from "vitest";
import { fromTransport } from "../src";

describe("mailer", () => {
  it("sends with the configured sender and language header", async () => {
    const transport = createTransport({ jsonTransport: true });
    const spy = vi.spyOn(transport, "sendMail");
    const mailer = fromTransport(transport, "Dm HR <no-reply@dmhr.local>");

    const { messageId } = await mailer.send({
      to: "noura@example.com",
      subject: "تم اعتماد الإجازة",
      text: "تمت الموافقة على طلبك.",
      lang: "ar",
    });

    expect(messageId).toMatch(/@/);
    const info = await spy.mock.results[0]?.value;
    const message = JSON.parse(String(info.message)) as {
      from: { address: string };
      headers: Record<string, string>;
      subject: string;
    };
    expect(message.from.address).toBe("no-reply@dmhr.local");
    expect(message.headers["Content-Language"]).toBe("ar");
    expect(message.subject).toBe("تم اعتماد الإجازة");
  });
});
