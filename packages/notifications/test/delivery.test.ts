import { describe, expect, it } from "vitest";
import {
  CHANNEL_DEFAULTS,
  createExpoPush,
  formatMessage,
  isMandatory,
  NOTIFICATION_CATEGORIES,
  OWN_EMAIL_EVENTS,
  renderEmail,
  renderNotificationText,
  wants,
} from "../src";

describe("notification text (Phase 14)", () => {
  it("fills placeholders and plurals like the inbox", () => {
    expect(formatMessage("{n, plural, one {# day} other {# days}} left", { n: 1 }, "en")).toBe("1 day left");
    expect(formatMessage("{n, plural, one {# day} other {# days}} left", { n: 3 }, "en")).toBe("3 days left");
    expect(formatMessage("{n, plural, =0 {none} other {#}}", { n: 0 }, "en")).toBe("none");
    expect(formatMessage("{k, select, a {Alpha} other {Other}}", { k: "a" }, "en")).toBe("Alpha");
    expect(formatMessage("Hello {name}", {}, "en")).toBe("Hello ");
  });

  it("renders an event in each language with the subject's name", () => {
    expect(renderNotificationText("en", "workflow.taskAssigned", { subjectType: "leave_request" })).toBe(
      "Leave is waiting for your approval.",
    );
    const ar = renderNotificationText("ar", "workflow.taskReminder", { subjectType: "leave_request" });
    expect(ar).toContain("إجازة");
    expect(
      renderNotificationText("en", "documents.expiring", {
        title: "Iqama",
        categoryEn: "ID",
        ownerEn: "Sara",
        expiryDate: "2027-01-10",
        days: 2,
      }),
    ).toContain("2 days left");
    expect(renderNotificationText("en", "no.such.event", {})).toBe("You have an update.");
  });

  it("emails a notification with its link", () => {
    const m = renderEmail({
      to: "a@example.com",
      locale: "en",
      template: "notification",
      params: { text: "Leave is waiting for your approval.", link: "https://app/x/approvals/1" },
    });
    expect(m.subject).toBe("Leave is waiting for your approval.");
    expect(m.text).toContain("https://app/x/approvals/1");
  });
});

describe("preferences (D71, D72)", () => {
  it("defaults follow the event matrix", () => {
    expect(wants("approvals", "email", undefined)).toBe(true);
    expect(wants("attendance", "email", undefined)).toBe(false);
    expect(wants("announcements", "push", undefined)).toBe(true);
    expect(wants("documents", "push", undefined)).toBe(false);
    expect(Object.keys(CHANNEL_DEFAULTS).sort()).toEqual([...NOTIFICATION_CATEGORIES].sort());
  });

  it("a member's choice wins, except for security email", () => {
    expect(wants("approvals", "push", false)).toBe(false);
    expect(wants("attendance", "email", true)).toBe(true);
    expect(isMandatory("account", "email")).toBe(true);
    expect(wants("account", "email", false)).toBe(true);
    expect(wants("unknown", "email", true)).toBe(false);
    expect(OWN_EMAIL_EVENTS.has("employees.probationEnding")).toBe(true);
  });
});

describe("Expo push adapter", () => {
  it("sends in batches and reads tickets and receipts", async () => {
    const calls: { url: string; body: unknown }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as unknown;
      calls.push({ url, body });
      if (url.endsWith("/send")) {
        const batch = body as unknown[];
        return Response.json({ data: batch.map((_, i) => ({ status: "ok", id: `t${calls.length}-${i}` })) });
      }
      return Response.json({
        data: { "t1-0": { status: "error", message: "gone", details: { error: "DeviceNotRegistered" } } },
      });
    }) as typeof fetch;
    const push = createExpoPush({ baseUrl: "http://expo.test/push", fetch: fake });
    const messages = Array.from({ length: 150 }, (_, i) => ({
      to: `ExponentPushToken[${i}]`,
      title: "Dm HR",
      body: "x",
    }));
    const tickets = await push.send(messages);
    expect(tickets).toHaveLength(150);
    expect(calls.filter((c) => c.url === "http://expo.test/push/send")).toHaveLength(2);
    const receipts = await push.receipts(["t1-0"]);
    expect(receipts["t1-0"]).toMatchObject({ status: "error", details: { error: "DeviceNotRegistered" } });
  });

  it("an HTTP failure throws, so the job retries", async () => {
    const push = createExpoPush({
      fetch: (async () => new Response("no", { status: 503 })) as unknown as typeof fetch,
    });
    await expect(push.send([{ to: "ExponentPushToken[x]", title: "t", body: "b" }])).rejects.toThrow(/503/);
  });
});
