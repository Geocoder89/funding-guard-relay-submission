# M5c.3 financial intelligence frontend

The Funding decisions workspace now offers **Explain this decision** after a saved evaluation. The panel sits above the backend-ranked funding options, alongside the existing proposal assessment on desktop. Native controls, the existing account labels, money formatter and dependency-list styling keep it part of the decision workflow. Original and alternative metrics stack on narrow screens. Keyboard-operable buttons, selects and disclosure controls have visible focus. Loading uses a status announcement and failures use an alert.

## Request and freshness

The client sends the saved decision ID, snapshot version and canonical stored alternative ID to the intelligence endpoint. The first ranked alternative is the default, and a comparison control appears when there are multiple stored options. The strict shared response validator checks the public shape and saved decision, comparison, version, policy and engine identity. Errors preserve the API correlation reference.

The panel does not request on mounting or following a financial mutation. Decision and comparison changes discard the previous request state and abort pending work. A known snapshot mismatch hides the old result. An obsolete completion cannot replace a newer result, even when the old request ignores cancellation. An in-flight request blocks duplicate dispatch. A 35-second client deadline leaves room for the backend's 25-second provider deadline and freshness checks. The server also rejects stale or incompatible requests. A failed explanation does not affect selection controls or results already shown in the financial assessment.

## Reading the result

The revised Kitchen proposal sends **USD 4,000** to Bathroom and opens a **USD 2,000** Kitchen account obligation shortfall. The recorded dependencies reach **USD 15,000** in newly exposed expected receipts. The stored split uses **USD 2,000** each from Kitchen and Office. Both close Bathroom's **USD 4,000** target, and the split adds neither the shortfall nor new receipt exposure. The figures come from the response's authoritative plan facts, rendered in integer cents. The shared-target summary requires matching destination and compatible baseline and residual facts. Remaining portfolio gaps, funded amount, reserve use and simulated selection eligibility remain visible per plan.

Warnings remain visible outside disclosures. Optional supporting explanations preserve server order. Dependency details remain available whether the provider chooses a dependency claim. They show prerequisite edges and list each exposed receipt once, with the engine's aggregate exposure. Account shortfalls are not allocated to individual bills. Receipt exposure is contingent. Origin labels distinguish the offline mock from deterministic analysis, including provider fallback. The default server configuration is unchanged.

## Browser and visual review

Headless Firefox drove the actual React app through the existing Express API to disposable schemas in the isolated synthetic PostgreSQL database. The fixture harness prepared the Kitchen revision through the evidence service with explicit human confirmation. It injected the existing mock and a failing offline provider into the temporary Express instance. An isolated malformed-response case returned an invalid successful HTTP response with a synthetic correlation ID. No server configuration was changed in the application.

The browser verified the explicit keyboard request, exact Kitchen comparison, expanded prerequisite paths, mobile layout at 390 px with no horizontal overflow, offline mock label, restricted donors and partial alternatives, provider failure fallback, malformed response with a reference, and a stale decision followed by a successful reevaluation with pending material evidence. The browser pass exposed an ordering case where an older portfolio read could hide a newer evaluation. Only a known newer portfolio snapshot now invalidates an evaluation, and the server still checks every requested version. The initial Chrome and in-app browser attempts did not connect. Firefox was used for the completed verification.

- [Kitchen comparison, desktop](screenshots/m5c/kitchen-comparison.png)
- [Kitchen comparison, 390 px](screenshots/m5c/kitchen-mobile.png)
- [Partial alternative with restricted donors](screenshots/m5c/partial-restricted.png)
- [Pending material evidence](screenshots/m5c/pending-evidence.png)
- [Invalid response with correlation reference](screenshots/m5c/invalid-response.png)

## Validation

| Check                                     | Actual result                                                                    |
| ----------------------------------------- | -------------------------------------------------------------------------------- |
| `npm run check`                           | Passed lint, formatting, strict types, 691 standard tests and production builds  |
| `npm run check:database`                  | 124 passed in disposable schemas on the established isolated PostgreSQL database |
| `npm run smoke:api`                       | Compiled API liveness and graceful shutdown passed                               |
| `npm audit --audit-level=high`            | Zero reported vulnerabilities                                                    |
| `npm audit --omit=dev --audit-level=high` | Zero reported vulnerabilities                                                    |
| `git diff --check`                        | Passed                                                                           |

**815 distinct tests passed**, 13 above the 802-test baseline. The standard cases cover strict response identity, opt-in dispatch, duplicate suppression, stale and out-of-order completions, recovery and origin labels. The new database-backed case exercises the typed client against the real API and verifies exact financial rendering, visible mandatory warnings, dependency inspection even when the optional claim is omitted, a stale conflict and zero selection writes. The first full database run timed out starting a transaction during an existing fixture's setup. The full rerun passed with unchanged settings.

## Remaining limits

Displayed intelligence is tied to the last locally known saved context. Workspace mutations and known version changes invalidate it. An external write can remain unknown to an already open panel until the workspace has newer state or the server handles a subsequent request. Selection retains its independent atomic freshness checks. Browser verification was local and synthetic. No live inference, AWS configuration change, dependency addition or migration occurred. The extraction ledger matched before and after validation, with nine attempts consumed and three slots unused. Await independent source and visual review before M5c.4.

## M5c.3a — F01 cross-workflow freshness

The decision store now publishes a presentation-only invalidation flag when the current saved decision gets an exact HTTP 409 `STALE_DECISION`, `STALE_SNAPSHOT` or `INCOMPATIBLE_DECISION`. The flag stays set for that decision and snapshot if the transient selection error clears. A new saved evaluation starts with a fresh intelligence context. An older portfolio read still cannot invalidate a newer decision.

The intelligence panel immediately replaces its result and request controls with a reevaluation message. The request subtree unmounts, cancels the pending request and discards any completion from that context. Selection recovery, acknowledgement, idempotency and financial write rules continue to use their existing code paths.

Firefox verified both a visible explanation and an in-flight request through actual React, Express and disposable PostgreSQL fixtures. A verified evidence update made selection preflight reject the saved decision. The visible explanation disappeared, reevaluation produced a fresh explanation, and a held valid response for the old decision stayed hidden. The test server observed that the held response's connection had closed.

| Check                                     | Actual result                                                                                                 |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `npm run check`                           | Passed lint, formatting, strict types, 696 standard tests and production builds                               |
| `npm run check:database`                  | 124 passed on a disposable native PostgreSQL 16 cluster after the existing Docker data mount became read-only |
| `npm run smoke:api`                       | Compiled liveness and graceful shutdown passed                                                                |
| `npm audit --audit-level=high`            | Zero vulnerabilities reported                                                                                 |
| `npm audit --omit=dev --audit-level=high` | Zero vulnerabilities reported                                                                                 |
| `git diff --check`                        | Passed                                                                                                        |

**820 distinct tests passed**, including five new regressions. The Docker-backed attempt failed at fixture setup because PostgreSQL could not open database files on its read-only mount. The same suite passed on the native loopback fallback. The existing database was left untouched and the fallback cluster was stopped. No live inference occurred. The extraction ledger matched before and after validation, preserving all three unused slots. Await targeted independent review before M5c.4.
