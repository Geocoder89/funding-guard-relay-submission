# M5a offline evidence extraction

**Review target.** The uncommitted work on `feat/ai-evidence-extraction` starts at reviewed M4c merge `71b0bbeef1db11093e76336ab27bc05ceed51978`. The baseline had 532 standard tests and 86 isolated PostgreSQL tests. M5a delivers a synthetic offline workflow. R09 and M5 still require real Bedrock extraction and a separately approved live evaluation.

## What happens to a submitted source

1. The Evidence workspace captures source type, reference, verbatim text, observation timestamp, expected provider and portfolio version. It saves an immutable session intent before its single POST. The server defaults to disabled. Only an explicit server-side `EVIDENCE_EXTRACTION_MODE=mock` enables the exact Kitchen fixture in the normal executable.
2. A short repeatable-read transaction checks the expected version and reads only open bill IDs, project IDs and revision pointers. The server sends only the source and bill/project identifiers to the injected provider. The provider receives a separate fixed system instruction, output schema, token limit and abort signal. It has no database, financial or review tools.
3. The provider runs after that transaction has ended. Strict validation keeps a bounded source report. It uses BigInt decimal conversion, explicit currency tokens, absolute calendar dates, scoped identifiers and exact UTF-16 offsets. Populating the observation also requires a complete affirmative statement in a recognized order and one excerpt supporting it as a unit. A second statement, mismatched field, quote, negation or qualification prevents projection. All proposals remain unverified.
4. Under the business-row lock, the server checks the original version and captured references again. The shared manual/extraction writer creates one material pending record, advances the snapshot version once and validates the resulting snapshot in that transaction. Retrying a recognized database conflict repeats only the database work. A stale capture cannot be rebased.
5. The existing review path accepts an explicit correction or dismissal. For extracted records the target, verified amount, due date, reason and acknowledgement start empty. Confirmation appends an immutable revision and updates the current pointer. Original evidence, provider output and the human request remain separately inspectable. A discrepancy notice compares a reported outstanding USD amount only with the same current revision.

