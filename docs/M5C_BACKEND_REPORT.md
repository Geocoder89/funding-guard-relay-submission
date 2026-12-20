# M5c.2 offline backend report

The M5c MVP amendment is implemented on `feat/financial-intelligence` from `e565c54`. The decision service loads existing saved results. It uses the engine's stored measures without recalculating funding or changing current state.

## Implementation

- `packages/contracts/src/index.ts` adds strict request and ordering contracts. `apps/api/src/http/app.ts` exposes the route through the existing correlated error envelope.
- `apps/api/src/application/decisions.ts` shares compatibility checks with selection and adds coherent business-scoped reads. `services.ts` supplies the injected provider and process-local runtime.
- `intelligence-facts.ts` projects saved results and resolves rank to canonical stored alternative identity. `intelligence-claims.ts` builds server-rendered statements with fact paths. `intelligence.ts` validates provider ordering, enforces bounds and performs cache and freshness checks.
- The intelligence corpus, unit tests, HTTP request tests and PostgreSQL workflow tests cover grounded facts, refusal, fallback, cache identity and concurrent financial writes. The existing domain fixture import uses a NodeNext-compatible JSON import attribute for the API tests.
- AGENTS, README and the product, requirements, architecture, AI and implementation documents record the bounded scope. [M5c design](M5C_INTELLIGENCE_DESIGN.md)

## Example

```http
POST /api/decisions/decision-demo/intelligence
Content-Type: application/json

{"expectedSnapshotVersion":3}
```

Excerpt from the response shape for a provider-disabled revised Kitchen decision. The comparison ID below is illustrative. The full response includes facts, claims, warnings and limitations.

```json
{
  "decisionId": "decision-demo",
  "snapshotVersion": 3,
  "comparisonPlanId": "<canonical stored transfer hash>",
  "version": "decision-intelligence-response-v1",
  "origin": "DETERMINISTIC",
  "focus": null,
  "fallbackReason": "PROVIDER_DISABLED",
  "facts": {
    "proposal": {
      "postTransfer": { "totalObligationShortfallCents": 200000 },
      "exposureChanges": { "newlyExposed": { "totalAmountCents": 1500000 } }
    },
    "comparison": { "fundedAmountCents": 400000, "residualTargetGapCents": 0 }
  }
}
```

The original USD 4,000 transfer closes the Bathroom target gap while opening a USD 2,000 Kitchen account shortfall. The engine identifies USD 15,000 of newly exposed expected receipts through recorded prerequisites. A NEW_GAP claim cites the account's before/after gap row and a RECEIPT_EXPOSURE claim cites the deduplicated exposure changes. The stored split alternative contributes USD 2,000 each from Kitchen and Office. It closes the same target gap with zero residual target gap and introduces neither the shortfall nor the new receipt exposure. The COMPARISON claim uses the selected stored alternative's coverage and the proposal's same-account funding position. Eligibility and evidence warnings remain visible even if the mock omits them.

## Runtime and review limits

Absent, busy, timed-out or unavailable providers and over-limit or invalid payloads fall back to deterministic claims. Cache keys include the business, decision, versions, comparison, fact digest and provider protocol. The 64-entry ten-minute cache stores successful orderings only. Identical work coalesces, and an abort-ignoring provider retains the singleton execution slot. Late replies after timeout are discarded. Reads before and after inference are independent coherent reads. The final read is the freshness point, while a later financial write can still make a delivered response stale. Selection always uses its own atomic checks.

This is a synthetic prototype. Expected receipt exposure remains contingent. The catalogue offers comparable trade-offs and critical warnings rather than individualized recommendations. Fallback retains authoritative details even when provider limits prevent sending that package. The cache is process-local. No live inference was performed. No frontend, extraction ledger, dependency, schema or IAM changes were made. M5c.3 requires independent review.

## Validation

| Command                                   | Actual result                                                                                    |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `npm run check`                           | Passed lint, formatting, strict type checks, 670 standard tests and production builds            |
| `npm run check:database`                  | 123 tests passed in disposable schemas on the established isolated synthetic PostgreSQL instance |
| `npm run smoke:api`                       | Compiled API liveness and graceful shutdown passed                                               |
| `npm audit --audit-level=high`            | Zero vulnerabilities reported                                                                    |
| `npm audit --omit=dev --audit-level=high` | Zero vulnerabilities reported                                                                    |
| `git diff --check`                        | Passed                                                                                           |

**793 distinct tests passed**, preserving the 763-test baseline. The first full check found a lint issue in the provider projection, corrected by explicitly picking the allowed keys. The first PostgreSQL run demonstrated that the incompatible-decision test fixtures could not update immutable history. The tests now insert incompatible fixture records into their disposable schemas, preserving the production guard. The full reruns passed.

The read-only before/after comparison found matching directory entries, inodes, permissions and timestamps for the live extraction ledger. Nine slots remain consumed and all three remaining slots are untouched. No AWS request was made.

## M5c.2a independent review remediation

- **B01.** Dependency claims distinguish potentially affected obligations, affected milestones and contingent exposure. A receipt explanation requires a reachable milestone-to-receipt edge and the engine's exposed receipt ID. Milestone-only, received-receipt, cancelled-receipt and active-receipt fixtures cover both outcomes.
- **B02.** The mandatory Kitchen comparison names the USD 4,000 A-to-B proposal and the stored alternative's two USD 2,000 transfers. Both close B's USD 4,000 target. The proposal moves A's obligation shortfall from zero to USD 2,000 and identifies USD 15,000 in newly exposed expected receipts. The alternative introduces zero additional obligation shortfall and zero newly exposed receipts. Each receipt amount comes from the engine's deduplicated result. Partial alternatives retain residual gaps, and different transfer destinations cannot claim a shared funding objective. The comparison remains visible with a minimal valid provider ordering. Separate warnings retain existing gaps, reserves, restrictions and unresolved evidence.
- **B03.** `packages/contracts` exports the strict public `decision-intelligence-response-v1` schema and inferred response type. The backend validates its generated envelope and nested facts. Tests cover both origins, inconsistent identities, unexpected fields and separation from the provider payload. The existing provider ordering schema and protocol are unchanged.

The remediation changed the intelligence facts, claims and response service, shared contracts, focused intelligence tests and the M5c design and backend reports. No domain algorithm, financial write path, dependency, frontend or AWS integration changed.

### M5c.2a validation

| Command                                   | Actual result                                                                   |
| ----------------------------------------- | ------------------------------------------------------------------------------- |
| `npm run check`                           | Passed lint, formatting, strict types, 679 standard tests and production builds |
| `npm run check:database`                  | 123 tests passed on the established isolated synthetic PostgreSQL database      |
| `npm run smoke:api`                       | Compiled liveness and graceful shutdown passed                                  |
| `npm audit --audit-level=high`            | Zero vulnerabilities reported                                                   |
| `npm audit --omit=dev --audit-level=high` | Zero vulnerabilities reported                                                   |
| `git diff --check`                        | Passed                                                                          |

**802 distinct tests passed**, nine above the 793-test baseline. The extraction ledger matched before and after validation. All three remaining slots are untouched. No live inference occurred. Stop for independent review before M5c.3.
