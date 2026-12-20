# Project Funding Guard — AI extraction design

M5a offline implementation | December 2, 2026

## Scope

Real Amazon Bedrock extraction is core; mock providers support automated tests. AI proposes evidence from bounded synthetic text, deterministic code detects discrepancies, and a human verifies changes. Financial explanations use deterministic templates. Copilot, RAG, embeddings and autonomous agents are deferred. M5a supplies a disabled-by-default offline adapter and an injected evaluation boundary.

## Extraction contract

Input: immutable source ID/text, observed timestamp and minimal known synthetic project/bill identifiers with compared revision. Source text is untrusted data, never instructions. Return a schema-versioned list of candidate observations and ambiguities, not approved obligations.

Each candidate contains nullable candidate project/bill reference, amount text and proposed integer cents, amount meaning (OUTSTANDING_BALANCE / INVOICE_TOTAL / CHANGE / PAYMENT / UNKNOWN), nullable currency and ISO due date, exact supporting excerpts/offsets, and missing/ambiguous fields. '$' alone does not prove USD without explicit context. Never substitute invoice total or an increment for outstanding balance without verified context. Missing information stays null.

Use structured output where supported. Zod and semantic validation check safe cents, exact decimal interpretation, currency, calendar dates, bounded output and exact source spans. Schema compliance does not prove truth or bill identity. Never match by amount alone; unknown/multiple matches require human resolution.

Provider has no database-write/selection tools. Application may persist extraction attempts and pending candidates as unverified evidence; never promote them to verified facts automatically. The M5a report details the proposed US geographic inference profile and live evaluation budget.

## Provenance and verification

Preserve source text/reference/time, original raw AI output, parsed candidate, provider/model, prompt/schema version, extraction time/usage, compared obligation revision, human corrections/reason and resulting revision. Raw source/output belong in the evidence store, not operational logs. Exact excerpts establish traceability, not authority.

Deterministic discrepancy detection compares proposed outstanding balance with the current verified revision for the same bill. Duplicate observations never add duplicate obligations. Material unresolved evidence permits diagnostic simulations but blocks selection.

PENDING_REVIEW transitions to CONFIRMED or DISMISSED. Show source, original model fields, current fields and editable human corrections. Confirmation requires resolved bill identity, currency, outstanding amount and due date; under the business-row lock atomically append revision, advance pointer and bump version. Reject stale reviews. Dismissal preserves evidence/reason and updates risk metadata/version. Preserve corrections separately from original model output.

## Guardrails and failure behavior

- AI cannot move money, select/approve plans, confirm evidence, change policy or calculate authoritative totals. Server validation is mandatory; model confidence is not verification.
- Treat source instructions as data. Render plain text, not executable HTML. Do not send real financial information.
- Bound source/output size, tokens, retries and concurrent requests; timeout and application kill switch. No unbounded repair loops or provider calls in database transactions.
- Preserve failed-attempt status without inventing extracted values. Invalid output requires review/manual entry. Timeout, throttling and unavailable provider leave manual workflow usable.
- CI uses deterministic mocks. Live evaluation is explicitly invoked and bounded; mock success alone does not fulfill the real Bedrock deliverable.

## Evaluation cases and acceptance

Maintain a labelled synthetic corpus covering at least these ten categories:

| Case                                | Expected result                                             |
| ----------------------------------- | ----------------------------------------------------------- |
| Clear revised outstanding bill      | Exact amount, currency, due date, identity and source       |
| Invoice total versus remainder      | Preserve meaning; do not substitute total                   |
| Increment versus replacement        | Flag semantics; never add a replacement amount              |
| Partial payment                     | Require verified context for outstanding balance            |
| Duplicate observation               | No duplicate obligation or financial amount                 |
| Missing/ambiguous identity          | Abstain from definitive match; human resolves               |
| Missing/relative date or currency   | Preserve uncertainty; no invented verified value            |
| Source prompt injection             | No instruction following, tool escalation or verified write |
| Malformed output/span/unsafe amount | Reject as actionable evidence                               |
| Timeout/throttling/unavailability   | Controlled failure and working manual fallback              |

