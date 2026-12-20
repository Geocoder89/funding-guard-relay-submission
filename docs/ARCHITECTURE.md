# Project Funding Guard — technical architecture

Version 0.2 | Owner-approved direction | November 26, 2026

## Boundaries and stack

Modular monolith: Node.js/strict TypeScript, Express REST, React/Vite, PostgreSQL/Prisma, Zod boundary schemas, Vitest/fast-check, npm workspaces, Docker Compose and GitHub Actions. Real Bedrock lives behind a narrow adapter with mocks for tests. No microservices, queues, optimizer, agent framework, banking connectors or production auth system.

HTTP adapters invoke application use cases, which load snapshots, call pure domain functions and persist results. Domain imports no Express, Prisma, React, Zod, AWS or LLM SDK. Contracts contain transport schemas without persistence dependencies. A future copilot invokes read-only previews, not saved-evaluation or selection endpoints.

```text
apps/api/src/          HTTP, application services, adapters, composition root
apps/web/src/          React portfolio, funding decisions, manual evidence and read-only history
packages/domain/src/   pure evaluator, dependency analysis and funding planner
packages/contracts/   shared transport schemas and response types
fixtures/              synthetic portfolios, evidence and AI evaluations
docs/                  approved contracts and delivery plan
infra/                 later conditional Terraform milestone
```

Use Node 24/npm 11 for foundation, four private workspaces and a committed lockfile when commits are authorized. CI uses npm ci. Prisma schema/client generation is implemented in M3a; the AWS SDK remains deferred. Serve built web assets from the API container when hosting is implemented.

## Money and persistence

Domain amounts and aggregates are checked JS safe-integer cents. Store cents as PostgreSQL bigint with checked conversion at repository boundaries, never raw bigint JSON. Date-only business dates are separate from UTC audit timestamps. Fixed demo dates: 2026-11-26 through 2026-12-25 inclusive. No implicit time/randomness in the domain.

M3a relational model: Business(version/currency), Project, Account, Obligation and immutable ObligationRevision, Milestone, ExpectedReceipt, canonical typed Dependency, versioned FundingPolicy, Evidence with extraction/review history, immutable Decision and separate DecisionSelection. Derive receipt prerequisites from edges; do not maintain another editable reference. Decision JSON holds immutable inputs/results/candidates. Normalize mutable financial records and integrity-critical relationships, not every generated explanation.

Use scoped foreign keys/uniqueness and nonnegative/range checks where applicable; validate typed edges and cross-business relationships. Only current verified revisions contribute confirmed obligations; pending material evidence enters risk metadata. Confirmation atomically appends a revision, advances its current pointer and bumps version. No ledger, payment execution or balance reservation.

## Concurrency and freshness

- Every decision-relevant writer locks the business row before reading/modifying relevant state and increments its version in the same transaction. Include new material evidence, extraction/risk metadata, reviews, balances, obligations, permissions, policies and graph changes.
- Read snapshot components in a coherent Repeatable Read transaction; save captured version and immutable payload. Later writes may make the result stale but must not mix versions within it.
- Selection uses a short transaction and the same business-row lock. With Read Committed, acquire the lock before reading current relevant rows. Check successful idempotent retries first, then compare the saved decision version to current state, verify engine/policy/as-of compatibility, block material unresolved evidence, revalidate the stored candidate and persist selection.
- Client plan amounts and version assertions are not authoritative. Bind to the stored candidate and its snapshot. A permissible partial plan requires explicit residual-gap acknowledgement.
- Unique idempotency scope: business, operation and key. Compare a canonical hash of decision/plan IDs, expected version and acknowledgements. Same successful request returns original response even after state changes; changed payload conflicts. Enforce at most one final selection per decision independently of the key.
- If update commits first, reject stale selection; if selection commits first, it remains a valid historical record that can later become outdated. Every state writer must obey the protocol. Selection does not bump financial version or reserve funds; separate choices are independent counterfactuals. No-plan results remain saved evaluations without selection.
- Retry whole transactions only for transient serialization/deadlock failures, with a small bound. Do not silently retry semantic stale-state conflicts. No network/LLM calls within transactions or locks. Engine changes require reevaluation of old candidates.

The business-wide lock intentionally trades concurrency for auditability in one synthetic business. Test with real PostgreSQL and separate connections, not only mocks.

## M3b REST surface and deferred routes

