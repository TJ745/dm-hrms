# ADR-0011: Private object storage with signed URLs

**Status:** Accepted, 2026-12-08 · **Date:** 2026-12-08

## Context
Employee documents, identity scans, payslips and statements are sensitive.

## Decision
- A private S3-compatible bucket in the same region (ADR-0006), with SSE encryption and versioning.
- Opaque keys `t/{tenantId}/{area}/{fileId}`.
- Uploads go directly to storage with a 5-minute pre-signed PUT, followed by server confirmation (size and magic bytes).
- Downloads use ≤ 5-minute pre-signed GETs issued after a permission check, and are audited.
- Generated documents become immutable when their parent record is locked.

## Consequences
- Files never pass through the app servers, and Server Actions keep their 1 MB limit.
- Malware scanning is added in Phase 17.
