# ADR-0008: Socket.IO as a non-critical delivery channel

**Status:** Accepted, 2026-12-08 · **Date:** 2026-12-08

## Context
Socket.IO is in the mandated stack for real-time features: in-app notifications, approval counters, job progress.

## Decision
- A separate `apps/realtime` service. The handshake is authenticated with a 60-second **ticket** that the web app signs after resolving the BetterAuth session and the membership (amended in Phase 5, see below).
- Rooms are assigned by the server (`u:{userId}` and `u:{userId}:t:{tenantId}`).
- Events come from the worker through Postgres NOTIFY on a direct connection.
- Payloads contain IDs and counters only.
- Everything delivered is also stored in the database, so a missed event is recovered by fetching.

## Consequences
- One instance in v1. Horizontal scaling later needs a Socket.IO adapter (Postgres or Redis), decided in Phase 17.

## Amendment (Phase 5, 2026-12-08)
The handshake carries a signed ticket instead of the session itself:
- The web app resolves the session and membership in a Server Action (rate limited), then signs `{userId, tenantId, membershipId, sessionId, exp}` with HMAC-SHA256 and `REALTIME_TICKET_SECRET`. The ticket lives for 60 s and is fetched again on every reconnection.
- The realtime server verifies the signature and expiry only. It needs no access to identity tables, and the session cookie never goes to a second origin.
- A ticket that is still valid can't outlive a revocation for long: on `session_revoked` the server disconnects the user's (or the membership's) sockets, and reconnecting needs a new ticket, which the web app refuses once the session or membership is gone.
- The realtime server `LISTEN`s as the app role (no BYPASSRLS) on the direct host of `DATABASE_URL_APP`.

## Amendment (Phase 17, approved 2026-12-13)
Horizontal scaling needs no Socket.IO adapter (D84). Events come only from Postgres `NOTIFY`, which every instance receives, and each instance emits to its own rooms; revocations disconnect each instance's own sockets the same way. Clients use the WebSocket transport only, so no sticky sessions.
