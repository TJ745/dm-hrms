# ADR-0007: pg-boss and the transactional outbox

**Status:** Accepted, 2026-12-08 · **Date:** 2026-12-08

## Context
The system needs reliable notifications, scheduled jobs (accrual, reminders, escalation, dunning) and long-running tasks (payroll, PDFs, exports). pg-boss was approved in D16. Neon's pooler doesn't support LISTEN/NOTIFY or session-level features.

## Decision
- The DAL writes `outbox_event` rows in the business transaction.
- A relay job moves outbox events into pg-boss queues.
- Handlers are idempotent, retried with backoff, and failed jobs go to a dead-letter queue.
- pg-boss runs in the worker on a **direct** (unpooled) connection, in its own schema and role.

## Consequences
- No lost or phantom side effects. No Redis in v1.
- The worker must stay running (always-on compute, ADR-0006).
- pg-boss on Neon is verified in Phase 4 spike 5.
