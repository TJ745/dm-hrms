# ADR-0012: PDF generation with headless Chromium

**Status:** Accepted, 2026-12-08 (D16) · **Date:** 2026-12-08

## Context
Payslips, settlement statements, invoices and report exports must render Arabic correctly: text shaping, bidirectional text, RTL tables. Many JavaScript PDF libraries handle Arabic shaping poorly.

## Decision
- Render HTML templates (shared design tokens, embedded Arabic and Latin fonts) to PDF with headless Chromium (Playwright) inside the worker.

## Consequences
- The worker image is larger and rendering is CPU-heavy, so it runs as a queue with limited concurrency.
- Pixel-accurate bilingual output, verified in Phase 4 spike 6.