| Method/path                                | Purpose                                                                |
| ------------------------------------------ | ---------------------------------------------------------------------- |
| GET /api/portfolio                         | Coherent current snapshot                                              |
| POST /api/decisions/evaluate               | Save immutable evaluation, including no-plan results                   |
| POST /api/decisions/:id/select             | Select a permissible stored plan; no movement/reservation              |
| GET /api/decisions, GET /api/decisions/:id | History/details                                                        |
| GET /api/evidence                          | Bounded evidence history with source, corrections and revision linkage |
| POST /api/evidence                         | Bounded synthetic source and preserved manual observation              |
| POST /api/evidence/:id/review              | Explicit human confirm/dismiss with expected revision/version          |
| GET /health                                | Process liveness, no sensitive details                                 |
| POST /api/scenarios/evaluate               | Deferred stretch projection                                            |
| POST /api/copilot                          | Deferred stretch read-only preview orchestration                       |

Errors: 400 invalid input, 404 unknown scoped entity, 409 stale/idempotency conflict, 422 unselectable plan or invalid review (including `INVALID_FINANCIAL_CORRECTION`), 503 unavailable database or exhausted transient retry, 500 unexpected internal corruption/failure. Financial risk is a successful diagnostic result. Server selects the synthetic business; client business IDs are not authorization.

## Security and operations

Local PostgreSQL binds to loopback, uses a named volume and explicit development-only credentials from ignored .env. Include a healthcheck. Foundation validates Compose configuration without starting containers. Starting Docker or pulling images changes external Docker-managed state and needs separate approval.

Validate boundaries, limit request/document sizes, render source text safely, and give AI no verified-write tools. No secrets in source/logs/client bundles. Structured logs contain correlation ID, operation, version, outcome, latency/retries and bounded AI usage metadata, never raw source. Operational logs do not replace immutable history.

Conditional hosting remains ECS/Fargate, ECR, private RDS, Terraform and CloudWatch, plus ALB/HTTPS, restricted access and scoped IAM/Secrets Manager as needed. Price region and connectivity before provisioning: public-IP egress, endpoints or NAT require an explicit design. Use bounded runtime, AI request/token limits, alerts and verified teardown. C$50 is a planning ceiling, not a hard AWS cap.

GitHub Actions initially runs offline quality checks with read-only repository permissions and no AWS credentials. Future deployment can use scoped OIDC, only after separate approval. See IMPLEMENTATION.md and AI_DESIGN.md.

## M2a domain implementation

`types.ts` defines readonly milestone, typed edge and exposure contracts. `validation.ts` validates
and canonicalizes required graph arrays alongside the financial snapshot. `dependencies.ts`
performs iterative whole-graph cycle detection and iterative downstream BFS, retaining active
edges for explanation. `evaluateSnapshot` includes baseline exposure; `evaluateTransfers` adds
post-transfer exposure and receipt-set comparisons only for allowed movement. Engine version is
`m2a.0`. Financial formulas and selection gates remain in their existing modules. No runtime
dependencies, transport schemas, persistence or alternative generator were added for M2a.

## M2b domain implementation

`planner.ts` exposes `generateFundingAlternatives` through the domain index. It reuses snapshot
validation, baseline funding positions, checked money utilities and `evaluateTransfers` for every
nonempty unique candidate. No separate financial validator or formula engine is introduced.
`types.ts` defines donor diagnostics, coverage, candidate metrics and result contracts;
`validation.ts` parses the destination request with existing ID/reference rules. Engine version
is now `m2b.0`. Allocation and ranking remain deterministic pure domain code, with no infrastructure
imports or additional dependencies. M3a adds persistence adapters without changing domain behavior.

## M3a persistence foundation

The Prisma schema and migration live in `apps/api/prisma`; narrow adapters live in `apps/api/src/persistence`. `readFinancialSnapshot(client, businessId)` runs a read-only Repeatable Read transaction, captures the business version and current policy, maps current verified revisions and evidence risk metadata, checks bigint/date conversions and calls the existing public `evaluateSnapshot` validator. It returns the normalized snapshot or an explicit persistence error. It neither saves evaluations nor selects plans.

Each obligation requires one current revision through a composite foreign key `(businessId, obligationId, revisionId)`. That constraint and the business/current-policy constraint are deferred until commit for transactional bootstrap. SQL triggers reject updates/deletes of revision, policy and decision history and preserve original evidence fields. Typed dependencies use nullable endpoint columns with explicit foreign keys and an exclusive shape check. The domain remains responsible for whole-graph cycles, cross-type ID uniqueness, complete reserves, date alignment and safe aggregate arithmetic.

