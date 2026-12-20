# M5c.5a Signature Financial Intelligence V2

V2 is integrated on `feat/financial-intelligence` for offline review. The Funding decisions workspace now starts with an authoritative narrative as soon as the saved decision is available. Its deterministic request performs no provider dispatch. The existing decision assessment, funding options and selection controls remain available while the narrative loads. The user explicitly requests provider prioritization using **Explain this decision**.

## Review findings

- **V2-F01, meaningful emphasis.** The backend offers only categories supported by saved facts. The chosen claim drives the visible headline and highlighted explanation. A deterministic ranking provides an equally grounded starting narrative. The model cannot hide the required objective, stored comparison, restrictions or warnings. Pending material evidence forces an evidence review cue, even when the chosen headline is about receipt exposure. The straightforward fixture offers a single funding-outcome emphasis.
- **V2-F02, coherence.** The backend binds dependency choices to the exact emphasis reference. A shortfall path starts at potentially affected obligations on the specific shortfall account. Receipt emphasis only links active paths reaching newly exposed receipt IDs. Milestone-only links end at affected milestones. A comparison's independent paths remain available in its own disclosure. An unrelated or different-plan reference fails the complete provider response. Shared original/alternative plan IDs keep their separate semantic roles.
- **V2-F03, compact context.** The request carries short local references, bounded server-authored claim meanings and structured active path edges, donor reason and capacity records, and pending obligation associations. Existing statements provide reserve and funding trade-offs. The request excludes raw evidence documents, arbitrary prompts and canonical claim and plan hashes. Full saved facts remain available in the response. Providers receive a serialized copy. The canonical mapping and authoritative facts are frozen and never sent to the provider.
- **V2-F04, public contract.** `decision-narrative-v2` is the provider protocol. `decision-narrative-response-v2` is the shared public contract. It binds the headline and emphasis, objective, dependency, comparison and review roles to canonical claim IDs and validates warning coverage and identity. The client checks the shared schema and expected decision, snapshot, comparison, policy and engine, retaining correlation IDs for errors. The V1 endpoint and diagnostics remain available for compatibility.

### Integration and boundaries

The new `POST /api/decisions/:id/intelligence/narrative` accepts the saved version, optional canonical comparison ID and BASELINE or EXPLAIN mode. The API checks freshness before returning or caching results. The browser isolates baseline and user-triggered requests by decision and comparison, hides stale results, aborts unmounted requests, ignores obsolete replies and prevents duplicate dispatch. A failed or rejected provider result preserves a deterministic narrative. Origins identify deterministic, offline mock or Bedrock-prioritized results. An injected Bedrock test reply can exercise the latter origin. The configured application enables V2 only in mock mode.

V1 and V2 share one process-local execution slot and one 64-entry, ten-minute successful-result cache. Equivalent requests coalesce. The cache keys include business, decision, snapshot, policy, engine, comparison, provider origin/identity and protocol. V2 also includes prompt and schema identities and a canonical digest of input and mapping. The same snapshot still must be fresh at cache and delivery boundaries. Late replies cannot warm the cache, and an abort-ignoring transport retains its execution slot until it settles. The 25-second interactive, 35-second client and existing 150-second owner CLI deadlines are preserved.

The V2 adapter accepts only injected transport and reservation callbacks. Tests exercise the shared fixed-profile Converse envelope, native schema, 12,288-byte full command bound, 4 KiB output bound, 1,024-token generation limit, reported usage checks and single-dispatch cancellation handling. There is no configured live V2 client, new ledger or ledger bypass. The monetary engine, persisted decisions and selection behavior are unchanged.

## Offline comparison and resource measurements

Values measure the actual serialized complete Converse command for each case. The five saved rows came from the prior read-only browser export. The choice counts below describe the offered catalogue, not a claim that each option would be equally useful.

