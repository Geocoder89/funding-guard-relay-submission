# M5c.4a Bedrock intelligence adapter

The live-capable adapter was verified offline on `feat/financial-intelligence`. Its only model output is a `decision-intelligence-v1` ordering of existing claim IDs with an allowed focus. The prompt prioritizes relevant funding objectives, downstream risk, trade-offs and uncertainty. The application continues to calculate no new financial amounts in this workflow. It supplies existing deterministic facts, applies the same grounding checks, renders its own claim text and preserves mandatory warnings.

The adapter uses non-streaming Converse on `us.anthropic.claude-haiku-4-5-20251001-v1:0` in `us-east-1`, with endpoint overrides ignored and one SDK attempt. Native structured output closes the object shape. Local checks still enforce bounded text, assistant role, one text block, complete stop reason, usage, strict JSON and the existing focus and claim constraints. Fully accounted refusals or unsupported responses fall back. Transport rejection, timeout, invalid/missing usage or reported overrun after dispatch suspends the session. Fallback output retains current engine facts and reports a stable reason. Snapshot checks and cache eligibility remain in the intelligence runtime. The trusted provider supplies the displayed origin.

## Separate configuration and governance

`FINANCIAL_INTELLIGENCE_MODE` defaults to disabled. The explicit `mock` value uses the offline mock. Bedrock requires `bedrock` and an exact `INTELLIGENCE_EVALUATION_APPROVAL=synthetic-ordering-local-bytes-v1`. The adapter rejects Bedrock in CI or test configuration and rejects enabling it alongside live extraction in the same server process. It leaves extraction settings and spending controls intact.

The intelligence session uses `~/.funding-guard-intelligence-evaluation`, which only the owner may initialize after separate approval. A private owned directory and valid, contiguous attempt markers are required. An exclusive marker serializes reservations across processes, and the directory entries are synced before dispatch. Up to 30 attempts can be reserved. A crash that leaves an in-flight marker or a recorded suspension blocks subsequent inference. Reservation errors fail closed before dispatch. If syncing the directory fails after removing the marker for an accounted attempt, the exclusive marker may already be gone. Its attempt reservation was synced before dispatch. No recovery loop, automatic retries or automatic ledger creation runs. Cancellation also suspends immediately if the transport still holds a reservation. The application retains the process-local execution slot until settlement and ignores late results. The server retains its 25-second provider deadline, 64-entry successful cache and ten-minute TTL. The frontend retains its 35-second request deadline. Local files govern one OS identity on one shared durable filesystem. Multiple hosts, separate home directories and manual tampering are outside the protection model. Concurrent use of the extraction and intelligence CLIs from separate processes is outside the in-server guard.

The adapter keeps the runtime's 12 KiB provider package limit and 4 KiB text output limit. It independently caps the UTF-8 JSON serialization of the complete Converse command input at **12,288 bytes**, including system instructions, escaped facts, settings, profile identifier and the native output schema. This tighter envelope can reject a fact package that passed the inner limit. Offline command sizes were 8,882 bytes for initial, 10,728 for revised-kitchen, 11,521 for restricted and 11,736 for pending-evidence. HTTP framing and provider-side tokenization and schema processing are outside the byte measurement.

No CountTokens calls are used. The byte ceiling provides a conservative local size control. It cannot establish a guaranteed token bound or account for service-side overhead. Reported input over 8,192 tokens or reported output over the requested 1,024 tokens suspends the session. Missing or inconsistent usage, including unexpected cache accounting, fails closed. At the prior planning rates of USD 1.10 per million input tokens and USD 5.50 per million output tokens, 30 invocations at those guardrail values would be approximately **USD 0.4393** before tax. This is a planning estimate. An overrun or unresolved charge can exceed it. Prices, schema compatibility, actual usage and cold-start latency require separate review before a live run.

Operational records contain bounded reason and stop codes, request bytes, usage and timing. They omit credentials, source material and raw provider responses. A transport `COMPLETE` event means the Bedrock envelope passed transport checks. The runtime can still reject the returned ordering.

## Owner-operated evaluation after approval

After independent source review and separate explicit live authorization, use only approved temporary AWS credentials and the shared OS identity. Initialize the intended private directory exactly once. If the command reports an existing directory, inspect the ledger rather than deleting it.

```sh
mkdir -m 700 "$HOME/.funding-guard-intelligence-evaluation"

EVIDENCE_EXTRACTION_MODE=disabled \
FINANCIAL_INTELLIGENCE_MODE=bedrock \
INTELLIGENCE_EVALUATION_APPROVAL=synthetic-ordering-local-bytes-v1 \
node --conditions=funding-guard-source --import tsx \
  apps/api/scripts/evaluate-intelligence.ts --case revised-kitchen
```