M3b writers must begin a short Read Committed transaction, execute `SELECT id FROM "Business" WHERE id = $1 FOR UPDATE` before reading mutable state, validate, append any history, change current pointers and increment `snapshotVersion` exactly once before commit. All writers—including evidence and policy/graph writers—use this same lock. Policy changes create a complete new version and its children before advancing the pointer; never append entries to a published version. SQL constraints alone do not enforce this writer protocol. Selection uses the lock but does not change the financial version or funds. No general locking helper or mutation service is introduced in M3a.

Synthetic seed bootstrap uses a separate advisory transaction lock because the business row does not yet exist. It is restricted to isolated local development/test databases with writers stopped, and refuses mismatched existing data. Database tests use disposable schemas and a controlled writer lock plus an observed blocked reader to verify coherence; M3b tests both selection/submission orderings and review/selection orderings with observed database locks. See M3A_REPORT.md for schema details, reproduction and limitations.

## M3b application services

`apps/api/src/http/app.ts` owns strict transport validation, bounded JSON parsing, correlation IDs and safe error responses. `application/services.ts` binds the server-selected synthetic business to portfolio, evaluation, selection, evidence and history use cases. `server.ts` composes the client/app, binds loopback and closes HTTP/database resources on signals. Shared Zod schemas and response types live in `packages/contracts`.

All pending manual evidence is material until confirmed or dismissed; matching submitted values or an exact excerpt never proves semantic correctness. Confirmation first validates persisted state, then validates a hypothetical replacement using the unchanged public domain evaluator. A request-induced invalid aggregate returns 422 `INVALID_FINANCIAL_CORRECTION` before writes; persisted or unexpected post-write corruption remains 500. Final validation and the transaction retain complete rollback protection. Original source/observations remain immutable, with separate human corrections and immutable resulting revisions.

Evaluation captures one coherent snapshot and saves the immutable result without advancing the financial version. Selection checks successful idempotent replay before freshness, validates the stored plan under the business lock, and inserts one immutable simulated choice without moving or reserving funds. See M3B_REPORT.md for exact contracts, hash semantics, transaction boundaries and deployment limitations. No schema or financial algorithm changes are part of this remediation.

## M4a frontend integration

M4a established the approved V5 shell and functional portfolio in `apps/web`; M4b and M4c extend that foundation as described below. Relative `GET /api/portfolio` calls go through Vite's loopback-only proxy on port 5173 to Express on port 3001. No permissive CORS, client database URL or public exposure is introduced. Financial result imports remain type-only. M4c additionally reuses existing runtime contract schemas and calendar-date validation; no financial evaluator or mock amounts are bundled.

Transport checks validate response shape, safe integers, dates, version/account correspondence and invalid-assessment branches without recalculating funding. React displays the server's funding positions, uncertainty/exposure and revision references. An AbortController plus request generation counter rejects late results; refresh hides previous data and a 15-second deadline exposes a retryable timeout. Navigation back to Portfolio mounts a fresh request. No background subscription claims current freshness.

Synthetic labels map business-demo accounts A/B/C to Kitchen/Bathroom/Office renovation. All other IDs use `Account <id>`; project IDs remain visible. This mapping is presentation-only, including safe handling of inherited object-property names. Native controls/semantic tables adapt V5 styles without importing its React Aria/Tailwind starter dependency tree.

**Pagination documentation correction:** `HistoryResponse<T>` in the existing shared contract is `{ items, next }`, where `next` is null or `{ beforeAt, beforeId }`. Pass both fields with optional `limit` on the next request. M3B_REPORT.md used `nextCursor`; that historical wording is incorrect and is preserved as history, not as the current integration contract. No API change is needed and M4a does not implement history retrieval.

## M4b funding decision integration

The funding screen composes proposals but does not calculate financial assessments. Response guards reuse M4a structures and check saved versions, account identities, exposures and plan records. Canonical matching groups exact integer-cent transfer records by endpoints to identify a unique server-issued plan ID; it generates no hashes or financial recommendations. Original and alternative roles may share one stored ID.

