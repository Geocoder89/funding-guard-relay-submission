# M4b — Funding decision workflow

Functional handoff, December 1, 2026. Branch: `feat/funding-decisions-ui`. Reviewed M4a baseline: `fbf93223c5e78328fa325447a5137ddb8d4b350f` (PR #7), 378 standard tests and 76 PostgreSQL tests.

## Scope and implementation

Continued the existing implementation after interruption. Funding Decisions now composes up to 50 transfers, supports an alternatives-only search for one explicit destination, evaluates against the real API and records simulated selections. Portfolio accounts with a server-reported gap offer Review funding options. Evidence and Decision History remain unavailable. No financial algorithms, persistence schema, migrations, AI, infrastructure or backend production behavior changed. No commit, push or merge was performed.

The owner verified the initial screen and a $4,000 Kitchen-to-Bathroom evaluation against the original fixture. This continuation focused on functionality; owner-identified visual shortcomings are explicitly deferred to a separate targeted refinement pass. The existing shell and portfolio design remain intact.

The approved V5 sandbox was inspected read-only at commit/tag `2ca83513279950a44491d2d14b907c89b3bfdda0` / `design-v5`, with a clean working tree. Transfer composition, assessment, compact comparison tables, dependency trace and confirmation patterns informed the implementation. No sandbox financial engine, hardcoded amounts, policy toggles, evidence/history simulations or dependency tree were copied.

## Changed files and dependencies

- `apps/web/src/api/client.ts`: shared safe request handling, retaining the M4a portfolio interface.
- `apps/web/src/api/portfolio-response.ts`: existing structural validators exported for reuse.
- `apps/web/src/api/decision-response.ts`, `decisions.ts`: response/identity validation and evaluate/detail/select endpoints.
- `apps/web/src/decisions/`: exact proposal input, request/selection store, assessments and funding workflow.
- `apps/web/src/App.tsx`, `portfolio/Portfolio.tsx`, `funding-guard.css`: shell integration, contextual portfolio action and the initial V5-based presentation.
- `apps/web/test/decision.fixture.ts`, `decisions.test.ts`, `frontend.database.test.ts`: focused unit/rendering and real HTTP/PostgreSQL integration coverage.
- `vitest.database.config.ts`: includes the frontend-owned database integration test alongside all existing backend database tests.
- Active `AGENTS.md`, README, requirements, implementation and architecture documentation: M4b authorization and recovery contract. Historical reports are unchanged.

No dependencies were installed. Package manifests and lockfile are unchanged. The browser imports financial domain types only; test fixtures use the existing domain engine to obtain authoritative expected results. There is no browser financial evaluator, optimizer or dependency traversal engine.

## Financial and API boundaries

Relative requests integrate `GET /api/portfolio`, `POST /api/decisions/evaluate`, `GET /api/decisions/:id` and `POST /api/decisions/:id/select` through the existing loopback Vite proxy. Runtime guards check nested response shapes, safe cents, saved snapshot/policy/engine identity, funding account sets, exposure references, stored plan membership and selection/detail IDs. They do not independently recompute financial outcomes.

USD input is parsed with a strict decimal grammar and BigInt scaling to cents. Zero, negatives, exponent notation, comma formatting, more than two decimals and values beyond the safe integer-cent limit are rejected. Proposals retain all submitted transfer rows, including prohibited or same-account diagnostics; they are never filtered to manufacture eligibility.

Every displayed assessment uses its immutable saved snapshot and result. A freshly fetched portfolio supplies form choices only. Baseline/post-transfer positions distinguish obligation shortfalls from reserve deficiencies; prohibited movement retains null post-transfer diagnostics. Findings, gap changes, exposure changes and engine-returned dependency edges remain visible. Contingent exposure is never described as guaranteed loss or delay.

Alternatives retain backend order and distinguish FULL_PLAN, PARTIAL_PLAN, NO_PLAN_FOUND, NO_FUNDING_NEEDED and BLOCKED_BY_EVIDENCE. Full coverage refers only to the chosen destination. Candidate and no-candidate diagnostics expose remaining portfolio risks; no candidate means no fabricated selectable plan.

## Stored plan identity

The client matches exact transfer records to canonical stored records by endpoint and integer-cent amount, aggregating duplicate endpoint records with BigInt solely for identity comparison. It does not create hashes, plan IDs, ranks or financial results. Array order and display names do not determine identity. A unique server-issued stored ID is required. Original and alternative roles may share that same ID; separate IDs for identical canonical records are rejected as inconsistent responses. Missing, duplicate or mismatched records prevent the response from becoming usable.

## Selection, freshness and recovery

Selection requires an eligible saved assessment, allowed movement, clear evidence and no new/worsened gaps. REQUIRES_GAP_ACKNOWLEDGEMENT shows all remaining portfolio gaps and requires an explicit acknowledgement for that plan. Changing the evaluated proposal resets acknowledgement. Acknowledgement cannot override hard constraints.

Before a new attempt, decision detail is retrieved. An existing selection is shown; stale or incompatible detail blocks new selection. The request always carries the saved snapshot version and server-issued plan ID. Backend atomic locking/revalidation remains authoritative. A successful response displays the selection record and disables further selection for that decision without changing settled balances.

The app-owned store survives internal navigation. Evaluations use cancellation, generation guards and a 15-second timeout; edits invalidate previous actionable results, and late responses cannot restore them. Evaluation POSTs are never automatically retried. Concurrent selection clicks are blocked, including during detail preflight. Navigation can cancel preflight; once a selection is dispatched, its recovery state remains owned by the application.

Before dispatch, the complete immutable attempt (decision ID, plan ID, expected snapshot version, acknowledgement payload and idempotency key) is written to session storage. Network, timeout, malformed-success, unknown transport and server failures retain an uncertain state and lock new attempts. Explicit application rejections remain distinct through their stable error codes/correlation IDs. Unknown HTTP error bodies are not treated as proof that selection failed.

Use **Check and retry original selection** after an uncertain outcome. On internal navigation or reload in the same tab, the attempt retains its original key and payload. Recovery retrieves saved detail before retrying. It deliberately does not apply new-selection freshness checks: a successful identical replay can return the original selection after the snapshot changes. A different existing selection is reported rather than overwritten. Storage cleanup failures do not hide confirmed server success.

New selection is blocked if recovery storage cannot be written. Malformed existing recovery data locks the workflow for manual investigation rather than silently discarding uncertainty. Session storage is tab-scoped: closing the tab or clearing storage loses local recovery context. Inspect the saved decision through the API before another selection in that case. Unsubmitted draft fields are not persisted across page reload; saved assessments are clearly distinguished from the current form.

## Validation

Executed on December 1, 2026. Logs are retained locally in ignored `.cache/m4b`.

| Command                                                             | Actual result                                                                                           |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `npm run check`                                                     | Passed: lint, format, strict type checks, 441/441 standard tests and backend/frontend production builds |
| `npm run check:database` with the established explicit isolated URL | Passed: 79/79 tests in 3 files, including the 76-test baseline and 3 frontend HTTP/PostgreSQL journeys  |
| `npm run smoke:api`                                                 | Passed: compiled backend liveness and graceful shutdown                                                 |
| `npm test -- apps/web/test`                                         | Passed: 109/109 focused frontend tests in 4 files                                                       |
| `npm audit --audit-level=high`                                      | Failed: 1 critical cross-spawn advisory                                                                 |
| `npm audit --omit=dev --audit-level=high`                           | Failed: the same critical cross-spawn advisory                                                          |
| Final lint, formatting and `git diff --check`                       | Passed                                                                                                  |

The standard total is the preserved 378-test baseline plus 63 M4b tests. No required validation command was omitted. Tests cover exact input boundaries, canonical identity (including shared roles, reordered records and malformed mappings), invalid/prohibited/no-plan results, full destination funding with unrelated gaps, missing acknowledgement, stale selection, late successes/failures, duplicate clicks, cancellation during preflight, navigation after dispatch, immutable attempts, lost responses, reload recovery, storage failure and distinct application errors. The financial suite and existing PostgreSQL concurrency regressions remain intact.

### Outstanding dependency-security finding

Both current audits report `cross-spawn@7.0.6`, GHSA-ghv9-86vm-4v8m / CVE-2026-137199. The [upstream advisory](https://github.com/advisories/GHSA-ghv9-86vm-4v8m), reviewed December 1, identifies Windows command injection when untrusted arguments reach batch files through cmd.exe; patched 7.x is 7.1.0. Other platforms are not affected by that described mechanism, but this does not make the audit pass.

`npm explain cross-spawn` identifies paths through `eslint@10.15.0` and `prisma@7.10.1 → @prisma/dev@0.24.17 → foreground-child@3.3.1`. Prisma is declared a development dependency but remains reachable through the production client's optional Prisma peer relationship, explaining the production audit entry. Both parents allow `^7.0.6`, which admits 7.1.0. A narrowly scoped lockfile update to patched cross-spawn is the proposed follow-up, subject to owner approval and rerunning validation. No dependency update, audit suppression or forced fix was performed in this milestone. Manifests and lockfile remain unchanged. Functional validation is complete; dependency-security validation is not clean.

Earlier development checks found two type-only import lint errors, an assertion missing the AbortSignal argument, and NodeNext imports in a frontend integration test initially placed under the API workspace. These were corrected without weakening existing checks. The integration test now resides in the frontend workspace and remains in the separate PostgreSQL suite. Existing npm `python` configuration warnings are unrelated to this milestone.

## Real integration scenarios

Three added integration tests use the actual frontend client/store, real Express listeners and Prisma/PostgreSQL, with disposable schemas created by the existing database helper. No existing schema or volume is reset. They cover:

1. Original main fixture eligibility; pending manual evidence permits diagnostics but returns 422 on selection; confirmation replaces Kitchen's obligation with $10,000; the original transfer produces a $2,000 shortfall and $15,000 newly exposed receipt; the stored $2,000 Kitchen plus $2,000 Office alternative is selected without changing balances.
2. An isolated restricted fixture with $20k/$18k, $4k/$10k and $14k/$9k positions. Office outgoing transfers are disabled in that fixture under the business locking/version protocol. Maximum permitted funding is $2,000 and residual destination gap $4,000. Missing acknowledgement prevents selection; explicit acknowledgement records one selection. The normal demo fixture is untouched.
3. A real successful selection whose response is deliberately lost, followed by a snapshot-changing evidence submission. A new frontend store recovers the journal, retrieves stale decision detail and replays the identical request/key. Exactly one database selection remains.

Browser evidence is separate: the owner verified initial rendering and the original $4,000 evaluation; the agent inspected the funding form and live account choices before interruption. Revised-evidence, restricted and uncertain-recovery scenarios are API/database and automated frontend checks, not claimed as browser walkthroughs. No new browser/component testing dependencies were installed. Visual refinement and comprehensive assistive-technology testing remain outstanding review items.

## Local operation and limits

Reuse the existing local services where available. Otherwise, from the repository root after the synthetic database is migrated:

```sh
npm run build:api
DATABASE_URL=postgresql://funding_guard:synthetic_local_only@127.0.0.1:15433/funding_guard_m3a_test PORT=3001 npm run start --workspace @funding-guard/api
```

In another terminal run `npm run dev --workspace @funding-guard/web` and open `http://127.0.0.1:5173`. Database verification requires the explicit `DATABASE_TEST_URL`; absence remains a hard setup failure, never a silent skip.

This remains an unauthenticated, local, synthetic USD prototype. Selections neither move nor reserve money, and separate decisions remain independent counterfactuals. No evidence/history UI, AI, production identity or deployment is included. M4c and later milestones remain unauthorized. Stop after functional validation for independent review; handle the requested visual refinement separately.

## Authorized dependency-security remediation — December 1, 2026

This follow-up supersedes the outstanding security status above; the original failed audit results remain the historical functional-handoff record. The owner explicitly authorized only the cross-spawn remediation on `feat/funding-decisions-ui`. All completed implementation work was preserved.

Before the change, both `npm explain cross-spawn` and `npm ls cross-spawn --all` confirmed one deduplicated `cross-spawn@7.0.6`, reached through ESLint 10.15.0 and Prisma 7.10.1 → @prisma/dev 0.24.17 → foreground-child 3.3.1. Both immediate parent ranges are `^7.0.6`, permitting the authorized 7.1.0.

The initial targeted `npm update cross-spawn --package-lock-only --ignore-scripts` resolved the newer 7.1.2 and reordered workspace dependency keys. That intermediate lockfile was not used for installation. To honor the exact authorization and remove unrelated churn, the original lockfile was restored in memory and only cross-spawn's version, tarball URL and integrity were replaced using `npm view cross-spawn@7.1.0 --json` registry metadata. Its dependency, engine and license metadata matched the old entry. No direct dependency or override was added.

The complete dependency diff is exactly three changed lockfile fields for `node_modules/cross-spawn`: version 7.0.6 → 7.1.0, resolved tarball URL and integrity hash. A comparison of every package entry confirmed no other changes, additions or removals. Package manifests, Prisma 7.10.1, ESLint 10.15.0 and the approved `@prisma/config@7.10.1 → effect@3.22.1` override remain unchanged. No audit fix, forced update, suppression or weakened check was used.

`npm ci --ignore-scripts` successfully performed a clean installation (407 packages installed, 412 audited). A byte comparison against the pre-install lockfile confirmed it remained unchanged. `npm ls cross-spawn --all` then confirmed 7.1.0 on both paths with deduplication. Both explicit high-threshold audits passed with zero vulnerabilities. Logs for this follow-up are in ignored `.cache/m4b-security`.

The owner independently completed post-remediation validation: 441/441 standard tests, 79/79 PostgreSQL tests, the full repository check and production builds, compiled API smoke, both zero-vulnerability audits, both cross-spawn 7.1.0 paths, the three-field-only dependency diff and git diff integrity all passed. The agent also executed the clean install, both audits and the 441-test full check recorded above; the owner supplied the remaining final verification after the interruption. The existing npm unknown `python` configuration warning remains non-failing. These checks do not constitute a Windows-specific exploit reproduction; they verify the authorized patched dependency, reproducible installation, audit status and existing application regression coverage.

## Targeted visual refinement — December 2, 2026

Completed one focused presentation pass on the existing M4b workflow. The M4a sidebar, branding, forest/off-white palette and typography remain intact. No decision-store, API-client, response-validator, algorithm, dependency, contract, recovery-storage or database behavior was changed during this pass. The prior owner-verified dependency remediation is preserved; dependency investigation and installation were not repeated.

### Presentation changes

- A desktop workspace uses approximately 65% composition/options and 35% original assessment, stacking below 1100px. The original proposal's remaining gaps, obligation shortfall, reserve deficiency and newly exposed receipt amount are visible before technical details.
- Compact composition shows the selected source's backend-returned settled cash, raw surplus and preferred transferable capacity, with the portfolio snapshot version and destination-permission caveat. This context is distinct from the immutable saved assessment and does not calculate eligibility.
- Funding options show the saved baseline destination gap and backend maximum fundable amount as separate metrics. The top-ranked candidate has a clear recommendation treatment, transfer instructions, funded amount, target residual, remaining portfolio gaps and soft reserve consumption.
- Human-readable status labels replace prominent raw codes. Technical codes, account comparisons, donor diagnostics, policy/engine/version metadata and exact stored plan IDs remain accessible in disclosure sections.
- Project names consistently accompany secondary account IDs. Impact traces display only the engine-returned edges, labelled with obligations, saved milestone names and expected receipts. No graph traversal or invented dependency relationship is added.
- Original and alternative assessments sharing the same stored plan ID are consolidated. The original panel explains the match, and the option provides one selection action for that ID. Distinct plans retain separate assessments/actions. An alternatives-only request has explicit search context, with the empty-original diagnostic retained in secondary details.
- Explicit residual-gap acknowledgement, stale-state warnings, uncertain-attempt recovery and successful-selection confirmation remain intact. No safety test was weakened.

The affected presentation files are `Assessment.tsx`, `Decisions.tsx`, new `DecisionResults.tsx`, `funding-guard.css` and new `decision-presentation.test.ts`, plus this report. `Decisions` supplies its store snapshot for server rendering so the actual presentation can be tested with existing React tooling. The store and all selection callbacks/requests retain their prior semantics.

### Browser and fixture verification

The actual running React → Vite → Express portfolio supplied account choices and capacity context. A real $4,000 Kitchen-to-Bathroom evaluation at snapshot 1 rendered readable eligibility, zero remaining gap/exposure and exactly one selection action for the shared original/recommended stored ID. This saved an evaluation only; this pass did not submit a new selection or alter the normal fixture.

At a 1280px browser viewport the live grid columns measured 616.406px and 333.203px (approximately 65/35 excluding the gap); document scroll width was 1280px. At 890px the grid was one 842px column and document scroll width was 890px. These are actual browser observations, not assumed mobile or desktop passes.

All eight requested states were also rendered from the existing automated synthetic fixtures in an ignored, temporary static verification gallery: initial guidance, eligible matching plans, revised-obligation blocked original/safer alternative, partial funding, evidence-blocked, stale, uncertain recovery and recorded selection. The gallery performs no API mutations and is not bundled into the application. Browser accessibility-state checks confirmed the expected guidance/warnings/actions for each state; screenshots were captured. The revised fixture visibly retained the $2,000 shortfall and $15,000 contingent exposure. The partial fixture visibly retained the $4,000 remaining Bathroom gap, unchecked acknowledgement and disabled selection. These fixture screenshots demonstrate presentation; they are not claims of fresh live evidence/review/selection transactions.

Local screenshot artifacts (ignored `.cache/m4b-visual`): `live-initial-desktop.png`, `live-desktop.png`, `live-eligible.png` (890px), `revised-desktop.png`, `partial-acknowledgement.png`, and the per-state `*-desktop.png` captures. Screenshots are local verification artifacts rather than committed product assets. Owner visual verification of this refinement remains the next gate.

### Final refinement validation

Executed successfully on December 2, 2026:

| Command / check                                                     | Actual result                                                                                                            |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `npm run check`                                                     | Passed: lint, formatting, strict type checks, 450/450 standard tests in 17 files, backend and frontend production builds |
| `npm test -- apps/web/test`                                         | Passed: 118/118 focused frontend tests, including nine new presentation regressions                                      |
| `npm run check:database` with explicit isolated `DATABASE_TEST_URL` | Passed: 79/79 PostgreSQL tests in 3 files                                                                                |
| `npm run smoke:api`                                                 | Passed: compiled backend liveness and graceful shutdown                                                                  |
| `git diff --check`                                                  | Passed                                                                                                                   |

The standard test total increased from 441 to 450. The existing 79 database and all selection/recovery regression tests remain intact. Audits and clean-install verification were not repeated during this visual pass; the successful remediation results above retain their actual agent/owner provenance. No required full-check or relevant regression validation was omitted. The temporary static-gallery server and its agent-created browser tab were closed after capture; the existing Vite/Express services and owner browser tab were preserved. Earlier development validation caught an incorrectly inferred zero-argument mock type in the new presentation test; the type annotation was corrected, preserving its assertion that the exact stored plan ID reaches the action. No existing safety test was changed.

Remaining limitations: this pass adds nine server-rendered presentation regressions using existing tooling, rather than a new browser-event runner. Live composition/evaluation and responsive layout were browser-checked; the other states were checked with automated fixtures and the existing HTTP/PostgreSQL journeys. No comprehensive assistive-technology or narrow-phone viewport audit is claimed. Owner visual acceptance and independent review remain outstanding. No commit, push, merge or M4c work was performed.

## Independent PR #8 review remediation — December 2, 2026

Reviewed baseline: PR #8 head `65614c0bf1042a3d4d5e94220b03c28147ff5d57`, with owner-reported successful CI jobs (450 standard and 79 PostgreSQL tests). Preflight verified that exact HEAD, a clean working tree and branch `feat/funding-decisions-ui`.

### P2: definitive selection errors

Replaced the broad status-based rejection rule in the frontend decision store with explicit backend status/code pairs, established from `apps/api/src/http/app.ts`, `application/decisions.ts`, `application/transaction.ts` and public error conversion:

| HTTP status | Recognized definitive codes                                                                                      |
| ----------- | ---------------------------------------------------------------------------------------------------------------- |
| 400         | `JSON_REQUIRED`, `INVALID_REQUEST`                                                                               |
| 404         | `ROUTE_NOT_FOUND`, `BUSINESS_NOT_FOUND`, `DECISION_NOT_FOUND`                                                    |
| 409         | `IDEMPOTENCY_CONFLICT`, `DECISION_ALREADY_SELECTED`, `STALE_SNAPSHOT`, `STALE_DECISION`, `INCOMPATIBLE_DECISION` |
| 422         | `PLAN_NOT_FOUND`, `INVALID_STORED_PLAN`, `PLAN_UNSELECTABLE`, `RESIDUAL_GAPS_ACKNOWLEDGEMENT_REQUIRED`           |

Unknown codes, incorrect code/status pairs, malformed responses, cancellation, timeouts, network and server failures retain the immutable original attempt, unchanged journal/key and uncertain state. Codes and correlation IDs remain available. Recovery still retrieves detail before replay and never generates a new key. The prior definitive-error test incorrectly used `INVALID_INPUT`, which this backend does not emit; that row now tests actual `INVALID_REQUEST`, with a new regression proving `INVALID_INPUT` remains uncertain. Existing safety coverage is retained and extended.

### P2: confirmed existing selections during recovery

Recovery now keeps the confirmed selection returned by decision detail visible while attempting original-key replay. A known existing record is reconciled if the exact replay receives a recognized definitive rejection, including same-plan `DECISION_ALREADY_SELECTED` from another key. The server's record ID, plan and acknowledgement payload are preserved. A different plan or acknowledgement payload is displayed as the existing choice without sending a conflicting retry.

The state distinguishes `selectionOrigin: REQUEST` (a successful response to the original attempt or its identical replay) from `EXISTING` (a confirmed detail record). The existing confirmation panel explains that an existing server record does not establish that the original request succeeded. If replay remains uncertain, the known selection stays visible alongside the original recovery warning and journal. A successful original-key replay still confirms the request and completes recovery after a snapshot change. No newer version, replacement key or altered acknowledgement is substituted.

Two additional real HTTP/PostgreSQL tests use the frontend client/store and disposable schemas. The initial selection dispatch is made uncertain before reaching the server; another client records the same plan under another key. Recovery then either receives real HTTP 409 for the identical acknowledgement payload and reconciles the detail record, or recognizes the conflicting acknowledgement and avoids replay. Both assert one persisted selection under the other client's key, no second key generation, journal cleanup and unchanged financial snapshot. The existing successful original-key replay-after-staleness database test remains intact.

### Terminology and scope

The funding-options metric now reads **Maximum fundable amount**, reflecting the backend's destination-gap-capped value. Its presentation assertion was updated. No CSS, visual layout, financial behavior, backend implementation, schema, dependency or recovery-storage format changed. Changes are limited to the decision store, selection-confirmation explanation, metric wording, focused frontend/database tests and this report.

### Validation

Executed on December 2, 2026. Logs for this review remediation are in ignored `.cache/m4b-pr8-review`.

| Required command                                                              | Actual result                                                                                                           |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `npm test -- apps/web/test`                                                   | Passed: 137/137 frontend tests in 5 files                                                                               |
| `npm run check`                                                               | Passed: lint, formatting, strict type checks, 469/469 standard tests in 17 files and backend/frontend production builds |
| `npm run check:database` with the established explicit isolated synthetic URL | Passed: 81/81 PostgreSQL tests in 3 files                                                                               |
| `npm run smoke:api`                                                           | Passed: compiled backend liveness and graceful shutdown                                                                 |
| `npm audit --audit-level=high`                                                | Passed: zero vulnerabilities                                                                                            |
| `npm audit --omit=dev --audit-level=high`                                     | Passed: zero vulnerabilities                                                                                            |
| `git diff --check`                                                            | Passed                                                                                                                  |

The standard count increased from 450 to 469 (19 added cases), and PostgreSQL from 79 to 81 (two additional cases). All existing regression suites remain enabled. The existing synthetic database was reused with disposable test schemas; no existing database was reset. No required command was omitted. Final scope inspection confirms no dependency, backend, domain, contract or schema changes. The pre-existing npm unknown `python` configuration warning remains non-failing. Recovery correctness is covered by unit/rendering and real HTTP/PostgreSQL tests; this narrow remediation did not repeat visual browser walkthroughs. Future backend selection errors must be added deliberately to the allowlist with regression coverage; until then they remain uncertain by design.

Stop for independent review. No commits, pushes, merges or M4c work are authorized or performed.