The only accepted cases are `initial`, `revised-kitchen`, `restricted` and `pending-evidence`. Invalid arguments stop before provider setup. Each command runs one case and exits nonzero on fallback or failed deterministic checks. Review one case at a time. The report includes grounded acceptance, exact selected IDs, rendered and baseline ordering, fact and warning equality, usage, latency, fallback and estimated cost. For prioritization relevance, judge whether the first substantive claims explain target funding, incremental shortfalls or receipt exposure, then the comparison and critical constraints for that case. Compare against the deterministic order using the same facts and warnings. Mock success establishes the control path, while usefulness and provider prioritization require human review.

## M5c.4a.1 cold-start preflight

Only the owner-operated synthetic CLI uses a fixed 150-second provider deadline. The intelligence SDK's request and socket timeouts are 160 seconds so the runtime abort signal defines the deadline. The server and frontend deadlines, schemas, output and token limits, ledger reservations, suspension behavior and single-dispatch policy remain in effect. The prompt explicitly asks for one to twelve unique supported claim IDs.

Bedrock documents that first-time grammar compilation can take roughly 90 seconds and recommends at least 120 seconds of read time. Compiled grammars are cached for 24 hours from first access. Later requests can encounter a cold start after expiry or a schema or account change. The first approved synthetic evaluation serves as the first compilation request and uses one ordinary slot. There is no separate warmup request. An over-deadline attempt remains subject to the existing suspension policy. [AWS structured output documentation](https://docs.aws.amazon.com/bedrock/latest/userguide/structured-output.html)

## Changed files and freshness fix

- `intelligence-bedrock.ts` and `intelligence-ledger.ts` implement the transport, configuration and governance. `intelligence.ts`, the server and shared contracts carry trusted origin and failure handling without changing grounding rules.
- `evaluate-intelligence.ts` and the synthetic corpus supply the bounded owner-operated runner. Offline tests inject SDK replies, use disposable marker directories and exercise cache, cooldown, suspension, freshness and CLI validation.
- The frontend labels Bedrock ordering separately from the offline mock and deterministic analysis. Selection detail that is known stale invalidates the intelligence presentation even when a historical selection is confirmed or identical idempotent replay succeeds. The original replay test covers the successful outcome, unchanged key and persistent intelligence invalidation.
- Authorization and design documentation record the offline-only gate. No domain engine, dependency, migration, IAM or infrastructure change was made.

## Validation

| Check                                     | Actual result                                                                                               |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `npm run check`                           | Passed lint, formatting, strict types, 726 standard tests and production builds                             |
| `npm run check:database`                  | 124 passed on a disposable native PostgreSQL 16 cluster. The existing Docker data mount remained read-only. |
| `npm run smoke:api`                       | Compiled liveness and graceful shutdown passed with both providers disabled                                 |
| `npm audit --audit-level=high`            | Zero reported vulnerabilities                                                                               |
| `npm audit --omit=dev --audit-level=high` | Zero reported vulnerabilities                                                                               |
| `git diff --check`                        | Passed                                                                                                      |

**850 distinct tests passed**, preserving the 820-test baseline and adding 30 standard cases. Initial development checks exposed SDK test-fixture typing and lint issues. The corrected project pipeline passed. The disposable database cluster was shut down following validation.

No AWS request occurred. The real intelligence ledger remained absent, and read-only before/after metadata for the extraction ledger matched. Nine extraction slots remain consumed and three remain unused. Stop here for independent source review and explicit owner authorization before initializing a live ledger or making any live request.

## M5c.4a.1 validation

| Check                                     | Actual result                                                                                     |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `npm run check`                           | Passed lint, formatting, strict types, 727 standard tests and production builds                   |
| `npm run check:database`                  | 124 passed on disposable native PostgreSQL 16. The existing Docker data mount remained read-only. |
| `npm run smoke:api`                       | Compiled liveness and graceful shutdown passed with both providers disabled                       |
| `npm audit --audit-level=high`            | Zero reported vulnerabilities                                                                     |
| `npm audit --omit=dev --audit-level=high` | Zero reported vulnerabilities                                                                     |
| `git diff --check`                        | Passed                                                                                            |

**851 distinct tests passed**, preserving the 850-test baseline. The added offline test runs the actual CLI entry point with a held provider and advances a fake clock. The default application runtime aborts at 25 seconds. The CLI remains active at 149,999 ms and aborts at 150,000 ms. Each runtime dispatches once. No AWS API requests occurred, no intelligence ledger was initialized, and the extraction ledger remained unchanged with three unused slots. Stop for final preflight review before any live operation.