| Case                                  | V1 bytes | V2 bytes | Emphasis options                  | Deterministic headline emphasis | Accepted offline mock emphasis |       Review choices | Mandatory claims |
| ------------------------------------- | -------: | -------: | --------------------------------- | ------------------------------- | ------------------------------ | -------------------: | ---------------: |
| Initial                               |    8,882 |    2,557 | Funding outcome                   | Funding outcome                 | Funding outcome                |                    2 |                4 |
| Revised Kitchen                       |   10,728 |    3,289 | Shortfall, receipts               | Shortfall                       | Receipts                       |                    3 |                8 |
| Restricted                            |   11,521 |    4,001 | Shortfall, receipts, restrictions | Shortfall                       | Receipts                       |                    5 |               11 |
| Pending evidence                      |   11,736 |    3,257 | Shortfall, receipts, evidence     | Evidence                        | Receipts                       | 1, evidence required |               11 |
| Five saved Revised Kitchen rows, each |   10,739 |    3,289 | Shortfall, receipts               | Shortfall                       | Receipts                       |                    3 |                8 |

The objective is fixed in all cases. Each case has one fixed comparison. The supported dependency is fixed for each emphasis, with no causal link for straightforward funding, donor restrictions or evidence review. The model's main discretion is emphasis and the review choice where more than one exists. A focused fixture also exercises reserve consumption and absent alternatives. Shortfall emphasis opens with the obligation impact. Receipt emphasis opens with the contingent $15,000 exposure and its recorded prerequisites. The accepted mock in Pending evidence shifts the headline only. The review prerequisite and original blocked status remain prominent. The Restricted view retains the residual gap and restricted donors alongside either emphasis.

This is an offline comparison against a deterministic baseline. Request bytes are not a token, latency or billing prediction. Mock variation does not establish customer usefulness or provider reliability. Live structured-output acceptance and customer evaluation remain separate gates.

## Changed areas and live review

Changes cover the application narrative builder and runtime, shared inference work and transport, the new HTTP route, shared response contract, frontend request and rendering, focused tests, review screenshots and authorization documentation. No changes were made to the financial engine, persistence schema, selection rules or V1 public contract.

Before live V2 work, independently review role and dependency attribution, mock and fallback behavior, warning visibility, input measurements and resource controls. A later milestone must separately approve a new bounded session and cumulative accounting, preserve the historical suspension and unresolved charge, verify the native grammar and evaluate contextual benefit against the deterministic baseline.

## Browser and validation results

Firefox exercised the actual React client, Express and disposable PostgreSQL fixtures with injected offline mocks and with the provider disabled. The Revised Kitchen headline shifted from shortfall to receipt exposure after the explicit mock request, with the same $4,000 destination outcome, $2,000 shortfall and $15,000 contingent receipt exposure. The 390 px viewport had no horizontal overflow. The Restricted case retained the $1,000 residual target gap and missing donor permission. Pending evidence remained a mandatory review priority. An invalid ordering restored the deterministic headline with an explicit fallback label.

- [Revised Kitchen desktop](screenshots/m5c-v2/revised-kitchen-desktop.png)
- [Revised Kitchen mobile](screenshots/m5c-v2/revised-kitchen-mobile.png)
- [Restricted donors and partial funding](screenshots/m5c-v2/restricted.png)
- [Pending material evidence](screenshots/m5c-v2/pending-evidence.png)
- [Deterministic fallback](screenshots/m5c-v2/fallback.png)

| Check                                     | Actual result                                                                   |
| ----------------------------------------- | ------------------------------------------------------------------------------- |
| `npm run check`                           | Passed lint, formatting, strict types, 766 standard tests and production builds |
| `npm run check:database`                  | 125 passed on a separate disposable native PostgreSQL 16 cluster                |
| `npm run smoke:api`                       | Compiled liveness and graceful shutdown passed with both providers disabled     |
| `npm audit --audit-level=high`            | Zero reported vulnerabilities                                                   |
| `npm audit --omit=dev --audit-level=high` | Zero reported vulnerabilities                                                   |
| `git diff --check`                        | Passed                                                                          |

**891 distinct tests passed**, preserving the 870-test baseline and adding 21 regressions. The first browser attempt used stale compiled shared contracts and stopped before app load. After rebuilding the contracts, Firefox completed the assertions and captured all five screenshots. The disposable test cluster was shut down. The prior browser database and both inference ledgers remained untouched. No AWS calls occurred. The intelligence ledger remains suspended and the three unused extraction slots remain available. Await independent source and visual review before any live V2 authorization.
