"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";

/**
 * The last resort when the root layout itself fails: no translations or styles are loaded, so
 * both languages are shown in plain HTML. The error goes to Sentry (D89).
 */
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);
  return (
    <html lang="ar" dir="rtl">
      <body style={{ fontFamily: "system-ui, sans-serif", padding: "3rem 1.5rem", textAlign: "center" }}>
        <h1>حدث خطأ غير متوقع</h1>
        <p lang="en" dir="ltr">
          Something went wrong. Reload the page to try again.
        </p>
        {error.digest ? (
          <p lang="en" dir="ltr" style={{ fontFamily: "monospace" }}>
            {error.digest}
          </p>
        ) : null}
      </body>
    </html>
  );
}
