# M4c — Manual evidence and decision history integration

December 2, 2026. Branch: `feat/evidence-history-ui`. Reviewed merged baseline: `1853d6c1393560947b4c93612b43d301106c5080`. Preflight verified that HEAD and a clean working tree. The 469 standard and 81 PostgreSQL baseline tests remain enabled, including both PR #8 selection-recovery remediations.

## Product behavior

The Evidence workspace supports manual notes, supplier emails and invoices. Source reference, original text and observation timestamp remain separate from manual observations. Candidate obligation/revision, reported amount/meaning/currency/date, exact excerpt and ambiguities follow the existing strict contracts. Blank nullable fields remain unknown; zero monetary values are allowed. Decimal input converts with BigInt to safe integer cents. Invoice totals, payments and changes are never inferred to be outstanding balances.

Pending manual evidence is explicitly unverified and material. Successful submission displays the server-confirmed record/version, explains that verified obligations have not changed, and refreshes current information. Diagnostic funding evaluation remains possible after the mutation resolves; the engine blocks selection while material evidence is pending.

Review compares the preserved source/observation with **current** verified facts and revision IDs. No historical revision values are fabricated. Confirmation starts with blank correction fields and requires an explicit target, outstanding USD amount, known due date, reason and confirmation checkbox. Mandatory status is preserved by omitting the optional correction field. A known match cannot be reassigned; unmatched evidence can resolve against an existing open obligation. Confirmation displays the server's resulting revision. Dismissal preserves the source/reason and does not change the obligation.

Snapshot/revision references are captured from the portfolio the user reviewed. Refresh resets correction fields and confirmation, including when the snapshot version is unchanged. Stale snapshot, stale revision, already-reviewed evidence, invalid target and invalid aggregate corrections retain distinct codes and explanations. An evidence compared revision that is no longer current cannot be confirmed through the backend guard; dismissal against current references and new evidence remain safe supported paths. No automatic rebase or mutation retry is performed.

Decision History loads keyset pages and refreshes detail on opening a record. It displays saved identities, audit dates, snapshot/policy/engine versions, original transfers, alternative summaries, server-reported selections and current/stale status. Detail reuses the financial presentation with saved-result wording and zero selection actions. Reassessment copies the original request into a fresh composer and requires an explicit new evaluation; it does not reinterpret saved results using current balances. All records remain simulated and never imply movement or reservation of cash.

## Changed files

- `apps/web/src/api/evidence.ts`: evidence/history clients, response guards and actual cursor serialization.
- `apps/web/src/evidence/forms.ts`: strict evidence/review input construction, safe nonnegative cents parsing and review rules.
- `apps/web/src/evidence/store.ts`: persisted mutation intent, duplicate protection, bounded dispatch and read-only reconciliation.
- `apps/web/src/evidence/workspace.ts`: app-owned workflow coordination and refresh/invalidation revision.
- `apps/web/src/evidence/Evidence.tsx`: source/observation/current-fact comparison, submission, explicit review and recovery notice.
- `apps/web/src/history/store.ts`, `History.tsx`: generation-guarded pagination, bounded fresh detail reads and read-only historical presentation.
- `apps/web/src/App.tsx`: live navigation, global mutation warnings, shared stores and refresh propagation.
- `apps/web/src/decisions/store.ts`, `Decisions.tsx`: optional cross-workflow dispatch guard, reassessment input and acknowledgement reset through remounting. Successful/uncertain original-key selection recovery remains intact.
- `apps/web/src/decisions/Assessment.tsx`, `DecisionResults.tsx`: optional historical wording and suppression of actionable recording language in history; funding behavior is unchanged.
- `apps/web/src/funding-guard.css`: restrained evidence comparison, readable source blocks, compact forms and responsive stacking within the accepted M4a/M4b visual system.
- `apps/web/test/evidence.fixture.ts`, `evidence.test.ts`: synthetic contract, form, lifecycle, recovery, pagination and presentation regressions.
- `apps/web/test/frontend.database.test.ts`: five additional real frontend client/store → Express → PostgreSQL journeys.
- `AGENTS.md`, README, active requirements/architecture/implementation documents and this report: current authorization, launch/recovery guidance and actual validation. Historical milestone reports remain unchanged.

