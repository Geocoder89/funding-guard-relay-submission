# M3b — transactional API and independent-review remediation

Date: 2026-11-28. Branch: `feat/transactional-api`. Reviewed PR #6 baseline:
`86e8ee9452fca4b1cbc4dac4fce9ca9f8404307d`. M3a PR #5 merged at
`8d995e6b8ce74662e8d726eab4abc7001b80000d`.

Status: remediation implemented; local validation results below. Stop for independent
review. No commit, push, merge, M4, AI integration or infrastructure work is authorized.
The owner's baseline was 332 standard tests and 68 PostgreSQL tests, passing production
compilation/runtime checks and clean audits, with successful GitHub Actions. Those remote
results apply to the reviewed baseline, not this uncommitted remediation.

## Architecture and scope

The API remains a modular monolith. `http/app.ts` handles HTTP validation, correlation IDs,
JSON limits and safe errors; `application/services.ts` binds a fixed server-selected
`business-demo` to narrow application use cases. `application/decisions.ts` invokes the
existing pure evaluator/planner and records immutable results and selections.
`application/evidence.ts` preserves manual observations and performs explicit human reviews.
`application/transaction.ts` owns business locking, checked version increments and bounded
transient retries. Persistence adapters map PostgreSQL bigint/date values to domain contracts.
`server.ts` owns environment configuration, loopback listening and graceful shutdown.
`packages/contracts` exposes reusable Zod schemas and typed responses for future UI use.

No financial formulas, dependency traversal, planner ranking, Prisma schema or migration
changed in this remediation. No dependencies were installed or changed. M3b uses the existing
Express/Zod/Prisma/pg stack and Node HTTP in tests; workspace dependency declarations connect
API → contracts → domain. The reviewed Prisma 7 configuration, scoped Effect override and
tsx version remain unchanged. Historical milestone reports remain unchanged.

## Endpoints and contracts

All POST requests require `Content-Type: application/json`. Unknown body fields are rejected.
The JSON body limit is 64 KiB. IDs are bounded to 64 characters; money uses safe integer cents.
The business is selected by the server, never by a client field.

