import { type Browser, chromium } from "playwright-core";

export type PdfOptions = {
  /** Paper size. Payslips and letters are A4. */
  format?: "A4";
};

/** One browser per worker process; each render gets a fresh, isolated context. */
export async function launchPdfBrowser(): Promise<Browser> {
  return chromium.launch({ headless: true });
}

/**
 * Renders a self-contained HTML document to PDF with headless Chromium (ADR-0012), which shapes
 * Arabic text and lays out RTL correctly. All network requests are blocked: templates must
 * inline everything they need (see fonts.ts), so a template can never fetch an outside resource.
 */
export async function renderPdf(browser: Browser, html: string, { format = "A4" }: PdfOptions = {}): Promise<Buffer> {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.route("**/*", (route) => route.abort());
    await page.setContent(html, { waitUntil: "load" });
    // Passed as a string: it runs in the page, and bundlers can't inject helpers into it.
    await page.evaluate("document.fonts.ready.then(() => true)");
    return await page.pdf({ format, printBackground: true, preferCSSPageSize: true, tagged: true });
  } finally {
    await context.close();
  }
}