No external dependencies were installed. Manifests and lockfile are unchanged; the cross-spawn and Prisma/Effect remediations are preserved. Existing runtime request schemas are reused from contracts, including calendar-date validation; no financial evaluator, optimizer or graph traversal is imported into production frontend code. Backend production files, shared contracts, algorithms, schema and migrations are unchanged.

## API contracts

Relative paths reuse the existing safe API request/error handling:

| Endpoint                        | Frontend use                                                                               |
| ------------------------------- | ------------------------------------------------------------------------------------------ |
| GET `/api/portfolio`            | Current verified facts, captured snapshot/revision references and read-only reconciliation |
| GET `/api/evidence`             | Preserved evidence, paginated browsing and reconciliation                                  |
| POST `/api/evidence`            | Exact captured manual evidence intent                                                      |
| POST `/api/evidence/:id/review` | Explicit confirm/dismiss with captured expected version/revision                           |
| GET `/api/decisions`            | Read-only historical register                                                              |
| GET `/api/decisions/:id`        | Fresh detail before presenting a historical record                                         |

Pages are `{ items, next }`; `next` is null or `{ beforeAt, beforeId }`. Both cursor components are sent together, with bounded limit. There is no `nextCursor` or fabricated single-evidence GET route. Runtime guards cover nullable fields, dates/cents, review/status/revision consistency, unique page identities and existing immutable-decision shapes. Mutation success checks bind returned evidence identity and submitted fields/review to the captured intent and expected next version. Object-field order is normalized using the existing schemas before comparison, avoiding false mismatches without changing financial values.

## Mutation reliability and limitations

Evidence endpoints do **not** support idempotency keys. The frontend does not add a header or claim such a guarantee. Before dispatch, the complete parsed immutable intent is saved under `funding-guard-evidence-intent-v1` in same-tab session storage. It contains source/observation or review payload plus exact snapshot/revision references. Storage failure prevents dispatch. Duplicate clicks and conflicting mutations are blocked synchronously by app-owned stores, independent of navigation. A 15-second bounded request prevents indefinite waiting; navigation does not abandon an already dispatched mutation.

Recognized backend status/code pairs establish definitive rejection. Unknown/mismatched codes, malformed success, network/cancellation, timeout and server errors retain the intent and uncertainty. No automatic POST retry occurs. A global notice and workspace guard prevent unresolved evidence state being bypassed through decision/evidence navigation. Existing selection recovery remains available and its separate journal is never discarded by evidence invalidation.

**Reconcile from server records** performs reads only: current portfolio plus up to 100 pages of 50 evidence records, within a bounded request. Repeated cursors/errors preserve uncertainty. An absent record or a history scan bound does not prove the mutation failed. Review reconciliation checks the particular evidence ID and actual reviewed status, corrections, reason and resulting revision; another review is preserved, not overwritten. It confirms an existing record rather than claiming which client request committed it.

An uncertain submission cannot be correlated uniquely through this API. Matching text, source reference, observation or version is not success proof. The user may explicitly inspect and adopt an existing fully matching record visible in both refreshed evidence history and the current portfolio, whose version must have advanced beyond the submitted expected version. That version guard prevents an unresolved in-flight request from committing later against the same expected state. This resolves local workflow handling **without claiming the original request succeeded**, and sends no duplicate mutation. Otherwise the original uncertainty remains blocked for further reconciliation. This is an explicit manual reconciliation choice, not server-side deduplication or a hidden retry. A backend request token/lookup would be needed for stronger attribution and is outside M4c authorization.

Closing the tab or clearing session storage loses local recovery context. Malformed journals stay blocked for manual inspection. Storage removal failure may leave a journal to reconcile again on reload, but does not hide a confirmed response. Unsubmitted drafts are not persisted across reload; submitted intents are. Source text in the journal is synthetic and is never logged. There is no multi-tab/global mutation lock; backend transactions and freshness checks remain authoritative for other clients.

