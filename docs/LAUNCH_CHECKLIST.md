# Dm HR — Launch checklist

Phase 18's exit criterion is **"Launch approved"**: the owner signs the bottom of this list when every item is ticked or has a written, accepted exception. Section numbers refer to DEPLOYMENT.md.

## A. Built and tested (in the repository)

- [ ] CI green on the release commit: format, lint, typecheck, unit, integration, RLS, isolation, permission, e2e and image builds.
- [ ] Moyasar provider unit tests pass (`packages/billing/test/moyasar.test.ts`).
- [ ] `render blueprints validate` passes on `render.yaml`.
- [ ] Release notes for v1.0.0 in CHANGELOG.md.

## B. Accounts and infrastructure (§2, §3)

- [ ] All accounts opened in the company's name, with two-factor sign-in; recovery codes in the vault (§2).
- [ ] Neon production project in Frankfurt; roles bootstrapped; history retention at the plan maximum (≥ 7 days) (§3.1).
- [ ] S3 bucket: public access blocked, versioning, encryption, lifecycle, CORS for the app origin, TLS-only policy; `dmhr-app` IAM user with the least-privilege policy (§3.2).
- [ ] SES: domain verified with DKIM, SPF, DMARC and custom MAIL FROM; production access granted; bounce and complaint notifications set (§3.3).
- [ ] Render blueprint applied; custom domains with TLS; `CLAMAV_URL` set; deploy hooks in GitHub (§3.6, §3.7).
- [ ] Every secret generated off-line and stored in the vault, including both encryption keys (§3.6, §4).
- [ ] First deploy through the workflow; platform administrator granted (§3.8).

## C. Monitoring (§9)

- [ ] Sentry organisation in the EU region; server-side scrubbing and IP storage off.
- [ ] Errors arrive from web (browser and server), worker, realtime and mobile: trigger one test error in each on staging and check that the event has no user, cookies, headers, body or query string.
- [ ] Uptime monitors for web, realtime and `/api/health/ops` are green and alert by email.
- [ ] Cron monitors exist for every schedule and alert on missed or failed runs.
- [ ] Render, Neon and SES notifications go to the operations address.

## D. Security (SECURITY_REVIEW.md, D83)

- [ ] External penetration test on staging complete; every high and critical finding fixed and retested; report filed.
- [ ] `pnpm audit --prod` shows no high or critical advisories (or each is accepted in writing).
- [ ] HSTS, CSP and other headers present on production pages and `/api` (check with securityheaders.com or `curl -I`).
- [ ] ClamAV scans uploads in production (upload the EICAR test file as a `.txt` attachment on staging and see it refused).
- [ ] Argon2 re-measured on the production web instance and recorded in ADR-0005 (§12).

## E. Performance (D82)

- [ ] k6 `pages.js` and `mobile-burst.js` on staging at the target load: p95 < 500 ms, errors < 1% (§13.2).
- [ ] The payroll performance test (1,000 employees < 60 s) passes in CI.

## F. Backups (§8)

- [ ] Restore drill run against production with a passing report filed (§8.1).
- [ ] A file restored from an earlier S3 version on staging (§8.3).
- [ ] The vault holds every secret and both encryption keys, with two people able to open it.

## G. Payments and invoicing (§14, §15)

- [ ] Moyasar test-mode run on staging: success and failure cards, 3-D Secure, voided verification, first invoice charged, renewal charge, refund through a credit note.
- [ ] Callback, CSP and 3-D Secure behaviour verified (§15.2).
- [ ] Live keys and live webhook configured; one real subscription made and refunded (§15.3).
- [ ] ZATCA production unit onboarded; first real invoice cleared (§14).

## H. Mobile (§6)

- [ ] Production builds with the production API and Sentry DSN; crash reports arrive without personal data.
- [ ] Store listings in Arabic and English, privacy declarations, screenshots; review passed on both stores.
- [ ] Staged rollout plan agreed.

## I. Business and legal (owner)

- [ ] Terms of service, privacy policy and the data processing agreement for tenants published (Arabic and English) and linked from sign-up.
- [ ] Prices and plans published in the platform console match the price list.
- [ ] Support address and hours published; the incident contacts in DEPLOYMENT.md §10 are named people.
- [ ] Legal counsel has confirmed the PDPL breach-notification duties (§10.4).

## Sign-off

| | Name | Date | Signature |
|---|---|---|---|
| Owner: launch approved | | | |
| Engineer on call at launch | | | |

Exceptions accepted (item, reason, follow-up date):

-
