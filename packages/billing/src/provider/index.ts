import { TestPaymentProvider } from "./test-provider";
import type { PaymentProvider } from "./types";

export const PAYMENT_PROVIDERS = ["test"] as const;
export type PaymentProviderCode = (typeof PAYMENT_PROVIDERS)[number];

/**
 * The configured payment provider (D34). Only the test provider exists until a gateway is
 * chosen (Q3); adding one means implementing PaymentProvider and listing it here.
 */
export function createPaymentProvider(config: {
  provider: PaymentProviderCode;
  webhookSecret: string;
  appUrl: string;
}): PaymentProvider {
  switch (config.provider) {
    case "test":
      return new TestPaymentProvider({ secret: config.webhookSecret, appUrl: config.appUrl });
  }
}
