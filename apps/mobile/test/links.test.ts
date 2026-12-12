/// <reference types="jest" />
import { routeForLink } from "../src/lib/push";
import { nextPunch } from "../src/lib/punch";

jest.mock("expo-notifications", () => ({ setNotificationHandler: jest.fn() }));
jest.mock("../src/lib/api", () => ({ api: jest.fn(), ApiError: class extends Error {} }));

const ID = "0193a4b2-7c1d-7e3f-8a9b-0c1d2e3f4a5b";

describe("a tapped notification", () => {
  it("opens the approval it is about, in its workspace", () => {
    expect(routeForLink(`https://app.example/acme/approvals/${ID}`)).toEqual({ slug: "acme", path: `/approval/${ID}` });
  });

  it("maps the web's pages to the app's screens", () => {
    expect(routeForLink("https://app.example/acme/approvals/delegations").path).toBe("/approvals");
    expect(routeForLink("https://app.example/acme/me/payslips").path).toBe("/payslips");
    expect(routeForLink("https://app.example/acme/me/documents").path).toBe("/documents");
    expect(routeForLink(`https://app.example/acme/requests/${ID}`).path).toBe("/hr-requests");
    expect(routeForLink("https://app.example/acme/announcements").path).toBe("/announcements");
  });

  it("falls back to the inbox for anything else", () => {
    expect(routeForLink("https://app.example/acme/me/schedule")).toEqual({ slug: "acme", path: "/notifications" });
    expect(routeForLink(undefined)).toEqual({ slug: null, path: "/notifications" });
    expect(routeForLink("not a url")).toEqual({ slug: null, path: "/notifications" });
  });
});

describe("the next punch", () => {
  const e = (type: "check_in" | "check_out" | "break_start" | "break_end", voided = false) => ({ type, voided });
  it("follows today's punches, ignoring voided ones", () => {
    expect(nextPunch([])).toBe("check_in");
    expect(nextPunch([e("check_in")])).toBe("check_out");
    expect(nextPunch([e("check_in"), e("break_start")])).toBe("break_end");
    expect(nextPunch([e("check_in"), e("break_start"), e("break_end")])).toBe("check_out");
    expect(nextPunch([e("check_in"), e("check_out")])).toBe("check_in");
    expect(nextPunch([e("check_in"), e("check_out", true)])).toBe("check_out");
  });
});
