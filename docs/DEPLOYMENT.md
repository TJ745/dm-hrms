# Dm HR — Deployment and operations

The runbook for production (Phase 18; decisions D86–D89 in the PRD, technical choices in ARCHITECTURE §32). It is written for whoever runs Dm HR: the owner and any engineer on call. Every procedure here has been written against the code in this repository; steps marked **verify** depend on a vendor's console and must be checked the first time they are done.

Contents: 1 Topology · 2 Accounts · 3 First deploy · 4 Secrets and rotation · 5 Releases and migrations · 6 Mobile releases · 7 Rollback · 8 Backups and restore · 9 Monitoring and alerts · 10 Incident response · 11 Runbooks · 12 Scaling · 13 Before launch: staging tests · 14 ZATCA production · 15 Moyasar go-live

---

## 1. Topology

| Piece | Where | Notes |
|---|---|---|
| `dmhr-web` | Render web service, Frankfurt, 2 instances | Next.js app, mobile API, payment webhooks. Health: `/api/health` |
| `dmhr-realtime` | Render web service, Frankfurt, 2 instances | Socket.IO (WebSockets only, D84). Health: `/health/ready` |
| `dmhr-worker` | Render background worker, Frankfurt, 1 instance | pg-boss jobs, outbox relay, PDFs (Chromium), email, billing, ZATCA. No inbound traffic |
| `dmhr-clamav` | Render private service, Frankfurt, disk at `/var/lib/clamav` | `clamav/clamav:1.4`, clamd on 3310; freshclam updates signatures |
| Database | Neon, Frankfurt (aws-eu-central-1), Postgres 18 | Roles `dmhr_owner`, `dmhr_app`, `dmhr_platform`, `dmhr_jobs` (ARCHITECTURE §10.2). Point-in-time restore |
| Files | AWS S3, eu-central-1 | Private, versioned, SSE-S3, TLS only (`infra/aws/`) |
| Email | Amazon SES, eu-central-1, SMTP on 587 | Verified domain, SPF, DKIM, DMARC |
| Payments | Moyasar (D88) | Card form on `/pay/moyasar/…`; webhook `/api/webhooks/payments/moyasar` |
| Errors and uptime | Sentry, EU region (D89) | Issues, uptime monitors, cron monitors, email alerts |
| Mobile | Expo EAS, App Store and Google Play | One app, "Dm HR" (D74) |

`render.yaml` declares the four Render services and their environment groups. Domains: `app.<domain>` → dmhr-web, `realtime.<domain>` → dmhr-realtime (Render custom domains, TLS by Render).

All personal data stays in Frankfurt (D19): Neon, S3, SES, Render and Sentry's EU region. Moyasar processes card payments in Saudi Arabia.

## 2. Accounts

The owner opens these accounts in the company's name, with two-factor sign-in on every one, and records the recovery codes in the offline vault (a password manager vault with two named holders):