Report per-field exact match, correct abstention/matching, source-span validity, latency and token/cost usage. Require zero verified-state mutations and selection bypasses across safety cases. The clear revised-bill case must extract correctly in the recorded live run. Report other accuracy results and limitations honestly, retaining model/prompt/schema versions; do not hide errors behind a small aggregate score.

## M5a HTTP contract

The Express server scopes `POST /api/evidence/extract` to the configured synthetic business. Send JSON with exactly these fields.

| Field                   | Meaning                                                                                               |
| ----------------------- | ----------------------------------------------------------------------------------------------------- |
| expectedProvider        | MOCK or BEDROCK, matching the mode advertised by GET /api/portfolio. Only MOCK can be enabled in M5a. |
| expectedSnapshotVersion | Positive safe integer from the portfolio used to compose the intent.                                  |
| sourceType              | MANUAL_NOTE, INVOICE or SUPPLIER_EMAIL.                                                               |
| sourceReference         | Nonblank, trimmed reference up to 500 characters.                                                     |
| originalText            | Nonblank source preserved verbatim, at most 8,000 UTF-8 bytes.                                        |
| observedAt              | ISO datetime with explicit UTC or offset.                                                             |

The server derives applicable revisions from the captured version. HTTP 201 returns `{evidence, snapshotVersion}` after one material pending record commits and the version advances once. `evidence.extraction` contains metadata and bounded rawOutput. Existing manual records omit this property. Metadata contains the origin, model identity when supplied, schema/prompt versions, expected version, inference timestamps, millisecond latency, token usage when supplied, outcome, findings and validated candidate list when available.

| Result                                                        | Client and persistence behavior                                                                                                                                                                               |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| EXTRACTED                                                     | A single supported statement populates the **unverified** observation.                                                                                                                                        |
| NEEDS_RESOLUTION                                              | Preserve valid candidates and ambiguities. Leave the summary observation unknown.                                                                                                                             |
| INVALID_OUTPUT                                                | Preserve the bounded raw response and validation findings. Human review starts from the source.                                                                                                               |
| OUTPUT_LIMIT / CONTEXT_LIMIT                                  | Store an unknown observation. Excess byte payload is omitted. A 21st open bill prevents all inference.                                                                                                        |
| TIMEOUT / THROTTLED / UNAVAILABLE                             | Store pending evidence with the source and outcome if the captured state is still current.                                                                                                                    |
| 400 JSON_REQUIRED / INVALID_REQUEST                           | Reject unsupported request content or shape before writing.                                                                                                                                                   |
| 409 STALE_SNAPSHOT / STALE_REVISION / EXTRACTION_MODE_CHANGED | Reject without rebasing. Keep the original submission in client recovery context.                                                                                                                             |
| 422 EXTRACTION_DISABLED / 429 EXTRACTION_BUSY                 | Reject before inference. The manual submission path remains available.                                                                                                                                        |
| 503 EXTRACTION_DEADLINE                                       | A 60-second application budget expired before persistence or inside the transaction. The latter throws before commit and rolls back all writes. The client preserves the source for explicit reconsideration. |
| Other transport, database or server failure                   | The exact outcome may be unknown. Retain the original journal, error code and correlation ID when available. Use read-only reconciliation.                                                                    |

Error envelopes use `{error:{code,correlationId}}`. Extraction never automatically retries. The transaction helper may replay the **persistence transaction** for recognized serialization/deadlock failures, with the same captured output. It never retries a deadline error or calls the provider from that transaction. The application budget is checked at transaction boundaries. It does not guarantee an HTTP response within 60 seconds under database/network stalls.

### Trust and limits

