import { MoyasarPaymentProvider } from "./moyasar";
import { TestPaymentProvider } from "./test-provider";
import type { PaymentProvider } from "./types";

export const PAYMENT_PROVIDERS = ["test", "moyasar"] as const;
export type PaymentProviderCode = (typeof PAYMENT_PROVIDERS)[number];

/**
 * The configured payment provider (D34): Moyasar in production (D88), the test provider in
 * development and CI. Another gateway means implementing PaymentProvider and listing it here.
 */
export function createPaymentProvider(config: {
  provider: PaymentProviderCode;
  webhookSecret: string;
  appUrl: string;
  moyasar?: { secretKey?: string; publishableKey?: string };
}): PaymentProvider {
  switch (config.provider) {
    case "test":
      return new TestPaymentProvider({ secret: config.webhookSecret, appUrl: config.appUrl });
    case "moyasar":
      if (!config.moyasar?.secretKey || !config.moyasar.publishableKey) {
        throw new Error("PAYMENT_PROVIDER=moyasar needs MOYASAR_SECRET_KEY and MOYASAR_PUBLISHABLE_KEY");
      }
      return new MoyasarPaymentProvider({
        secretKey: config.moyasar.secretKey,
        publishableKey: config.moyasar.publishableKey,
        webhookSecret: config.webhookSecret,
        appUrl: config.appUrl,
      });
  }
}