## Cross-workflow consistency

Dispatch conservatively invalidates actionable evaluations; confirmed completion/reconciliation refreshes mounted portfolio/evidence/history views through an app revision. Existing historical decisions remain on the server. Correction/acknowledgement state resets, and confirmed reviewed records take precedence over temporarily older pending pages until refreshed history arrives. No balances, obligations, evidence status, revision IDs or snapshot versions are optimistically changed.

Selection store guards default to the previous behavior when used independently. Within the app, unresolved evidence prevents new evaluation/selection, and unresolved selection prevents evidence dispatch. Original-key selection replay remains permitted so a successful earlier choice can be recovered even after state changes. The existing 137 frontend tests at the reviewed M4b baseline remain enabled.

## Integration acceptance journeys

Five added disposable-schema HTTP/PostgreSQL tests exercise the real frontend clients/stores:

1. **Main confirmation:** Initial Kitchen $8,000 verified obligation; evaluate $4,000 Kitchen → Bathroom; submit material $10,000 evidence; verified amount remains $8,000 and diagnostic selection eligibility is blocked. Explicit confirmation creates a new revision at snapshot 3. Reevaluation identifies a $2,000 shortfall and $15,000 newly exposed receipts. The stored $2,000 Kitchen + $2,000 Office alternative records one simulated selection. Settled balances remain unchanged; history preserves initial $8,000 inputs, stale indicators and the actual selection.
2. **Dismissal:** Source/reason preserved, no resulting obligation revision, snapshot advanced, verified amounts/mandatory facts unchanged and earlier decision stale.
3. **Amount meaning:** A $10,000 invoice total with $2,000 already paid remains an unverified invoice-total observation; it does not replace the $8,000 outstanding balance or append a verified revision.
4. **Lost responses:** A real submitted/reviewed result is withheld from the frontend to simulate response loss. Submission history remains uncertain until explicit adoption; review is reconciled by ID after store reload. Each mutation endpoint is dispatched once; no duplicate evidence/revision is created.
5. **Staleness:** Snapshot changes reject an old review; a subsequently superseded compared revision rejects confirmation even with current request references. Explicit dismissal remains safe and advances the version.

Existing selection replay, same-plan/different-key reconciliation, financial algorithms, transactional locking and concurrency tests remain intact. Database tests use the existing loopback PostgreSQL service on port 15433 and only their own random schemas; no existing schema or volume is reset.

## Browser and presentation verification

The initial local browser attempt encountered connection refusal because API/Vite were stopped. Existing ports were inspected, then the compiled API and Vite were started locally against the established synthetic database; no infrastructure or database setup was performed.

Actual browser checks used the live app and real portfolio/evidence/history GET responses. The evidence form exposed all source types, nullable/manual observation fields, zero-amount guidance, actual obligation choices and current compared revision. History showed real saved records, original transfer summaries, selection presence and current status. Opening a saved record refreshed detail and exposed zero selection buttons. No evidence submission/review was sent to the normal demo fixture during browser verification; those mutation journeys are the isolated database tests above.

At 1280px, evidence comparison columns measured approximately 477.8px each and document scroll width matched the viewport. At 390px they stacked to one 360px column with document scroll width 390px. The temporary viewport override was reset. Native labels/buttons/disclosures, keyboard focus styling, status/error announcements and escaped source text reuse existing accessible patterns. No comprehensive assistive-technology audit is claimed.

Local ignored screenshots are under `.cache/m4c`: `evidence-desktop.jpg`, `evidence-mobile.jpg`, `history-desktop.jpg`, `history-detail.jpg` and `review-fixture.jpg`. These are browser artifacts, not committed assets. Automated server rendering separately checks escaped source text, current-fact labels, uncertain notices and read-only saved assessments. A static review fixture is used only for visual inspection of the source/observation/current-fact and correction layout; it has no active mutation handlers. Owner visual verification remains the handoff gate.