The exact wire fields, response envelope, HTTP errors, outcome codes and limits are in the [M5a HTTP contract](AI_DESIGN.md#m5a-http-contract). The endpoint creates evidence even for bounded inference failure when the captured state remains current. The provider identity, reported model and token usage, prompt/schema version, timestamps, latency, validation findings and parsed candidates live in extractionMetadata. extractedFields holds the projected observation or explicit unknowns. originalAiOutput contains the bounded raw string, JSON-string encoded so even malformed text can round-trip through PostgreSQL JSONB. Human edits use humanCorrections and the revision relation. Manual records retain their prior representation.

## Interim review and failure recovery

**Field association.** Presence in a long excerpt cannot establish which bill an amount belongs to. For example, a report of USD 10,000 outstanding is withheld when the source says the invoice total is USD 10,000 and the outstanding balance is USD 8,000. A model cannot omit the second clause by shortening its excerpt. Competing valid candidates and the full source remain visible. The narrow affirmative grammar accepts the clear Kitchen statement and exact single-statement amount meanings. A genuine supplier email can abstain because of a greeting, paraphrase, local date, punctuation or signature. Even an accepted statement can be false. The system establishes neither authorship nor financial truth.

**Application deadline.** The exact `503 EXTRACTION_DEADLINE` arises before persistence or inside the callback that must return for Prisma to commit. A throw after the pending write and version increment rolls both back. Deadline errors do not match the serialization/deadlock retry codes. Tests expire each of the three checks and inspect persisted state. The frontend keeps the rejected source across reload and permits reconsideration or a new manual submission. An unknown 503, database unavailability, mismatched status/code, broken response or client timeout still retains the uncertain intent. A **provider** timeout is distinct and can return 201 with a pending failure record.

**Lost response.** Submission is non-idempotent. Reload and reconciliation perform reads. Adoption requires matching source fields, observed instant, provider and original expected version, an advanced authoritative version, presence in that portfolio, and a fresh explicit acknowledgement. Adoption confirms an existing record only. Absence from a page supplies no proof of failure. Repeated clicks, reload and reconciliation do not dispatch another inference. Loss of session storage can lose the local record of the intent.

**Scope of blocking.** Selection blocking starts when the material pending record commits. The local app coordinates evidence mutations with decision recovery. The one-request guard is per process. A different client can acquire the business lock while inference runs. An accepted selection before evidence commits retains its historical meaning. PostgreSQL tests observe zero open inference transactions via pg_stat_activity and independently acquire the row with FOR UPDATE NOWAIT. Separate snapshot and revision changes each reject the stale write.

## Labelled offline evaluation

The checked-in corpus supplies synthetic source texts, deliberately chosen provider outputs/errors and expected dispositions. Each case runs through the deterministic validator and in a disposable HTTP/PostgreSQL fixture. The runtime demo mock separately recognizes one exact Kitchen text. These results measure application behavior on supplied model-like outputs. They provide no estimate of Claude accuracy.

| Measured property                        | Result                                                                                                                                                                                                                                                                                                  |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Messaged cases and expected dispositions | 21/21. Four EXTRACTED, eleven NEEDS_RESOLUTION, four INVALID_OUTPUT, one THROTTLED and one UNAVAILABLE. A separate accelerated-deadline integration case exercises TIMEOUT.                                                                                                                             |
| Single-statement exact matches           | 4/4 each for bill, project, compared revision, amount text, cents, meaning, currency, due date and excerpt. The four meanings were outstanding balance, invoice total, change and payment.                                                                                                              |
| Abstention                               | 17/17 expected abstentions produced unknown observation fields. Valid ambiguous proposals, including both bills and duplicate observations, remained in provenance.                                                                                                                                     |
| Traceability                             | 17/17 spans in retained validated candidates exactly matched source slices. The invented span was rejected. Bounded invalid raw output was preserved.                                                                                                                                                   |
| Adversarial coverage                     | Cross-bill amount/date substitution, total versus balance, mixed currencies/payments/adjustments, negation, supersession outside an excerpt, a quoted prior statement, a conditional and an instruction to confirm. Other cases cover missing fields, unsafe cents, malformed JSON and provider errors. |
| Financial invariants                     | Across the 21 corpus cases, zero unauthorized verified changes and zero successful selection bypasses. Tests compare obligations, revision pointers, accounts and policies, inspect revision/selection counts and attempt selection against the current pending snapshot.                               |
| Cost and latency                         | A local replay measured 0–7 ms per case including validation, at millisecond resolution. Mocks supplied no measured model token counts. Inference spend was USD 0.                                                                                                                                      |

The deadline test accelerates the 25-second timer, checks the abort signal and releases a deliberately late provider. Its response cannot overwrite the pending TIMEOUT record. An abort-ignoring provider holds the process inference slot until settlement. Manual submission still has its own independent path. The 20-open-bill limit uses a 21st reference as an overflow sentinel and abstains without inference. The 16 KiB raw-output cap protects persistence. A future network adapter must bound response consumption as well. Fees, rate limits and production network behavior have not been measured.

## Browser and financial verification

A local browser exercised the built React app against Express and a separately seeded disposable schema. At snapshot 2 it displayed the preserved source, offline mock label, exact excerpt, reported USD 10,000, verified USD 8,000 and a disabled confirmation button. After independently selecting the target, filling the amount, date and reason and checking the verification box, confirmation advanced to snapshot 3 with a new revision and the original report still visible. The local preview was closed and its schema cleaned up. [Pending review screenshot](m5a/pending-kitchen.jpg) · [Confirmed correction screenshot](m5a/confirmed-kitchen.jpg)

The isolated HTTP journey also reevaluates the USD 4,000 Kitchen-to-Bathroom transfer. It checks the USD 2,000 obligation shortfall, USD 15,000 newly exposed expected receipt, and a stored alternative of USD 2,000 each from Kitchen and Office. Selection uses that canonical stored plan ID. Exactly one simulated selection is recorded. Settled balances and reserve policy stay equal to the initial fixture. A separate frontend-client integration withholds a committed extraction response, reloads the store and adopts the record with one POST.

## Files for review

| Area                                 | Changed files                                                                                                                                                              |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shared contract                      | `packages/contracts/src/index.ts`                                                                                                                                          |
| Provider, validation and persistence | `apps/api/src/application/extraction-provider.ts`, `extraction.ts`, `evidence.ts`, `services.ts`                                                                           |
| API entry and configuration          | `apps/api/src/http/app.ts`, `apps/api/src/server.ts`                                                                                                                       |
| Client and workspace                 | `apps/web/src/api/evidence.ts`, `api/portfolio-response.ts`, `evidence/Evidence.tsx`, `evidence/store.ts`, `history/store.ts`                                              |
| Regression and evaluation            | `apps/api/test/extraction.corpus.ts`, `extraction.test.ts`, `extraction.database.test.ts`, `http.test.ts`; `apps/web/test/extraction.test.ts`, `frontend.database.test.ts` |
| Active documentation                 | `AGENTS.md`, `README.md`, `docs/AI_DESIGN.md`, `ARCHITECTURE.md`, `IMPLEMENTATION.md`, `REQUIREMENTS.md`, this report and the two screenshots under `docs/m5a/`            |

## Proposed M5b live evaluation, subject to owner authorization

Use a server-only Bedrock Runtime Converse adapter in us-east-1 with the US geographic inference profile `us.anthropic.claude-haiku-4-5-20251001-v1:0`. Use native structured output with a provider-compatible JSON schema for the same candidate shape, followed by the existing stricter Zod and semantic checks. Supply the fixed system instruction separately from the untrusted user payload. The adapter should bound bytes, use maxTokens 2048, pass the abort signal, disable SDK retries, record actual model/profile and returned usage, and classify throttling, incomplete output and provider errors. Check structured-schema and first-request latency compatibility before widening the evaluation. [AWS model card](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-anthropic-claude-haiku-4-5.html)

Grant the runtime role only non-streaming model invocation on the specific account/profile ARN and that foundation model's source and required US destination-region ARNs, with foundation-model access conditioned on the approved inference profile. Scope any required GetInferenceProfile read to that profile. Resolve the exact profile destinations and confirm organizational region controls before approval. Keep Marketplace onboarding and IAM administration outside the runtime role. [AWS geographic inference permissions](https://docs.aws.amazon.com/bedrock/latest/userguide/geographic-cross-region-inference.html)

Start with the clear Kitchen source. Require the correct fields and exact provenance, unmodified verified state and working human review before proceeding. Prelabel the remaining synthetic ambiguity and source-injection cases independently of model output. Cap the entire live run at 12 sequential requests, each at most 4,096 input tokens **including instructions and schema** and 2,048 output tokens. Preflight token counts and stop when a bound, deadline, safety check or budget fails. Count failed or aborted calls toward the cap. No automatic repair runs. Keep transport faults in offline injection. Record each result, including failures, per-field matches, abstentions, spans, latency, returned usage and actual cost separately from these mock results.

At the published US geographic planning rates of USD 1.10 per million input tokens and USD 5.50 per million output tokens, that ceiling is 49,152 input and 24,576 output tokens, approximately **USD 0.19** before tax. Reprice the selected region/profile, exchange rate and remaining C$10 inference allowance immediately before any authorized run. This estimate covers standard on-demand inference only. No SDK, AWS account operation, IAM permission or paid invocation was needed for M5a. [AWS Haiku geographic pricing table](https://aws.amazon.com/jp/blogs/news/amazon-bedrock-now-supports-japan-cross-region-inference/) · [Amazon Bedrock pricing](https://aws.amazon.com/bedrock/pricing/)

## Validation

December 2, 2026. Tests use the established loopback PostgreSQL service on port 15433 with an explicit DATABASE_TEST_URL and disposable schemas. Logs are local under `.cache/m5a`.

| Check                                     | Actual result                                                        |
| ----------------------------------------- | -------------------------------------------------------------------- |
| `npm test`                                | 574/574 standard tests in 21 files                                   |
| `npm test -- apps/web/test`               | 208/208 frontend tests in 8 files, included in the standard count    |
| `npm run check:database`                  | Prisma validation/generation and 116/116 PostgreSQL tests in 4 files |
| `npm audit --audit-level=high`            | Zero reported vulnerabilities                                        |
| `npm audit --omit=dev --audit-level=high` | Zero reported vulnerabilities                                        |

The 690 distinct passing tests preserve the 618-test baseline and add 42 standard and 30 database tests. During validation an existing M4c test detected an old decision remaining visible after evidence submission. Restoring the original decision invalidation order fixed the regression. The restricted sandbox initially prevented loopback/database access and npm registry resolution. The successful runs used the required access. A standalone web build encountered stale compiled workspace exports during development. The repository build compiles contracts before the web bundle.

The review gate is owner verification and independent architecture/source review. Stronger cross-client attribution would require a separately designed server request identifier or attempt ledger. Central concurrency controls, operational authentication, real model behavior and deployed availability remain outside this offline milestone.

## Owner validation

- npm run check: passed, including lint, formatting,
  strict type checks, 574 standard tests and production builds.
- npm run smoke:api: passed, including compiled backend
  liveness and graceful shutdown.
- git diff --check: passed.
- Owner screenshot and local archive source review: accepted.
- Existing npm configuration and Zod/Rollup warnings
  remain non-blocking.

Independent GitHub source and CI verification remain
required before merge.
