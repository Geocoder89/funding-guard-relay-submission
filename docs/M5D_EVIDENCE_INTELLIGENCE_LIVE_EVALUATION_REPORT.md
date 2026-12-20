# M5d Evidence Intelligence live acceptance

The owner completed the planned synthetic live gates on `feat/evidence-intelligence` from `ee6f0d7`. This report records owner-observed results, read-only ledger inspection and final offline validation. The live evaluation is closed. **Preserve the unused reservations.**

## Extraction attempt 10 — Total and balance CLI

With `source-report-v4` and `observation-excerpts-v2`, the CLI returned `NEEDS_RESOLUTION` with `HUMAN_RESOLUTION_REQUIRED`. All **14 of 14** raw and normalized financial fields matched, all source spans were valid, and there were zero unexpected candidates. The application retained the USD 10,000 invoice total and the USD 8,000 outstanding balance. It projected no single observation, as expected.

The response reported `shared-bill-context-v1` on candidate index 1 for `bill-a`, attaching the exact original UTF-16 span `[0, 90)`. This directly demonstrates application recovery of the previously observed missing obligation context. Historical attempts 5 and 6 remain recorded as `INVALID_OUTPUT / UNSUPPORTED_BILL`. The provider's raw response is preserved separately from normalized candidates and application-attached context. Both retained candidates still require human resolution. [Historical extraction results](M5B_ADAPTER_REPORT.md) · [Recovery and provenance design](M5D_EVIDENCE_INTELLIGENCE_IMPLEMENTATION_REPORT.md)

## Extraction attempt 11 — Kitchen browser

The owner observed `BEDROCK` origin, configured profile `us.anthropic.claude-haiku-4-5-20251001-v1:0`, and a null reported serving model. The API returned HTTP 201 and `EXTRACTED`, with no findings, missing fields, or ambiguities. The extracted outstanding balance was **USD 10,000** for `bill-a` and `project-a`, due `2026-12-01`, supported by exact original UTF-16 span `[0, 64)`.

Evidence `a068ad8a-880c-48bd-b5f0-43fa265d036c` was persisted as material `PENDING_REVIEW` at snapshot 2. Kitchen's verified balance remained USD 8,000 at `bill-a-revision-1`. Human corrections and the resulting revision were null before confirmation.

### Explicit confirmation and reassessment

| Snapshot | Owner-observed browser result                                                                                                                                                                                                                                                            |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1        | The USD 4,000 Kitchen-to-Bathroom proposal was eligible for simulated selection. It left no remaining portfolio gap and exposed no new receipts.                                                                                                                                         |
| 2        | The verified amount and revision remained unchanged. Material pending evidence blocked simulated selection.                                                                                                                                                                              |
| 3        | The owner explicitly entered the correction and acknowledged verification. Confirmation changed the outstanding balance to USD 10,000 at resulting revision `12aed37e-ba17-4a97-8deb-0716630b7138`. The visible record preserved the original source, extraction, and compared revision. |

Reevaluation showed the original transfer added a USD 2,000 Kitchen obligation shortfall and newly exposed USD 15,000 in contingent expected receipts. The stored split of USD 2,000 from Kitchen and USD 2,000 from Office closed the same USD 4,000 Bathroom gap without either additional risk. Stale selection rejection and immutable historical revisions are covered by offline database regressions. The owner did not independently exercise those checks in the live browser sequence.

## Intelligence V2 attempt 4 — Connected browser

At saved snapshot 3, the UI displayed **Bedrock-prioritized intelligence** after the explicit request. The obligation-shortfall emphasis matched the deterministic baseline, and the financial comparison, warnings, downstream dependencies, and selection eligibility remained unchanged. The owner saw no fallback. The deterministic narrative returned in 141 ms and the live narrative returned HTTP 200 in 1,643 ms. Transport reported `COMPLETE`.

## Measured usage and accounting

| Owner-operated invocation            | Request bytes | Input tokens | Output tokens | Extraction or provider elapsed | Service latency | HTTP latency | Estimated USD |
| ------------------------------------ | ------------: | -----------: | ------------: | -----------------------------: | --------------: | -----------: | ------------: |
| Extraction 10, Total and balance CLI |         2,858 |        1,086 |           242 |                       2,470 ms |        1,625 ms |            — |     0.0025256 |
| Extraction 11, Kitchen browser       |         2,880 |        1,090 |           138 |                       1,877 ms |        1,049 ms |     2,086 ms |      0.001958 |
| Intelligence V2 4, connected browser |         3,447 |        1,030 |            28 |                       1,523 ms |          749 ms |     1,643 ms |      0.001287 |

