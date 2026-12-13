/// <reference types="jest" />
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import en from "@dmhr/i18n/messages/en.json";
import i18next from "i18next";
import { initReactI18next } from "react-i18next";
import { Button, ErrorText, OfflineBanner } from "../src/components/ui";
import { ApiError, OfflineError, api } from "../src/lib/api";

jest.mock("../src/lib/auth", () => ({ sessionCookie: async () => "" }));
jest.mock("../src/lib/i18n", () => ({ currentLocale: () => "en" }));
jest.mock("../src/lib/config", () => ({ API_URL: "https://app.example" }));

beforeAll(async () => {
  await i18next
    .use(initReactI18next)
    .init({ resources: { en: { translation: en } }, lng: "en", interpolation: { escapeValue: false } });
});

describe("shared components", () => {
  it("shows a server error in the user's language", async () => {
    await render(<ErrorText error={new ApiError(409, { code: "CONFLICT", messageKey: "errors.conflict" })} />);
    expect(screen.getByText(en.errors.conflict)).toBeOnTheScreen();
  });

  it("points to the fields when a form has field errors", async () => {
    const error = new ApiError(422, {
      code: "VALIDATION",
      messageKey: "errors.validation.summary",
      fieldErrors: { reason: ["errors.validation.required"] },
    });
    await render(<ErrorText error={error} />);
    expect(screen.getByText(en.errors.validation.summary)).toBeOnTheScreen();
  });

  it("disables buttons and shows a banner while offline (DESIGN_SYSTEM §7.6)", async () => {
    const onPress = jest.fn();
    globalThis.fetch = jest.fn().mockRejectedValue(new TypeError("offline")) as unknown as typeof fetch;
    await render(
      <>
        <OfflineBanner />
        <Button label="Send" onPress={onPress} />
      </>,
    );
    await fireEvent.press(screen.getByText("Send"));
    expect(onPress).toHaveBeenCalledTimes(1);

    await act(async () => {
      await expect(api("/me")).rejects.toBeInstanceOf(OfflineError);
    });
    expect(screen.getByText(en.mobile.offline.title)).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    await fireEvent.press(screen.getByText("Send"));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});