| Endpoint                         | Success | Contract                                                                                                                                                                         |
| -------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /health`                    | 200     | `{ "status": "ok" }`; process liveness only, no database readiness check                                                                                                         |
| `GET /api/portfolio`             | 200     | `{ snapshot, evaluation, obligationRevisions }`; coherent financial facts, policy/version/horizon, domain findings and current revision IDs; no original evidence text/AI output |
| `POST /api/decisions/evaluate`   | 201     | `{ transfers, alternativeDestinationAccountId }`; saves/returns immutable `SavedDecision`, including diagnostic, partial and no-plan outcomes                                    |
| `POST /api/decisions/:id/select` | 200     | `{ planId, expectedSnapshotVersion, acknowledgements: { residualPortfolioGaps } }` plus `Idempotency-Key`; stable `SelectionResponse` for both creation and replay               |
| `GET /api/decisions`             | 200     | Bounded `{ items: DecisionDetail[], nextCursor }`                                                                                                                                |
| `GET /api/decisions/:id`         | 200     | `{ decision, selection, current: { snapshotVersion, stale } }`; current indicators separate from immutable facts                                                                 |
| `GET /api/evidence`              | 200     | Bounded `{ items: EvidenceResponse[], nextCursor }`, including original source/observation, corrections, review and revision linkage                                             |
| `POST /api/evidence`             | 201     | Manual source, observation and expected version; returns `{ evidence, snapshotVersion }`                                                                                         |
| `POST /api/evidence/:id/review`  | 200     | Discriminated `CONFIRM`/`DISMISS` request, expected version/revision and reason; returns `{ evidence, snapshotVersion }`                                                         |

History queries accept `limit` (1–50, default 20) and paired `beforeAt`/`beforeId` from
`nextCursor`; ordering is descending recorded timestamp then ID. Dates are calendar ISO
`YYYY-MM-DD`; audit timestamps are ISO datetimes. Evaluations accept at most 50 transfers,
positive cents and explicit nullable alternative destination. An empty transfer list can
request alternatives, but never fabricates a selectable empty plan.

`SavedDecision` contains `id`, `snapshotVersion`, `policyVersion`, `engineVersion`, `asOf`,
`horizonEnd`, `recordedAt`, `inputs: { snapshot, request }` and
`results: { original, alternatives, plans }`. Domain findings are retained exactly. Stable
plan IDs hash canonical transfer tuples: merge identical source/destination pairs with checked
addition, sort by source then destination, and SHA-256 the JSON tuples. Equivalent original
and alternative plans share an ID while retaining both roles. Stored diagnostic plans still
require selection revalidation.

Example evaluation body on the initial fixture:

```json
{
  "transfers": [{ "sourceAccountId": "A", "destinationAccountId": "B", "amountCents": 400000 }],
  "alternativeDestinationAccountId": "B"
}
```

Use a returned decision ID in the selection URL and a returned plan ID in this body
(`returned-plan-id` below denotes that actual value):

```json
{
  "planId": "returned-plan-id",
  "expectedSnapshotVersion": 1,
  "acknowledgements": { "residualPortfolioGaps": false }
}
```

Send `Idempotency-Key: demo-selection-1`. The response has exactly `id`, `decisionId`, `planId`,
`selectedAt`, `acknowledgements` and `simulated: true`; generated IDs/timestamps come from the
persisted selection. Neither creation nor replay includes a newly computed current state.

Example manual evidence submission before any financial mutation:

```json
{
  "expectedSnapshotVersion": 1,
  "sourceType": "SUPPLIER_EMAIL",
  "sourceReference": "synthetic/email",
  "originalText": "Outstanding USD 10000 due 2026-12-01.",
  "observedAt": "2026-11-26T12:00:00Z",
  "observation": {
    "candidateObligationId": "bill-a",
    "comparedRevisionId": "bill-a-revision-1",
    "amountCents": 1000000,
    "amountMeaning": "OUTSTANDING_BALANCE",
    "currency": "USD",
    "dueDate": "2026-12-01",
    "excerpt": "USD 10000",
    "ambiguities": []
  }
}
```

Source types: `MANUAL_NOTE`, `SUPPLIER_EMAIL`, `INVOICE`; source reference max 500 characters,
original text max 32,000, excerpt max 4,000, ambiguities max 20 entries of 300 characters each.
Identity, compared revision, amount, currency, due date and excerpt can explicitly be null
where unknown. Amount meanings also include `INVOICE_TOTAL`, `CHANGE`, `PAYMENT`, `UNKNOWN`.
A supplied excerpt must occur in the source, but this only checks provenance, not semantics.
Clients cannot set materiality, status, business, verified state or AI output.

For the returned evidence ID, confirmation after submission (version 2) is:

```json
{
  "action": "CONFIRM",
  "expectedSnapshotVersion": 2,
  "expectedRevisionId": "bill-a-revision-1",
  "reason": "Verified replacement outstanding balance",
  "correction": {
    "obligationId": "bill-a",
    "currency": "USD",
    "amountMeaning": "OUTSTANDING_BALANCE",
    "outstandingAmountCents": 1000000,
    "dueDate": "2026-12-01"
  }
}
```

Alternatively, before confirmation, dismiss with
`{ "action": "DISMISS", "expectedSnapshotVersion": 2, "expectedRevisionId": "bill-a-revision-1", "reason": "Duplicate message" }`.
Use null expected revision only when the evidence has no matched obligation. Review reasons
are required and bounded to 2,000 characters. `mandatory` is an optional explicit human
correction; omission preserves the verified flag. The review response includes the original
source and observation, full human correction request, review reason/time, status and resulting
revision ID (null for dismissal). Both successful paths advance the version to 3.

Errors use `{ "error": { "code": "INVALID_FINANCIAL_CORRECTION", "correlationId": "..." }`,
with a server-generated `X-Correlation-Id`. 400 covers malformed/oversized JSON and strict
schema failures; 404 unknown scoped entities; 409 stale versions/revisions, incompatible
decisions, idempotency conflicts or a second final selection; 422 validly shaped but invalid
review operations, invalid financial corrections or unselectable plans; 503 unavailable
database/exhausted transient retries; 500 unexpected internal failures/corruption. Raw
exceptions, request hashes, connection strings and document content are not returned in errors.
Financial risk and infeasibility are successful diagnostic evaluations, not HTTP failures.

## Transactions, evidence and freshness

Snapshot/portfolio reads use read-only Repeatable Read, including revision references from
the same snapshot. Evaluations use that exact captured snapshot throughout calculation and
save its immutable payload afterward. A concurrent writer can make a saved evaluation stale,
but cannot mix versions within it. Saving an evaluation does not change financial version.
Decision detail/history use Repeatable Read for historical records and current indicators.

Every submission, review and selection uses a Read Committed transaction and parameterized
`SELECT id FROM "Business" WHERE id = $1 FOR UPDATE` before reading mutable state. Financial
writers validate expected version/revision, preserve history, increment the version once and
validate the resulting snapshot before commit. Selection uses the same lock without changing
version or balances. PostgreSQL uniqueness and immutable-history triggers remain defense in
depth. All future writers must follow this protocol; SQL constraints alone cannot enforce it.

Every unverified manual observation is material, even if its fields match verified data or
its excerpt is an exact source substring. This deliberately accepts false positives and an
extra human review step. Submission preserves source and fields with `origin: MANUAL`, null
original AI output and `PENDING_REVIEW`; it never changes the bill. Only an explicit review
resolves this risk. The material flag remains part of provenance; resolved status removes the
unresolved-evidence gate.

Confirmation requires an existing open obligation, current compared revision, resolved USD
outstanding balance and valid due date. Unknown identity can be explicitly resolved; a known
match cannot silently be reassigned. It first validates persisted state, then substitutes only
the requested amount/date/mandatory flag in a hypothetical snapshot and calls the unchanged
public domain validator. Invalid aggregate arithmetic caused by that correction returns 422
`INVALID_FINANCIAL_CORRECTION` before writes. Pre-existing corruption and unexpected final
snapshot failures remain 500. No broad catch converts persistence errors into client errors.

A valid confirmation appends an immutable revision, advances the current pointer, records human
corrections and review provenance, marks evidence confirmed and advances business version once.
It replaces $8,000 with $10,000; it never adds $10,000 to the old amount or creates a duplicate
bill. Dismissal retains source/reason and advances version without a revision or bill change.
Repeated/stale reviews fail. All writes, including any unexpected post-write failure, roll back
atomically. Original source, observation and prior revisions remain available in history.

Selection checks stored successful replay first, then the immutable decision/plan, existing
final selection, expected/current/saved versions, engine/policy/currency/horizon compatibility,
and canonical plan ID. Under the lock it loads current state and re-evaluates stored transfers.
Invalid, prohibited, evidence-blocked or new/worsened-gap plans cannot be selected. Residual
portfolio gaps require acknowledgement; that acknowledgement never overrides hard constraints.
Selection records one independent simulated choice and neither moves nor reserves money.

Whole transactions retry only PostgreSQL `40001`, `40P01` and Prisma `P2034`, at most three
attempts. Exhaustion is 503 `TRANSACTION_RETRY_EXHAUSTED`. Semantic failures are not retried.
Interactive transactions have a 15-second timeout and 5-second acquisition wait. No provider
or network calls occur while locks are held.

## Idempotency

The successful-selection uniqueness scope is `(business, SELECT_DECISION, Idempotency-Key)`;
keys are 1–200 alphanumeric/underscore/hyphen characters. The request hash is SHA-256 over a
fixed JSON tuple `[decisionId, planId, expectedSnapshotVersion, residualPortfolioGaps]`,
independent of incoming object property order. New semantic fields must extend this tuple.

Same key plus same semantic request returns the original persisted response and HTTP 200,
even after subsequent financial updates. Changed semantics with the same key return 409
`IDEMPOTENCY_CONFLICT`. A different key cannot create a second final selection for a decision
(`DECISION_ALREADY_SELECTED`). Failed attempts create no success record and do not consume a
key. Current/stale indicators belong to separate history/detail responses, not replay output.

## Independent-review findings and remediation

- **P1, manual materiality:** matching observation fields previously bypassed review even when
  the source said $10,000 and the observation claimed $8,000. Pending manual evidence is now
  always material. The misleading test was replaced with four cases covering contradictory
  and matching fields, with exact and missing excerpts. Each attempts selection, verifies
  rejection, unchanged verified revisions, preserved source/observations and null AI output.
- **P2, invalid correction:** a safe individual amount can overflow a financial aggregate.
  The service now distinguishes this request-induced failure from persisted corruption using
  validated baseline plus hypothetical replacement. Service and real HTTP tests assert stable
  422 and complete unchanged state. Separate corruption tests preserve 500, including an
  injected post-write failure proving revision, pointer, evidence, account and version rollback.
- **P2, review/selection concurrency:** real PostgreSQL tests now cover confirmation first
  (waiting selection rejects stale version) and selection first (pending evidence blocks it,
  then waiting confirmation commits). Final revision pointer/amount, revision count, version
  and zero selections are checked; retrying the old decision is stale. Existing submission/
  selection orderings, identical/different-key races and concurrent-review tests remain.

Ordering uses separate database connections and observed ungranted locks in `pg_locks` joined
to `pg_stat_activity`, scoped to each test's application name. An advisory gate on revision
insertion proves the first reviewer holds the business lock. For selection first, an exclusive
lock on `DecisionEvaluation` holds its read after the business lock; observing the second
transaction's transaction-ID wait proves it cannot review yet. Releasing each gate lets the
operations finish in the established order. No arbitrary sleeps establish order. Deadlines
only fail a test that never observes the expected lock. Test-only gates/faults stay inside
disposable schemas and add no production hooks.

## Validation

The initial focused sandbox run could not connect to loopback PostgreSQL (`EPERM`), so no
workflow assertions ran. The authorized rerun with local network access passed all 38 workflow
tests. Tests use only the existing isolated synthetic database on port 15433 and create/drop
their own random schemas; no existing schema or volume is reset. Missing `DATABASE_TEST_URL`
continues to fail explicitly during setup and never silently skips tests.

Final local validation completed successfully:

| Command                                                                                                                           | Result                                                                                                                                |
| --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run check`                                                                                                                   | Passed: Prisma generation, lint, formatting, strict type checks, 332/332 standard tests (12 files), backend and web production builds |
| `DATABASE_TEST_URL=postgresql://funding_guard:synthetic_local_only@127.0.0.1:15433/funding_guard_m3a_test npm run check:database` | Passed: schema validation/generation and 76/76 PostgreSQL tests (2 files), including fresh migration deployment                       |
| `npm run smoke:api`                                                                                                               | Passed: compiled backend liveness and graceful shutdown                                                                               |
| `npm audit`                                                                                                                       | Passed: 0 vulnerabilities                                                                                                             |
| `npm audit --omit=dev`                                                                                                            | Passed: 0 vulnerabilities                                                                                                             |
| `git diff --check`                                                                                                                | Passed: no whitespace errors                                                                                                          |

Total: **408 passing tests** (332 standard + 76 PostgreSQL), eight additional database cases
relative to the reviewed baseline. The focused 38 workflow tests are part of the 76 and are
not counted twice. Both audit commands initially failed in the sandbox because registry DNS
was unavailable; authorized network-enabled reruns completed successfully. npm emitted the
existing user configuration warning about `python`; it did not affect any check. No dependency
versions or lockfile entries changed. Final documentation formatting and diff checks were rerun
after recording results. GitHub Actions has not run on this uncommitted remediation.

## Build, operations and limitations

Use Node 24/npm 11. Follow README migration/seed steps with an explicit synthetic
`DATABASE_URL`. `npm run build:api` generates Prisma and compiles domain, contracts and API;
`npm run build` also builds the empty web entry. Production imports resolve compiled workspace
JavaScript; source tooling uses an explicit development condition/Vitest aliases. Start with
`DATABASE_URL=... PORT=3001 npm run start --workspace @funding-guard/api`; development uses
`npm run dev --workspace @funding-guard/api` with the same environment. No implicit `.env`
loading occurs. `npm run smoke:api` runs the compiled server with plain Node, checks `/health`
and SIGTERM shutdown without requiring a database connection.

SIGINT/SIGTERM close HTTP and disconnect Prisma; remaining HTTP connections are closed after
15 seconds. Structured logs contain correlation ID, operation, status, latency and available
snapshot version, never raw documents/request bodies/credentials. The fixed loopback bind and
lack of authentication are deliberate local prototype constraints. Public hosting still needs
an approved bind/proxy/access-control design, TLS, secret handling, readiness checks, operational
monitoring and a separately approved priced deployment. Liveness is not database readiness.

Keep Prisma generation and migrations in a build/release environment with development tooling;
a runtime-only install is not sufficient to perform those steps. No fresh deployment image or
production database was validated here. The PostgreSQL tag is not digest pinned; existing
M3a dependency/build limitations remain documented in its historical report. Audit results are
a point-in-time package check, not proof against all vulnerabilities. Business-wide locking
trades concurrency for auditability; no load/capacity claim is made. Retention, auth, tenancy,
public API hardening, editable policies/graphs and production operations are deferred.

Existing databases from the old prototype may contain pending manual evidence marked
nonmaterial; this change does not rewrite historical evidence or bypass immutability triggers.
The seeded test fixture has no such pending records; retained application data was not migrated. Any retained nonmaterial pending
manual records must be explicitly reviewed/dismissed before operational reuse; a general data
migration is outside this remediation. UI and AI integration must not assume legacy flags were
semantic verification.

## Remaining M4 and M5 integration

M4 remains unauthorized. When approved, consume shared contracts and build portfolio, evidence,
simulation and history screens. Display fixed dates, original source, proposed fields and human
corrections distinctly; safely render untrusted text. Refresh versions/revisions after review,
re-evaluate stale decisions, retain idempotency keys across equivalent retries, and show target
residual separately from other portfolio gaps. Never imply selection moved or reserved funds.
Provide manual workflows and clear 400/409/422/503 handling, including invalid correction errors.

M5 remains unauthorized. Add the real Bedrock adapter and mock providers, explicit extraction
attempt/provenance storage as needed, semantic discrepancy checks and bounded offline/live AI
evaluations under AI_DESIGN.md. Validate model output as untrusted proposals; retain manual
fallback and the conservative pending-evidence gate. AI cannot confirm, dismiss, approve or
write verified facts. Any resulting metadata writer must use the business lock/version protocol;
provider calls must occur outside transactions, with freshness checked when storing results.
No AI provider interface or extraction implementation was introduced here.

## Product-owner explanation and review points

On recorded data, A can contribute $4,000 to B. A supplier message makes that observation
unverified and blocks new choices until a human confirms or dismisses it. Confirmation replaces
the $8,000 bill with $10,000. The original transfer then leaves a $2,000 shortfall and exposes a
possible $15,000 receipt; it does not prove that receipt is lost. The unchanged planner proposes
$2,000 from A and $2,000 from C. Recording that choice preserves the old and new evaluations,
returns the same result on retry, and changes no cash. Concurrency checks ensure the choice
cannot slip through using stale facts while review commits.

Independent review should focus on conservative evidence gating, attribution of invalid
corrections versus corruption, real lock observations/final-state assertions, and retained
transaction/idempotency guarantees. All later milestones require separate authorization.
