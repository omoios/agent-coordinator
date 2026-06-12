# `docs/adr/` — moved into the single decision registry

This directory previously held **one** ADR, `0001-run-store-and-data-boundary.md`,
on a separate numbering scheme that collided with the hexagonal ADR-0001 in
`docs/decisions/adr/` and was wrongly labelled "Legacy / superseded" (it was an
orthogonal, still-accepted decision).

**As of 2026-06-12 there is one ADR registry: [`docs/decisions/adr/`](../decisions/adr/).**

- `docs/adr/0001-run-store-and-data-boundary.md` → **moved to
  [`docs/decisions/adr/0009-run-store-and-data-boundary.md`](../decisions/adr/0009-run-store-and-data-boundary.md)**.

New ADRs go in `docs/decisions/adr/` and get a row in
[`docs/decisions/decision-log.md`](../decisions/decision-log.md). `test/node/doc-claims.test.ts`
fails the build if an ADR number is ever reused across registries.