## Validation

Executed successfully on December 2, 2026. Logs are under ignored `.cache/m4c`; earlier development logs remain under `.cache/m4c-*.log`.

| Required command                                                              | Actual result                                                                                                            |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `npm test -- apps/web/test`                                                   | Passed: 187/187 frontend tests in 6 files                                                                                |
| `npm run check`                                                               | Passed: lint, formatting, strict type checks, 519/519 standard tests in 18 files, backend and frontend production builds |
| `npm run check:database` with the established explicit isolated synthetic URL | Passed: 86/86 PostgreSQL tests in 3 files                                                                                |
| `npm run smoke:api`                                                           | Passed: compiled backend liveness and graceful shutdown                                                                  |
| `npm audit --audit-level=high`                                                | Passed: zero vulnerabilities                                                                                             |
| `npm audit --omit=dev --audit-level=high`                                     | Passed: zero vulnerabilities                                                                                             |
| `git diff --check`                                                            | Passed                                                                                                                   |

There are **605 distinct passing automated tests**: 519 standard + 86 PostgreSQL, preserving the 550-test baseline and adding 50 standard cases plus five database journeys. The frontend subset grew from 137 to 187. No required command was omitted. The final database suite reran after the submission-adoption version guard was added, proving its successful reconciliation path against real PostgreSQL as well as the unit test that refuses adoption when an in-flight request could still commit. No existing safety test was weakened or skipped.

Browser checks and static fixture review are described separately above; they are not counted as automated database assertions. The temporary fixture tab/server were closed. Existing local API/Vite services remain available for owner review. There are no unresolved implementation blockers; stronger attribution of non-idempotent submission outcomes and the other documented API/storage limitations remain explicit constraints. Owner visual verification and independent source review are outstanding.

Development checks caught a test-only type import, an overly broad confirmation-fixture union annotation, and an order-sensitive JSON comparison in review success matching. These were corrected without weakening tests; request/response comparison now uses the existing schema ordering. Existing npm `python` configuration warnings and Rollup notices about comments in existing Zod code are non-failing; no dependency changes or suppressed checks were introduced.

## Local launch and handoff

Reuse running services, or start them from the repository root after the existing synthetic database is available:

```sh
npm run build:api
DATABASE_URL=postgresql://funding_guard:synthetic_local_only@127.0.0.1:15433/funding_guard_m3a_test PORT=3001 npm run start --workspace @funding-guard/api
```

In another terminal: `npm run dev --workspace @funding-guard/web`. Open `http://127.0.0.1:5173`. Keep database URLs out of frontend/Vite environment variables. For database validation:

```sh
DATABASE_TEST_URL=postgresql://funding_guard:synthetic_local_only@127.0.0.1:15433/funding_guard_m3a_test npm run check:database
```

Missing `DATABASE_TEST_URL` remains an intentional setup failure. The prototype is synthetic, local and unauthenticated. Evidence review is manual only. AI/Bedrock, copilot, stretch scenarios, production auth/hosting, migrations and M5/M6/M7 remain unauthorized. No commit, push or merge is performed. Stop for owner visual verification and independent source review.

## Independent PR #9 review remediation — December 2, 2026

Baseline: PR #9 head `05c58d6c9613d17a568f16b7d63c4d5424bf2ede`, with owner-reported passing CI (519 standard + 86 PostgreSQL tests, 605 distinct). Preflight verified that exact HEAD, branch `feat/evidence-history-ui` and a clean working tree.

### P2: historical reassessment destination integrity

The composition initializer now distinguishes an absent historical request from a saved request with an explicit null alternative destination. Absence retains the portfolio-context destination; saved null initializes the no-alternative-search option, and an explicitly saved destination is preserved. A small `initialProposal` helper is used directly by `Decisions` for initial rows/target. It preserves transfer order, duplicate endpoint rows, account IDs and exact integer-cent amounts through the existing BigInt-backed USD formatting/parsing. It never evaluates or selects a plan.

