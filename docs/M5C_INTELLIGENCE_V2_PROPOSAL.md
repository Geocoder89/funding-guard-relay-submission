# M5c.4d Intelligence V2 proposal

## Investigation

Four owner-operated CLI attempts passed. In the browser, attempt 5 completed transport but the ordering was rejected. Attempt 6 timed out after dispatch and the ledger suspended. No additional AWS call was made. The actual attempt-5 response and the AWS cause of attempt-6 latency are unknown. [Six-attempt record](M5C_LIVE_EVALUATION_REPORT.md)

Both paths use the same V1 prompt, native schema, profile, transport, ledger, parser and grounding rules. The CLI builds an in-memory synthetic decision, runs one case per process, captures selected IDs only on acceptance, and gives inference 150 seconds. HTTP loads the saved decision and checks business, snapshot, engine and policy compatibility before and after inference. The browser explicitly sends the saved comparison plan ID. For these decisions that resolves to the same canonical plan the CLI selects by rank. The HTTP process shares a successful cache and coalesces equivalent requests. Its provider deadline remains 25 seconds and the frontend waits 35 seconds. Timeout cancels the provider and suspends an uncertain dispatched attempt. A cold grammar, network delay and service delay are possible explanations in general. The available evidence cannot distinguish them here.

I read five saved decisions directly from the disposable browser database using the same repository freshness check as HTTP. One was from offline preparation and four were saved in the browser. All five reproduced the owner's 10,739-byte V1 envelope. The CLI's revised Kitchen request measured 10,728 bytes. The CLI fixture is version 2 with a synthetic decision ID. The browser rows are version 3 with UUIDs. Recursively sorting object keys and comparing facts after removing decision ID and snapshot version yielded equal financial and policy content. The canonical split plan ID matched. Raw nested object order still differed after those two fields were excluded. All five browser input digests differed because their decision identities were distinct.

A focused test also reproduces V1 claim ID changes when only nested field insertion order changes under the same saved decision identity. V1 hashes the serialized fact package into each claim. That makes wire representation part of identity. Distinct saved decisions must remain isolated in the cache. For equivalent representations of the same decision, V2 should canonicalize the encoding and use short local references. The reproduced differences are validation and interoperability risks. They do not demonstrate the cause of the live rejection or a production cache collision. No route, plan resolution or financial discrepancy was reproduced.

## Bounded production diagnostics

V1 still rejects a bad ordering atomically and uses deterministic fallback with the existing stable public reason. Internal `INTELLIGENCE_ORDERING_REJECTED` events contain only protocol, trusted origin and one bounded reason. Reasons distinguish output cap, invalid JSON, invalid schema, unknown claim, duplicate claim, scope mismatch and missing required coverage. The V2 prototype additionally distinguishes malformed narrative structure. Timed-out responses remain ignored. Neither API logs nor the CLI rejection field includes raw output, claim text, source evidence, credentials or arbitrary model identifiers. Rejections do not populate the successful cache.

## Isolated protocol prototype

The prototype lives under `apps/api/scripts/intelligence-v2`; the API and frontend do not use it. It builds from the existing fact builder and canonical claim catalogue. Only role-eligible claims enter the compact payload. Each carries a short local reference, scope, category and a server-authored semantic description. These descriptions carry the authoritative amounts, comparison coverage, constraints or recorded dependency meaning required to prioritize relevant claims. The wire package excludes the full fact graph, persistent plan/claim hashes, evidence documents and arbitrary customer instructions. Authoritative facts and canonical IDs remain in server state.

The output is one strict object with five roles. Lead covers the proposal objective. Impact prioritizes a supported material consequence. Dependency describes an engine-supported path. Trade-off uses the canonical comparison. Review points to a supported restriction, reserve trade-off, pending evidence or absence of a feasible plan. A role with eligible choices requires one reference. An unavailable role is null. The complete result can span proposal, comparison and decision scope, while each role has its own allowed reference list and comparison identity. The validator rejects invalid, duplicate or wrong-role references and stale snapshot versions before returning any composed claims. Omitted mandatory claims are automatically retained by the server and cannot be hidden by role selection. Review cues point to records for inspection. They execute no actions and grant no selection authority.

Version the provider prompt and schema independently from the public response. Freeze the exact request-local map when the request starts and resolve only against it. Any future cache should store validated canonical results and include business, decision, version, engine, policy, comparison, provider identity and a stable digest of the compact input **and** mapping. Local labels like c1 are not cache keys on their own. Recheck freshness before caching and delivering as today. The prototype has no persistent cache, execution path, transport or ledger. A late response must remain unusable after invalidation in any future integration.

## Offline comparison

