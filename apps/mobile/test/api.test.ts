/// <reference types="jest" />
import { ApiError, OfflineError, api, errorKey, isOnline, setUnauthenticatedHandler } from "../src/lib/api";

jest.mock("../src/lib/auth", () => ({ sessionCookie: async () => "dmhr.session_token=abc" }));
jest.mock("../src/lib/i18n", () => ({ currentLocale: () => "ar" }));
jest.mock("../src/lib/config", () => ({ API_URL: "https://app.example" }));

const fetchMock = jest.fn();
globalThis.fetch = fetchMock as unknown as typeof fetch;

const reply = (status: number, body: unknown) =>
  fetchMock.mockResolvedValueOnce({ ok: status < 400, status, json: async () => body } as Response);

beforeEach(() => fetchMock.mockReset());

describe("the mobile API client", () => {
  it("sends the session, the client header and the language to the workspace's path", async () => {
    reply(200, { data: { ok: 1 } });
    await expect(api("/leave/balances", { tenant: "acme" })).resolves.toEqual({ ok: 1 });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://app.example/api/mobile/v1/t/acme/leave/balances");
    expect(init.headers).toMatchObject({
      cookie: "dmhr.session_token=abc",
      "x-dmhr-client": "mobile",
      "accept-language": "ar",
    });
    expect(init.credentials).toBe("omit");
  });

  it("sends JSON bodies and account routes without a workspace", async () => {
    reply(200, { data: null });
    await api("/push-devices", { method: "POST", body: { token: "t" } });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://app.example/api/mobile/v1/push-devices");
    expect(init.method).toBe("POST");
    expect(init.body).toBe('{"token":"t"}');
  });

  it("turns the server's error into an ApiError with its message key and field errors", async () => {
    reply(422, {
      error: {
        code: "VALIDATION",
        messageKey: "errors.validation.summary",
        fieldErrors: { reason: ["errors.validation.required"] },
      },
    });
    const error = await api("/hr-requests", { tenant: "acme", method: "POST", body: {} }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(422);
    expect((error as ApiError).body.fieldErrors?.reason).toEqual(["errors.validation.required"]);
    expect(errorKey(error)).toBe("errors.validation.summary");
  });

  it("signs out when the server no longer accepts the session", async () => {
    const onUnauthenticated = jest.fn();
    setUnauthenticatedHandler(onUnauthenticated);
    reply(401, { error: { code: "UNAUTHENTICATED", messageKey: "errors.unauthenticated" } });
    await expect(api("/me")).rejects.toBeInstanceOf(ApiError);
    expect(onUnauthenticated).toHaveBeenCalledTimes(1);
    setUnauthenticatedHandler(null);
  });

  it("reports no connection, and recovers once a request gets through", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Network request failed"));
    const error = await api("/me").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(OfflineError);
    expect(errorKey(error)).toBe("mobile.offline.title");
    expect(isOnline()).toBe(false);
    reply(200, { data: 1 });
    await api("/me");
    expect(isOnline()).toBe(true);
  });
});