Regressions cover null with a nonempty workspace destination, explicit saved destination overriding context, normal portfolio initialization, alternatives-only requests, exact cents including one cent and MAX_SAFE_INTEGER, and reassessment rendering without evaluation/selection dispatch.

### P2: evidence adoption acknowledgement lifecycle

Adoption controls are now owned by the particular immutable recovery-intent object, rather than by source content or matching evidence ID. A small pure control-state model clears both the chosen record and acknowledgement when the intent changes or completes. `MutationNotice` applies that reset before committing controls for the new intent, avoiding a stale-acknowledgement render. Choosing a different record clears acknowledgement, and acknowledgement cannot be set without a choice. The adoption click also checks that the store still owns the same intent, so an obsolete control callback cannot adopt into a newer mutation.

Regressions include consecutive intents with identical payloads, completion followed by reuse of the same record, changing the choice, preserving deliberate controls during reads for the same intent, and two uncertain submissions that can both match one existing record. The latter uses the real mutation store with controlled API responses: the second submission remains unresolved until a fresh choice, acknowledgement and the unchanged authoritative version guard all permit explicit adoption. Each mutation is dispatched once; no retry is introduced. Matching checks, read-only reconciliation, journals and mutation-store adoption rules remain unchanged.

### P3: history loading/error reset

History detail reads now use a small testable detail-state store alongside the existing pagination store. Manual refresh, workflow invalidation and unmount clear selected identity, detail, loading and error state and abort the active read. A generation guard prevents late successes, failures and completion handlers from restoring obsolete state or overwriting a newer open record. Opening and retrying a detail still perform the existing bounded, read-only client request.

Focused regressions cover clearing an in-flight request, clearing prior errors, late rejection after clear, and an old result arriving after a newer record. The accepted history layout, immutable assessment rendering and read-only selection boundary are unchanged.

### Scope and validation

Changes are limited to `Decisions.tsx`, `proposal.ts`, `Evidence.tsx`, new `evidence/adoption-controls.ts`, `history/History.tsx`, `history/store.ts`, new `test/pr9-remediation.test.ts` and this report. No CSS/visual redesign, backend, dependency/lockfile, contract, schema, migration, financial-algorithm, selection-recovery or evidence-mutation protocol change was made. All 605 baseline tests remain enabled.

Executed successfully on December 2, 2026. Logs are under ignored `.cache/m4c-pr9-review`.

| Required command                                                                | Actual result                                                                                                            |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `npm test -- apps/web/test`                                                     | Passed: 200/200 frontend tests in 7 files                                                                                |
| `npm run check`                                                                 | Passed: lint, formatting, strict type checks, 532/532 standard tests in 19 files, backend and frontend production builds |
| `npm run check:database` with explicit established isolated `DATABASE_TEST_URL` | Passed: 86/86 PostgreSQL tests in 3 files                                                                                |
| `npm run smoke:api`                                                             | Passed: compiled backend liveness and graceful shutdown                                                                  |
| `npm audit --audit-level=high`                                                  | Passed: zero vulnerabilities                                                                                             |
| `npm audit --omit=dev --audit-level=high`                                       | Passed: zero vulnerabilities                                                                                             |
| `git diff --check`                                                              | Passed                                                                                                                   |

The standard suite increased from 519 to 532 with 13 focused regressions; PostgreSQL remains 86. This preserves all 605 baseline tests and yields 618 distinct passing tests. The frontend count is a subset of the standard suite. No required command was omitted, and no existing test was weakened or skipped. Final scope inspection confirmed unchanged backend/domain/contracts, manifests/lockfile, schema/migrations and CSS. The existing npm `python` configuration warning and Rollup notices concerning comments in existing Zod code remain non-failing.

The new lifecycle regressions use the existing Vitest state models and React server-rendering tooling; no new browser/DOM testing dependency was introduced. They do not constitute a new interactive browser walkthrough. No commits, pushes, merges or M5 work were performed. Stop for independent review.
