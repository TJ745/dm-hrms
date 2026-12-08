# ADR-0006: Single region and standard-Postgres portability

**Status:** Accepted, 2026-12-08 (D19) · **Date:** 2026-12-08

## Context
- The target market is Saudi Arabia only (D3).
- Neon has no Middle East region; the closest are Frankfurt and London.
- The PDPL has no general data-localization requirement, but transfers outside the Kingdom need appropriate safeguards (SDAIA's transfer regulation, standard contractual clauses) and a risk assessment.
- Some regulated customers may require hosting inside the Kingdom.

## Decision
- Run everything (database, app containers, object storage, email) in **one region: Frankfurt (aws-eu-central-1)**.
- Complete the PDPL transfer safeguards before launch: processor agreements and SCCs, a documented transfer risk assessment, and disclosure in the privacy notice.
- Use only standard PostgreSQL features in production code (no Neon-only features at runtime), so a deployment hosted in Saudi Arabia on another Postgres provider stays possible for regulated customers later.
- The production compute is always on.

## Consequences
- Latency from Saudi Arabia to Frankfurt is acceptable for this application, because each server's database round trips stay within the region.
- A future in-Kingdom deployment would be a separate installation, not part of the shared multi-tenant platform. That would need the owner's approval.