All three reported `end_turn`. M5d's three invocations cost an estimated **USD 0.0057706** based on reported usage.

| Ledger              | Read-only observed state                             |                     Cumulative estimated USD |
| ------------------- | ---------------------------------------------------- | -------------------------------------------: |
| Evidence extraction | Attempts 1–11, one unused reservation, no suspension |                                    0.0242022 |
| Intelligence V2     | Attempts 1–4, two unused reservations, no suspension |                                    0.0051139 |
| Intelligence V1     | Attempts 1–6, suspended                              |                          0.0277728 accounted |
| **Project total**   | No in-flight markers                                 | **0.0570889 plus unresolved V1 attempt six** |

These are usage-derived estimates at the previously recorded planning rates. The aborted V1 invocation's charge remains unknown. AWS invoices were not reconciled. [Original extraction accounting](M5B_ADAPTER_REPORT.md#reconciliation-and-scope-of-evidence) · [Prior combined accounting](M5C_INTELLIGENCE_V2_LIVE_EVALUATION_REPORT.md#ledger-and-cost-reconciliation)

## Scope and remaining evidence

The connected run demonstrates supplier evidence extraction, explicit human confirmation, financial reassessment, and a grounded V2 explanation on one synthetic Kitchen fixture. The targeted CLI separately demonstrated retaining two source-grounded candidates. General-purpose supplier communication reliability, production reliability, and improved customer decision quality remain unproved. The optional supplier follow-up was not run. No live screenshots were supplied. The existing screenshots show the offline mock rehearsal. [Offline screenshots and rehearsal](M5D_EVIDENCE_INTELLIGENCE_IMPLEMENTATION_REPORT.md#offline-browser-rehearsal)

The guarded recovery uses the existing provider schema and prompt. Historical provenance remains readable, and application attribution is additive. The reference-based protocol remains isolated offline research. All providers remain disabled by default.

## M6 handoff

- Show the reported and verified balances together. Bring mandatory evidence review and selection restrictions into the main decision flow.
- Improve evidence review hierarchy and show financial ripple effects visually. Align the proposal and alternative metrics and reduce repeated figures, technical identifiers, and unnecessary scrolling.
- Keep exact excerpts, offsets, raw provider output, and revision details available through progressive disclosure.
- Improve accessibility and responsive layouts. Rehearse startup from a clean checkout with the shared build steps and an isolated PostgreSQL fixture.

## Final validation

All live providers were disabled for regression validation. The PostgreSQL suite used the established isolated native service on loopback port 15435, separate from the owner fixture.

| Check                                                            | Actual result                                                                                   |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `npm run check`                                                  | Passed. 860 standard tests across 34 files, lint, formatting, type checks and production build. |
| `npm run check:database`                                         | Passed. 126 tests across four PostgreSQL suites.                                                |
| `npm run smoke:api`                                              | Passed. Compiled API liveness and graceful shutdown.                                            |
| `npm audit --audit-level=high`                                   | Passed. Zero vulnerabilities reported.                                                          |
| `npm audit --omit=dev --audit-level=high`                        | Passed. Zero vulnerabilities reported.                                                          |
| `git diff --check` and explicit untracked-file whitespace checks | Passed.                                                                                         |

The **986-test baseline** was preserved. Build logs include the existing Zod annotation and local npm configuration warnings. This acceptance pass changed documentation only. The PR scope review covered tracked and untracked paths, including four offline screenshots. The scan found no credential-like literals, sensitive files, generated artifacts or caches among the release candidates. Local database URLs in the handoff use synthetic loopback settings. Visual review found synthetic fixtures in the screenshots, and the PNGs contain no embedded text or EXIF metadata. Read-only before/after metadata matched for all three ledgers. No AWS requests were made in this acceptance pass.

## Proposed pull request

**Title** — Recover shared extraction context and validate the evidence-to-decision workflow

**Description**

- Adds guarded context recovery for the invoice-total and remaining-balance pattern. Retains both observations for human review, preserves raw provider output, and labels the application-attached source span. Historical records remain readable.
- Records the owner-operated synthetic recovery and Kitchen browser journey through explicit verification, reassessment, and grounded Financial Intelligence V2. Broader supplier, production, and customer decision-quality performance remain unproved.
- Preserves the 986-test baseline with 860 standard and 126 PostgreSQL tests. API smoke, both dependency audits, and diff checks passed. Live evaluation is closed and remaining reservations are preserved.