- Render (a team workspace, for deploy hooks and shells).
- Neon (a paid plan, so that history retention and the restore window cover **7 days at least; 30 days recommended**).
- AWS (an account dedicated to Dm HR; root user locked away, an admin IAM user with MFA).
- Moyasar merchant account (D88; needs the commercial registration and a Saudi bank account).
- Sentry, organisation in the **EU** data region (chosen at sign-up and can't be changed later: **verify** the organisation URL is `*.de.sentry.io`).
- Apple Developer Program and Google Play Console (company accounts) and Expo (EAS).
- GitHub: the repository, with an environment named `production` that requires a reviewer.
- The DNS provider for `<domain>`.

## 3. First deploy

Do this once, in order. Allow a day; SES production access and Moyasar activation can take longer, so request them first.

### 3.1 Database (Neon)

1. Create the production project in **AWS Europe Central 1 (Frankfurt)**, Postgres 18. Set history retention to the plan's maximum (§8).
2. Point `NEON_BOOTSTRAP_URL` at its default owner (direct, not pooled) in a local `.env` used only for this, and run `pnpm db:bootstrap`. It creates the four roles with generated passwords, the database and the `pgboss` schema, and writes the four `DATABASE_URL_*` lines. Copy them to the vault straight away, then delete that `.env`.
3. Make the production URLs: `DATABASE_URL_APP` and `DATABASE_URL_PLATFORM` use the **pooled** host (`-pooler`); `DATABASE_URL_JOBS` and `DATABASE_URL_OWNER` the **direct** host. The realtime server's `DATABASE_URL_APP` must be **direct** too (it holds a `LISTEN`).
4. Migrations run from GitHub (§5); the first one runs in step 3.8.
5. In Neon, enable **IP allow** only if Render's outbound addresses are fixed on the plan you use (**verify**); otherwise rely on the role passwords and TLS.

### 3.2 Files (S3)

```sh
B=dmhr-prod-files   # globally unique; replace BUCKET in infra/aws/*.json with it
aws s3api create-bucket --bucket $B --region eu-central-1 --create-bucket-configuration LocationConstraint=eu-central-1
aws s3api put-public-access-block --bucket $B --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
aws s3api put-bucket-ownership-controls --bucket $B --ownership-controls 'Rules=[{ObjectOwnership=BucketOwnerEnforced}]'
aws s3api put-bucket-encryption --bucket $B --server-side-encryption-configuration '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"},"BucketKeyEnabled":true}]}'
aws s3api put-bucket-versioning --bucket $B --versioning-configuration Status=Enabled
aws s3api put-bucket-lifecycle-configuration --bucket $B --lifecycle-configuration file://infra/aws/s3-lifecycle.json
aws s3api put-bucket-cors --bucket $B --cors-configuration file://infra/aws/s3-cors.json        # set AllowedOrigins to https://app.<domain> first
aws s3api put-bucket-policy --bucket $B --policy file://infra/aws/s3-bucket-policy.json
```

Then create the IAM user `dmhr-app` (programmatic access only) with `infra/aws/iam-app-policy.json` as its only policy, and make an access key: `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY`. Leave `S3_ENDPOINT` unset for AWS.

Versioning keeps a deleted or overwritten object for 35 days (the lifecycle rule), which is the files' backup (§8). After that it's gone for good, which is what the tenant purge (D85) relies on.

### 3.3 Email (SES)

1. SES in **eu-central-1** → Identities → create the domain identity `<domain>` with **Easy DKIM (2048-bit)**; add the three CNAME records it shows. Set a custom MAIL FROM domain (`mail.<domain>`) and add its MX and SPF records.
2. DNS: `TXT <domain> "v=spf1 include:amazonses.com -all"` (merge with any existing SPF), and DMARC `TXT _dmarc.<domain> "v=DMARC1; p=quarantine; rua=mailto:dmarc@<domain>; adkim=s; aspf=s"`. Move to `p=reject` after a month of clean reports.
3. Request **production access** (out of the sandbox) for transactional mail: sign-in codes, invitations, notifications and invoices to opted-in business users.
4. SMTP settings → create SMTP credentials (an IAM user SES makes for you): `SMTP_USER`, `SMTP_PASSWORD`. Host `email-smtp.eu-central-1.amazonaws.com`, port 587, STARTTLS (`SMTP_SECURE=false`), already in `render.yaml`.
5. Configuration set with bounce and complaint notifications to an SNS topic that emails the operations address. Keep the bounce rate under 5% and complaints under 0.1% (SES suspends sending above them).
6. `EMAIL_FROM="Dm HR <no-reply@<domain>>"`.

### 3.4 Sentry

1. Create projects `dmhr-web` (Next.js), `dmhr-worker` (Node), `dmhr-realtime` (Node) and `dmhr-mobile` (React Native), or one Node project for worker and realtime. Take each DSN.
2. Organisation settings → Security & Privacy: turn on **Data Scrubber** and **Use Default Scrubbers**, and **Prevent Storing of IP Addresses**. The SDKs already strip personal data (ARCHITECTURE §32); this is the second layer.
3. An internal integration token with `project:releases` and `org:read`, for source maps: `SENTRY_AUTH_TOKEN`, with `SENTRY_ORG` and `SENTRY_PROJECT`, as build-time variables of dmhr-web on Render and as EAS secrets for mobile. Without them the build works and stack traces are minified.
4. Monitors and alerts: §9.

### 3.5 Moyasar

Start in test mode (`sk_test_`, `pk_test_`) on staging; live keys only for production (§15).

1. Dashboard → Settings → API keys: the secret and publishable keys → `MOYASAR_SECRET_KEY`, `MOYASAR_PUBLISHABLE_KEY`.
2. Dashboard → Webhooks: add `https://app.<domain>/api/webhooks/payments/moyasar`, with a **secret token** of 40+ random characters (`openssl rand -base64 36`). The same value is `PAYMENT_WEBHOOK_SECRET`. Events: at least `payment_paid` (`payment_failed`, `payment_refunded` and `payment_voided` are recorded and ignored). Complete Moyasar's verification of the new webhook.
3. `PAYMENT_PROVIDER=moyasar`.

### 3.6 Render

1. New → Blueprint → this repository, branch `main`. Render reads `render.yaml` and asks for every `sync: false` value. Have the vault open. Run `render blueprints validate` locally first (**verify** plan names and the private-service port).
2. After the first build, open dmhr-clamav → Connect → internal address, and set dmhr-web's `CLAMAV_URL=tcp://<internal host>:3310`.
3. dmhr-web and dmhr-realtime → Settings → Custom domains: `app.<domain>`, `realtime.<domain>`; add the CNAMEs. `APP_URL=https://app.<domain>`, `NEXT_PUBLIC_REALTIME_URL=https://realtime.<domain>`.
4. Each service → Settings → Deploy hook: copy into the GitHub `production` environment secrets (§5).
5. Generate the shared secrets on your machine, never in chat or email, and store them in the vault before pasting:
   - `BETTER_AUTH_SECRET`, `REALTIME_TICKET_SECRET`, `OPS_HEALTH_TOKEN`: `openssl rand -base64 48`.
   - `BILLING_ENCRYPTION_KEY`, `DATA_ENCRYPTION_KEY`: `openssl rand -base64 32` (exactly 32 bytes). **Losing either makes data unreadable** (the ZATCA key, QR station keys): the vault copy is the only backup.

### 3.7 GitHub

Environment `production` (required reviewer: the owner): secrets `DATABASE_URL_OWNER`, `RENDER_DEPLOY_HOOK_WEB`, `RENDER_DEPLOY_HOOK_REALTIME`, `RENDER_DEPLOY_HOOK_WORKER`; variables `APP_URL`, `REALTIME_URL`.

### 3.8 Go

1. Actions → Deploy → Run workflow on `main`. It migrates, deploys worker → realtime → web, and waits for health.
2. Platform administrator: `pnpm db:grant-admin` against production with the owner URL (SETUP.md), for the owner's account after signing up.
3. Smoke test (§13.4).

## 4. Secrets and rotation

Secrets live in Render (runtime), GitHub `production` (deploy) and EAS (mobile build), and every one is in the vault. Rotate on a schedule (yearly) and **immediately** when someone with access leaves or a leak is suspected. After a change in Render, the services restart with it (Render redeploys on environment changes; **verify**, otherwise Manual Deploy).

| Secret | Rotation | Effect |
|---|---|---|
| `DATABASE_URL_*` passwords | `ALTER ROLE <role> PASSWORD '<new>'` as the Neon owner, then update Render (app/platform: web+worker; app: realtime; jobs: worker) and GitHub (owner) | Old connections continue until restart; do it in a quiet hour |
| `BETTER_AUTH_SECRET` | Replace in Render (web) | **Signs everyone out** and invalidates stored two-factor secrets' encryption; members re-enrol two-factor. Only on a suspected leak |
| `REALTIME_TICKET_SECRET` | Replace in the shared group (web and realtime) together | Tickets live one minute: clients reconnect |
| `PAYMENT_WEBHOOK_SECRET` | Change the Moyasar webhook's secret token and Render together | Webhooks in between fail and Moyasar retries them (1 min to 2 h) |
| `MOYASAR_SECRET_KEY` | Moyasar dashboard → regenerate, then Render | Saved cards keep working (tokens belong to the account, not the key) |
| `S3_*` | Create a second access key for `dmhr-app`, switch Render, delete the old key | No downtime |
| `SMTP_*` | New SES SMTP credentials, switch, delete the old IAM user | Mail queues and retries during the switch |
| `BILLING_ENCRYPTION_KEY` | **Not rotatable in place**: re-register the ZATCA unit after changing it (SETUP.md) | Plan with ZATCA onboarding |
| `DATA_ENCRYPTION_KEY` | **Not rotatable in place**: every QR station must be paired again | Tell affected tenants first |
| `OPS_HEALTH_TOKEN` | Replace in Render and in the Sentry uptime monitor URL | — |
| Sentry DSN | Not secret (it's in every page); rotate only if abused (Sentry → Client Keys) | — |

## 5. Releases and migrations

A release is a commit on `main` whose CI is green, deployed with **Actions → Deploy** (`.github/workflows/deploy.yml`):

1. Checks that the commit is on `main` and CI passed.
2. `prisma migrate deploy` as `dmhr_owner` (skippable when redeploying the same release).
3. Deploy hooks: worker, realtime, web. Render builds each image from the commit, starts it, waits for its health check, then moves traffic (zero downtime for web and realtime; the worker finishes its running jobs on SIGTERM, up to 30 s).
4. Waits for both health URLs.

**Migrations must work with the release still running** (ARCHITECTURE §15), because step 2 runs before the old code stops:

- *Expand* in release N: add tables, nullable columns or columns with defaults, new indexes (`CREATE INDEX CONCURRENTLY` in its own migration for big tables), new functions.
- *Migrate* data in a worker job or a separate migration once the code writes both shapes.
- *Contract* in release N+1 or later: drop old columns and constraints only after no running code reads them.
- Never rename a column in one step. Never add a `NOT NULL` without a default to a populated table.
- A migration that rewrites a large table runs in a maintenance window, announced 48 hours ahead (PRD §12.2).

Check `pnpm --filter @dmhr/database migrate:status` output in the workflow log after each run.

## 6. Mobile releases

1. EAS secrets for the `production` environment: `EXPO_PUBLIC_API_URL=https://app.<domain>`, `EXPO_PUBLIC_SENTRY_DSN`, `EXPO_PUBLIC_SENTRY_ENVIRONMENT=production`, `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT`.
2. `eas build --profile production --platform all`, then `eas submit --profile production`. Build numbers increase automatically (`eas.json`).
3. Store listings in Arabic and English. Privacy declarations: location while punching (not in background), camera for the kiosk QR code, no tracking, data linked to the user (name, email, work records) for app functionality only. Sentry crash data: diagnostics, not linked to identity.
4. Release to internal testers first (TestFlight / internal testing track), then a staged rollout (Play: 20% → 100%).
5. The mobile API is versioned with the web app: a web release must keep the previous app version working (expand-only, as in §5) until most devices have updated.

## 7. Rollback

- **Code:** Render → service → Events → pick the previous deploy → **Rollback** (redeploys that image; no rebuild). Do web first, then realtime, then worker. Because migrations are expand-only, the previous code runs on the new schema.
- **A bad migration:** don't roll the schema back by hand. Write a forward migration that undoes it, release it through §5. If data was damaged, restore (§8.2) into a branch and copy back only the affected rows.
- **Configuration:** Render keeps no history of environment values: the vault is the record. Restore the previous value and redeploy.
- **Mobile:** stores can't roll back. Halt the staged rollout and ship a fixed build; the server must keep accepting the bad version meanwhile.

## 8. Backups and restore

| Data | Backup | Window | Restore |
|---|---|---|---|
| Postgres | Neon point-in-time restore (write-ahead log) | The project's history retention (set to the plan maximum; at least 7 days) | Branch at a timestamp (§8.2) |
| Files | S3 versioning | 35 days after deletion or overwrite | Restore an earlier version (§8.3) |
| Secrets and keys | The offline vault | Forever | Re-enter in Render, GitHub or EAS |
| ZATCA unit | The encrypted key and certificates are in the database; `BILLING_ENCRYPTION_KEY` in the vault | With the database | Both together |

Targets (PRD §12.2): RPO ≤ 15 minutes (Neon's log makes it seconds), RTO ≤ 4 hours.

### 8.1 Restore drill (quarterly, and before launch)

```sh
# On a machine with NEON_API_KEY, NEON_PROJECT_ID and production's DATABASE_URL_OWNER and
# DATABASE_URL_PLATFORM in its environment (from the vault, not a file in the repo):
pnpm --filter @dmhr/database restore-drill --at 2027-01-15T06:00:00Z
```

It branches production at that moment with a read-only compute, checks the migrations and the tenant and billing tables as the production roles, prints a report and deletes the branch. Paste the report into the drill log (date, who, `restoredTo`, `minutesToReadable`, counts), and compare the counts with what the platform console showed at that time. A failing drill is a launch blocker and a Sev 2 afterwards.

Twice a year, extend the drill: keep the branch (`--keep`), give it a read-write compute in the Neon console, point a staging deployment at it, sign in and open a payslip and an invoice PDF, then delete the branch.

### 8.2 Real restore (data loss or corruption)

1. Declare an incident (§10). Stop writes if the damage is ongoing: scale dmhr-worker to 0 and put the web into maintenance (Render → Suspend web, or scale to 0, which serves Render's error page).
2. Find the last good moment from the audit log and Sentry.
3. Neon console → Branches → production → **Restore** to that timestamp (Neon keeps the current state as a backup branch automatically; **verify** the name it shows). The production branch keeps its connection strings, so no Render change is needed.
4. Run `pnpm --filter @dmhr/database migrate:status` against it: if the restored moment predates a migration, run the deploy workflow without code changes to re-apply.
5. Resume the worker, then the web. Check `/api/health/ops`.
6. Writes made after the restore point are lost: use the backup branch to copy back what can be saved, tenant by tenant, and tell affected tenants (§10.4).

### 8.3 Restoring a file

```sh
aws s3api list-object-versions --bucket $B --prefix t/<tenant>/<path>
aws s3api copy-object --bucket $B --key <key> --copy-source "$B/<key>?versionId=<version>"
```

## 9. Monitoring and alerts

All alerts email the operations address (and the owner). Sentry setup, once:

**Uptime monitors** (Sentry → Uptime → Add monitor, interval 1 minute, from EU locations; **verify** the option names):

| Monitor | URL | Expect |
|---|---|---|
| web | `https://app.<domain>/api/health` | 200 |
| realtime | `https://realtime.<domain>/health/ready` | 200 |
| background work | `https://app.<domain>/api/health/ops?key=<OPS_HEALTH_TOKEN>` | 200 (503 lists the problems: `outbox_lag`, `queue_backlog`, `queue_stalled`, `dead_letters`, `queues_unreadable`, `database_unreachable`) |

**Cron monitors** are created by the worker on its first runs (`worker-billing-tick`, `worker-tenants-purge`, `worker-system-heartbeat` …, one per schedule; ARCHITECTURE §32). Set each to alert on a missed or failed check-in. `worker-system-heartbeat` (every minute) is the worker's liveness: a missed beat means the worker is down.

**Issue alerts:** "a new issue is created" and "an issue is seen more than 50 times in an hour", per project, to email. Keep noise low: resolve fixed issues, ignore known harmless ones with a reason.

**Platform signals:** Render → each service → Metrics (CPU, memory, restarts) with notifications for failed deploys and restarts on; Neon → Monitoring (connections, CPU, storage) with the plan's usage emails on; SES → reputation metrics (bounce and complaint alarms in CloudWatch).

Logs: Render keeps each service's stdout (JSON lines, no personal data). Search by `requestId` (the reference users see on the error page) or `tenantId`.

## 10. Incident response

### 10.1 Severity

| Sev | Meaning | Response |
|---|---|---|
| 1 | Product down, data exposed across tenants, or data loss | Immediately, any hour; owner informed at once |
| 2 | A core function broken for many tenants (sign-in, payroll calculation, attendance punches, payments), or the backup or restore path broken | Within 1 hour, business hours extended |
| 3 | A feature broken for some, with a workaround | Next business day |

### 10.2 Steps

1. **Acknowledge** the alert and note the time. One person leads.
2. **Assess** scope: Sentry issues, uptime history, Render events (was there a deploy?), `/api/health/ops`.
3. **Mitigate** first: roll back (§7) if a deploy preceded it; scale up (§12) for load; suspend the worker if it is damaging data.
4. **Communicate**: a status note to affected tenants' owners (email from the platform console's tenant list) at Sev 1–2, then hourly until resolved.
5. **Resolve**, then write a short post-incident review within 5 business days: timeline, cause, what stops it recurring. Add a test that would have caught it.

### 10.3 Security incidents

Suspected cross-tenant exposure, a leaked secret or an account takeover:

1. Contain: rotate the affected secret (§4); end sessions (rotating `BETTER_AUTH_SECRET` signs everyone out; for one person, the tenant's administrator deactivates the membership); suspend the affected tenant from the platform console if needed.
2. Preserve evidence: export the relevant `audit_log` and `platform_audit_log` rows and Render logs before they age out.
3. Assess what personal data was affected, for which tenants and people.

### 10.4 Personal data breaches (PDPL)

Dm HR processes employee data for its tenants. If personal data was exposed, lost or altered:

- Inform the affected tenants (the controllers) **without delay**, with what is known, so they can meet their own duties.
- Where Dm HR is required to notify the regulator (SDAIA) itself, do so within the legal deadline (72 hours from awareness under the PDPL Implementing Regulations; confirm with counsel at the time).
- Record every breach, even minor ones, with the decision taken. The owner and legal counsel decide on notifications; this runbook only makes sure they hear in time.

## 11. Runbooks

**ClamAV down** (uploads fail with "scanner unavailable"; files stay pending, nothing unscanned gets through, D81). Check dmhr-clamav → Logs: on a fresh disk, freshclam downloads ~300 MB of signatures before clamd listens (a few minutes). Out of memory during a signature reload: move to a larger plan. Restart the service. If it can't recover within an hour, tenants can retry their uploads later; never set `CLAMAV_URL=off` in production without the owner's written decision.

**Dead letters** (`dead_letters` on the ops check). A job failed every retry. Find it in Sentry (tag `queue`) and the worker log. Fix the cause, then re-queue: in a Render shell on dmhr-worker, use pg-boss's API, or delete the dead letter if the work is no longer needed. The check stays red until the dead-letter queue is empty, which is intended.

**Outbox lag / queue backlog.** The worker is down, stuck or overwhelmed. Check the `worker-system-heartbeat` monitor and dmhr-worker → Metrics. Restart the worker; if CPU-bound (payroll, PDFs), add a second instance (§12). Events are never lost: they wait in the outbox.

**Payments failing.** Sentry issues from `@dmhr/billing`; Moyasar dashboard → Payments. If Moyasar is down, charges throw and stay pending, and the hourly billing run retries them with the same `given_id` (no double charge). Webhooks refused (400 in the web log, "bad signature"): the secret token and `PAYMENT_WEBHOOK_SECRET` differ (§4). A webhook that failed processing (500) is retried by Moyasar; `payment_webhook_event.error` holds the reason.

**Email not arriving.** SES → Reputation and the suppression list; the worker log for `email sent`. SPF/DKIM/DMARC failures show in the DMARC reports.

**ZATCA submissions failing.** The `billing.zatca` job retries; documents wait in order (D35). Check ZATCA's portal status and the error stored on the document. A certificate near expiry: renew (§14).

**Database connections exhausted.** Neon → Monitoring. Web and worker use the pooler; reduce instances or ask Neon for a larger compute. Long-running queries: `pg_stat_activity` as the owner.

**Realtime down.** Not critical (ADR-0008): notifications are stored and appear on the next page load. Restart dmhr-realtime.

## 12. Scaling

- **Web:** add instances (Render → Scaling; autoscaling needs a Professional workspace). Rate limits and sessions are in the database, so instances share nothing.
- **Realtime:** add instances freely (D84).
- **Worker:** add instances; pg-boss hands each job to one worker. Payroll for one run stays on one worker.
- **ClamAV:** one instance scans a 20 MB upload in a second or two; add a second only if uploads queue.
- **Database:** Neon autoscaling range (min–max compute) on the production branch; raise the max before a known peak (month-end payroll).
- **Argon2** (ADR-0005): re-measure on the production web instance after the first deploy, in its Shell:
  ```sh
  cd /app/apps/web && node -e "const a=require('@node-rs/argon2');(async()=>{const t=performance.now();for(let i=0;i<10;i++)await a.hash('benchmark-password',{algorithm:2,memoryCost:65536,timeCost:3,parallelism:1});console.log(((performance.now()-t)/10).toFixed(0)+' ms per hash')})()"
  ```
  The target is 100–250 ms. Below 100: raise `timeCost` to 4; above 250: keep the parameters and give the web service more CPU. Existing hashes keep working either way. Record the result in ADR-0005.

## 13. Before launch: staging tests

Staging is a second Render blueprint instance (`dmhr-staging-*` names, same `render.yaml` with a find-and-replace of names and the shared group), on a Neon **branch** of production with fake data, its own S3 bucket, Moyasar **test** keys, and Sentry environment `staging`.

1. **Penetration test (D83).** An independent firm tests staging: the web app, the mobile API, the Moyasar flow and tenant isolation, with two tenants and every role set up for them. High and critical findings are fixed and retested before launch; record the report and fixes in SECURITY_REVIEW.md.
2. **Load test (D82).** From a machine in the same region, `load/` scripts (load/README.md) at the target load. Record p95 and error rates. Then monthly.
3. **Restore drill** (§8.1) against production once it has data, and against staging before.
4. **Smoke test** after every production deploy: sign in (with two-factor), open the dashboard and an employee, punch on the mobile app, open a payslip PDF, upload a document (scanned), receive an email, see a realtime notification, and confirm `/api/health/ops` is 200.

## 14. ZATCA production onboarding

E-invoicing for Dm HR's own subscription invoices (D35; SETUP.md has the developer-portal steps):

1. In the FATOORA portal (production), generate an OTP for the EGS unit.
2. In the platform console → Billing → ZATCA, register the unit with the OTP: the compliance CSID, the compliance checks, then the production CSID. The key and certificates are encrypted with `BILLING_ENCRYPTION_KEY`.
3. Issue a first real invoice (the owner's own test tenant) and confirm it clears.
4. Certificates expire: renew before expiry through the same screen (put the date in the calendar).

## 15. Moyasar go-live

1. Finish testing on staging with test keys: subscribe with mada `4201320111111010` (succeeds) and `4201320000311101` (insufficient funds), Visa `4111111111111111`, Mastercard `5421080101000000` and the failing `5105105105105100` (cardholder name of two words). Check that the 1.00 SAR verification shows as **voided** in the Moyasar dashboard, that the card appears in the tenant's billing page, and that the first invoice is charged.
2. **Verify** in the test run: Moyasar appends `?id=` to the callback URL and keeps our path (the return route depends on it), the form loads under the page's CSP with no console violations, and 3-D Secure completes and returns.
3. Moyasar activates the live account: switch Render to the live keys and the live webhook's secret token (§3.5), deploy, and subscribe an internal tenant with a company card. Refund that charge in the Moyasar dashboard and cancel the internal tenant (a dashboard refund isn't reflected in Dm HR's records, which is fine for this internal tenant only).
4. Apple Pay is not enabled (D88). Turning it on later needs Apple domain verification and Moyasar's Apple Pay setup, then `applepay` in the form's methods.
