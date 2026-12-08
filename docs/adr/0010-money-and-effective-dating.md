# ADR-0010: Decimal money, effective dating, append-only ledgers

**Status:** Accepted, 2026-12-08 · **Date:** 2026-12-08

## Context
Payroll, leave, loans and settlements must be exact, auditable and reproducible for past periods (CALCULATIONS.md).

## Decision
- Money is stored as `numeric(19,4)` and calculated with decimal.js. Each line is rounded to 2 decimals, half-up.
- Assignments use `[effective_from, effective_to)` with btree_gist exclusion constraints. Configuration versions use `effective_from` only.
- Leave uses an append-only ledger plus a materialized balance row that is locked during updates.
- Payroll, settlement and loan records become immutable when locked (triggers). Corrections go through adjustments and reversals.
- Each run records the rule versions it used (`rules_snapshot`).

## Consequences
- Any past result can be reproduced and explained (calculation traces on every payslip line).
- Slightly more complex writes, all handled in the DAL.
