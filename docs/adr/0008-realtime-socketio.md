# ADR-0008: Socket.IO as a non-critical delivery channel

**Status:** Accepted, 2026-12-08 · **Date:** 2026-12-08

## Context
Socket.IO is in the mandated stack for real-time features: in-app notifications, approval counters, job progress.

## Decision
- A separate `apps/realtime` service. The handshake is authenticated with the BetterAuth session and the membership.
- Rooms are assigned by the server (`u:{userId}:t:{tenantId}`).
- Events come from the worker through Postgres NOTIFY on a direct connection.
- Payloads contain IDs and counters only.
- Everything delivered is also stored in the database, so a missed event is recovered by fetching.

## Consequences
- One instance in v1. Horizontal scaling later needs a Socket.IO adapter (Postgres or Redis), decided in Phase 17.