Measurements are UTF-8 sizes of complete serialized Converse command inputs, including system instructions and schema. V1 uses the actual command builder. V2 is a proposed envelope built offline and has not been checked for provider acceptance. V1 references are all 64 characters. V2 references in these cases are two or three characters.

| Case                                     | V1 bytes | V2 bytes | V1 refs | V2 refs | Mandatory claims retained |
| ---------------------------------------- | -------: | -------: | ------: | ------: | ------------------------: |
| Initial                                  |    8,882 |    2,570 |       6 |       4 |                         4 |
| Revised Kitchen CLI                      |   10,728 |    3,759 |      10 |       9 |                         8 |
| Restricted                               |   11,521 |    4,163 |      13 |      11 |                        11 |
| Pending evidence                         |   11,736 |    4,285 |      13 |      12 |                        11 |
| Saved Revised Kitchen, each of five rows |   10,739 |    3,759 |      10 |       9 |                         8 |

The browser-saved case shrinks about 65%. This reduction measures bytes, not model tokens, latency or likelihood of valid output. V1 asks the model to choose a focus, search opaque full-length references and assemble an ordered list. The prototype exposes role-specific candidates and their meanings and asks for one grounded choice per role. Mandatory coverage remains complete in all evaluated cases. The deterministic role baseline omits an incremental impact when unavailable, leads with the new gap in Revised Kitchen, surfaces donor restrictions and partial coverage in Restricted, and prioritizes evidence confirmation in Pending evidence. A simulated receipt-first result can emphasize downstream risk while the authoritative gap warning remains visible. That is an allowable difference to evaluate, not evidence it helps customers. No comparative model-quality claim follows from mock outputs.

The tests exercise unknown, duplicate and cross-plan references, missing required objective and review roles, omitted warnings, partial coverage, restricted donors, pending evidence and stale decisions. The offline measurement script accepts a local array of saved synthetic decision exports. It builds commands without sending them.

## Proposed customer experience

Keep deterministically available figures in the existing Funding decisions workspace at evaluation time. Present the destination outcome first, then incremental risk, recorded consequence, comparison and the next issue that needs review. Use the existing comparative figures and expand the existing dependency details from the narrative. Preserve visible mandatory warnings and financial selection controls. While optional intelligence is loading or on fallback, the deterministic narrative and all core results remain usable.

The server owns wording, amounts, eligibility, identities and default section order. A validated model ordering can pick a lead consequence, a supporting dependency or a review emphasis among those complete claims. It may never supply financial prose, invent a recommendation, infer payment allocation or predict delays. Keep the comparison and residual risk visible even when the model emphasizes a different part of the decision. This is a targeted narrative addition rather than a chat surface or a second assessment.

## Proposed future evaluation gate

Keep the suspended ledger and all six attempt markers permanently as historical evidence. Attempt 6's usage and charge remain unknown. The owner should reconcile it against independently authorized account usage or billing evidence where possible, and explicitly carry the unresolved amount as unknown if attribution remains inconclusive. Preserve handled attempt counts and known estimated costs with dated audit records.

Any V2 live session requires separate architecture approval, implementation review, explicit budget and invocation count, and a separately named ledger authorized and initialized by the owner. Carry both the previous six attempts and the unresolved charge into cumulative accounting. Preserve one-dispatch semantics, usage suspension and distinct process-local cache identity. Start the new session with one approved synthetic CLI case to exercise schema compilation under the existing CLI deadline. Review observed usage and grounded coverage before any other case or a separately approved browser invocation. Compare model emphasis against the improved deterministic baseline using predefined correctness and relevance criteria. Stop on unresolved usage, transport failure or rejected coverage and review before making additional calls. Cache reuse, grammar compilation and interactive latency remain unverified for V2. The current production deadline and suspended ledger remain untouched.

## Validation and handoff

| Check                                           | Actual result                                                                                             |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `npm run check`                                 | Passed lint, formatting, strict types, 746 standard tests and production builds                           |
| `npm run check:database`                        | 124 passed on a separate disposable native PostgreSQL 16 cluster. Docker's data mount remained read-only. |
| `npm run smoke:api`                             | Compiled liveness and graceful shutdown passed with both providers disabled                               |
| `npm audit --audit-level=high`                  | Zero reported vulnerabilities                                                                             |
| `npm audit --omit=dev --audit-level=high`       | Zero reported vulnerabilities                                                                             |
| Documentation formatting and `git diff --check` | Passed                                                                                                    |

**870 distinct tests passed**, including 19 regressions above the 851-test baseline. The database test cluster was stopped after the suite, and the saved browser database was read directly without calling its API. Read-only before/after ledger snapshots matched. The intelligence ledger has six attempts and a suspension marker. The extraction ledger has nine attempts and three unused slots. No AWS request was made. The implementation remains uncommitted and awaits independent architecture and source review.