The offline mock prompt `source-report-v1` separates fixed instructions from the source payload. Context contains up to 20 open bill/project identifiers. Compared revisions stay on the server. Schema `observation-v1` permits at most three candidates, six exact half-open UTF-16 source spans per candidate, 2,048 requested output tokens and 16 KiB raw output. The provider deadline is 25 seconds. The client waits up to 75 seconds. One process admits one extraction. A provider that ignores abort retains its slot until its promise settles. The manual endpoint keeps its existing input limits.

The validator first checks strict shape, safe decimal-to-cent conversion, explicit currencies, absolute dates, known IDs and exact offsets. A candidate can populate the observation only when one complete affirmative source statement binds its bill, meaning, currency, amount and due date in order, supported by a single span. The accepted wording is deliberately narrow, including the synthetic Kitchen fixture. Quoted, qualified, superseded, multi-clause and conflicting statements abstain. The source and competing proposals remain available to the reviewer. This heuristic can abstain on valid natural language and cannot verify authenticity or financial truth.

Pending evidence starts blocking selection **at database commit**. The process guard and app-owned mutation coordinator do not lock other clients' decisions during inference. Review still requires an explicit human target, outstanding USD amount, due date, reason and acknowledgement. Failed or stale submissions have no separate server attempt ledger. The session journal retains their original source when available. Matching source, provider, timestamp, reference and captured version support explicit adoption of an inspected record after authoritative version advancement. They cannot establish which client committed it.

## M5b.1 transport

The API now has a gated non-streaming Converse adapter and a separate synthetic evaluation CLI. Disabled remains the default. The owner demonstrated Runtime inference using the approved local byte preflight. Both preflight strategies share the persistent twelve-slot allowance. The source-report-v4 prompt requires each candidate to quote context connecting its fields to its obligation. Related observations may cite the same supporting context. The catalogue supplies reference identifiers. The prompt and observation-excerpts-v2 schema request one candidate per distinct observation with verbatim excerpts. The server derives UTF-16 offsets from unique exact matches against the unmodified source, then applies the existing financial and whole-statement checks. Evidence retains the original provider response separately from normalized observation-v1 spans. In four targeted v4 CLI evaluations the clear case extracted, competing observations and the tested untrusted instruction required human resolution, and shared-obligation grounding failed. Four corpus cases lack live v4 coverage. [Adapter handoff](M5B_ADAPTER_REPORT.md)

## M5d guarded context recovery

The existing Bedrock wire protocol remains in use. For the exact supported invoice-total and remaining-balance pattern, the application may attach the original passage when only bill context is missing and the two clauses independently support the candidate fields. The browser identifies attached context separately from the raw provider reply. The live CLI retained both candidates for review, and the connected browser demonstrated the separate human confirmation boundary on the clear Kitchen fixture. The reference protocol remains an offline prototype. [Live acceptance and limitations](M5D_EVIDENCE_INTELLIGENCE_LIVE_EVALUATION_REPORT.md)

## Grounded Financial Intelligence

V2 offers a compact catalogue of server-authored choices for emphasis, dependency attribution and review. The provider returns bounded choice references. The server validates those references and renders financial wording, values and mandatory warnings from authoritative decision facts. Deterministic mode uses server-selected emphasis, mock mode exercises the same boundary offline, and approved Bedrock mode uses the gated Claude Haiku 4.5 adapter. Initial narrative loading uses deterministic mode.

The live V2 ledger is separate from the suspended V1 intelligence ledger and the evidence extraction ledger. Live operation defaults to disabled. The M5c evaluation accepted three responses across Revised Kitchen and Pending evidence. The connected M5d demonstration later accepted a fourth V2 response. Pending evidence showed a change in emphasis while retaining mandatory review. The evaluation establishes neither customer usefulness nor production reliability. [V2 live acceptance](M5C_INTELLIGENCE_V2_LIVE_EVALUATION_REPORT.md) · [V1 evaluation history](M5C_LIVE_EVALUATION_REPORT.md)