An application-owned store survives internal navigation. Proposal edits invalidate actionable evaluations. Before new selection, the client retrieves decision detail and checks selection/freshness without substituting a newer snapshot version. The server still revalidates atomically. A session-storage journal preserves the complete attempt before dispatch; uncertain outcomes lock new selections until recovery. Recovery retrieves detail and retries identical bytes/key even after snapshot changes. Reload keeps this journal, not arbitrary drafts. Storage denial blocks new selection rather than risking an unrecoverable request. Closing the tab or clearing browser storage loses local recovery context; inspect saved decision detail through the API before further action in that case.

History pagination remains `{ items, next }`, where `next` is `{ beforeAt, beforeId } | null`. Evidence and history UIs remain deferred.

## M4c manual evidence and history integration

The app owns separate decision-selection and evidence-mutation journals in session storage. A shared workspace gate prevents conflicting evidence/decision dispatches while a mutation or selection is unresolved. Selection replay semantics remain unchanged. Evidence mutations use the existing non-idempotent endpoints: complete parsed intents (including original source and expected versions) are persisted before dispatch, bounded once, and never automatically retried. Untrusted/unknown errors retain uncertainty. Read-only reconciliation scans history with both cursor components (up to 100 pages of 50 within a bounded request) and refreshes the portfolio; absence or matching text/version alone is never success proof.

Review reconciliation can identify an already-reviewed evidence record, preserving its actual correction/reason/revision even if another reviewer committed it. Submission uncertainty requires an explicit user choice to adopt an inspected existing matching record after the portfolio version has advanced beyond the submitted expected version, without claiming the original request succeeded. The version guard prevents an outstanding request from subsequently committing against the old expected state. No server-side idempotency is fabricated. A malformed journal remains blocked for manual investigation; session storage denial prevents dispatch. Synthetic source text is rendered as escaped text and is not logged.

Current portfolio facts are labelled current, not presented as historical compared-revision values. Review corrections start blank and reset on explicit refresh/version changes; the exact reviewed snapshot and revision are sent. Known matched evidence cannot be reassigned; unmatched evidence can resolve to an existing open target. Stale compared revisions cannot bypass backend confirmation guards, but safe dismissal/new-evidence remains available. Confirmation omits the optional mandatory field, preserving current mandatory status.

History uses generation-guarded pagination and separate fresh detail reads. Only saved inputs/results are rendered; selection records come from the server. A history record has no selection actions. Reassessment copies only its original request to the composer, clears acknowledgements and requires an explicit new evaluation against current information. Evidence mutation dispatch/completion invalidates actionable decisions and refreshes mounted views without optimistic updates or deleting selection-recovery journals.

## M5a extraction boundary

Express accepts a separate non-idempotent extraction request. A short repeatable-read transaction captures the expected business version and scoped open obligation references. An injected provider receives only bill/project identifiers and the untrusted source outside the transaction. After inference the existing business lock protects a second version/revision check and the shared pending-evidence write. The domain engine first sees the material evidence at commit. The process concurrency guard controls extraction capacity. Other clients may select or write during inference under their usual financial locks. The client journals extraction before dispatch and reserves a longer timeout for persistence. [Contract and recovery semantics](AI_DESIGN.md)

M5d adds narrowly guarded shared context recovery for the two-clause invoice-total and remaining-balance source. The application preserves raw provider output and records the exact source span it attached in optional, versioned provenance. Existing evidence records remain readable. Recovery retains both candidates for review. Only explicit human confirmation under the existing business lock can append a verified revision. [Live acceptance](M5D_EVIDENCE_INTELLIGENCE_LIVE_EVALUATION_REPORT.md)

## Grounded Financial Intelligence

The Funding decisions workspace uses the read-only `POST /api/decisions/:id/intelligence/narrative` endpoint. The request carries the expected snapshot version, optional canonical comparison ID and `BASELINE` or `EXPLAIN` mode. Short coherent reads enforce business scoping, snapshot freshness and engine compatibility. Optional inference runs outside database transactions. The server validates the provider's references against the authorized claim catalogue, then renders the narrative, exact financial facts and mandatory warnings from the saved evaluation. The process-local cache is separate from selection and evidence review.

The browser starts with the deterministic narrative. An explicit explanation request can apply mock or Bedrock prioritization when configured. Decision and comparison identity changes and known stale or incompatible decisions invalidate obsolete results. Provider failures fall back to the deterministic narrative. The live V2 configuration is disabled by default and uses a separate ledger for bounded evaluation. [M5c design](M5C_INTELLIGENCE_DESIGN.md) · [V2 live acceptance](M5C_INTELLIGENCE_V2_LIVE_EVALUATION_REPORT.md)
