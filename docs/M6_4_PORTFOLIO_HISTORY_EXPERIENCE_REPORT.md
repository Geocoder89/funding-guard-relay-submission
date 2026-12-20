# M6.4 Portfolio and Decision History Product Experience

Implemented on `feat/product-experience` at base `f35a47f`, preserving the accepted M6.2 and M6.3 working-tree changes. Concept 06 guided the forest financial overview, shared-scale coverage bars, adjacent funding review, and chronological history with a separate saved assessment detail.

## Changed files

| File                                                   | M6.4 change                                                                                                                       |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `apps/web/src/portfolio/Portfolio.tsx`                 | Financial overview, funding review actions, pending evidence, expected receipts and disclosure of existing financial diagnostics. |
| `apps/web/src/portfolio/AccountCoverage.tsx`           | Shared-scale coverage bars and accessible exact account figures.                                                                  |
| `apps/web/src/history/History.tsx`                     | Chronological saved assessments, snapshot-specific outcomes, selection details, retry and reassessment.                           |
| `apps/web/src/App.tsx`                                 | Guarded navigation with destination or saved request context and focus restoration.                                               |
| `apps/web/src/funding-guard.css`                       | Responsive Portfolio and History styles using the existing M6 tokens.                                                             |
| `apps/web/test/portfolio-history-presentation.test.ts` | Focused presentation and guard regressions.                                                                                       |
| This report and `docs/screenshots/m6-4/`               | Verification and captures from the actual application.                                                                            |

## Financial semantics

Portfolio uses the validated server totals for settled cash, verified obligations included in the horizon, and funds still required across accounts. Gross raw surplus sums each account's nonnegative raw surplus using integer arithmetic. It stays separate from the sum of account gaps and from permission-aware transferable amounts. Expected receipts remain separate and contingent. Policy, horizon, undated obligations, evidence requirements, reserve information and dependency exposure stay available.

Coverage bars share the greatest of settled cash and assessed obligations plus hard reserve across all accounts. The chart uses five portions with exact text equivalents in each account disclosure. Cash covering obligations is committed obligations less the reported obligation shortfall. Cash covering the hard reserve is the requirement less the reported reserve deficiency. Raw surplus, unfunded obligations and unfunded hard reserve use their assessed amounts directly. Widths use integer basis points. This is a coverage view of the financial position. It makes no allocation to particular bills. Soft reserve preferences and permitted destinations appear separately.

History uses the API's recording order and cursor pagination. Each card identifies its saved snapshot, assessment and separate selection status. An alternatives-only assessment uses its stored top-ranked candidate when available. Amounts after a prohibited movement are shown as unavailable. A detail fetch shows the saved snapshot and the current version at the time of that read. Recorded selections use the canonical plan ID; their amounts come from the corresponding stored plan. Reassessment copies the saved request through the existing edit guard and requires a fresh evaluation. Opening either the History or Portfolio route to Funding decisions makes no evaluation, selection or AI call.

## Browser verification

Firefox ran the actual React application through Vite and Express against disposable PostgreSQL schemas. The rehearsal used the existing offline extraction fixture and no live provider. A second isolated schema supplied the restricted-account scenario. The recorded simulated selection was created through the real HTTP selection endpoint with a canonical plan and idempotency key, then inspected in the UI.

- At snapshot 1 the Portfolio showed $23,000 settled cash, $21,000 in verified obligations, $6,000 gross raw surplus and a $4,000 Bathroom gap. The Portfolio action opened the composer with Bathroom selected and did not send an evaluation.
- Pending material evidence at snapshot 2 kept Kitchen at $8,000 and blocked simulated selection. Explicit confirmation advanced to snapshot 3, raised verified Kitchen obligations to $10,000, and kept total settled cash and Bathroom's account gap unchanged. Portfolio then showed $23,000 in verified obligations and $4,000 gross raw surplus. The $15,000 expected receipt remained separate from settled cash.
- The revised $4,000 proposal produced a $2,000 shortfall and $15,000 of new contingent receipt exposure. History showed the three persisted assessments and the separate snapshot 1 simulated selection. Detail distinguished saved snapshots from the current snapshot. Reassessment restored the exact original transfer and destination, waited for explicit evaluation, and created a new decision at snapshot 3. The original selection ID remained attached to snapshot 1.
- A restricted Kitchen account still showed $4,000 raw surplus and showed zero permission-aware transferable surplus. Keyboard activation opened the coverage disclosure. The saved detail and decision workflow received focus after navigation.

| Case                  | Actual application screenshot                                                          |
| --------------------- | -------------------------------------------------------------------------------------- |
| Initial Portfolio     | [Recorded cash and commitments](screenshots/m6-4/01-initial-portfolio.png)             |
| Revised Portfolio     | [After human confirmation](screenshots/m6-4/02-revised-portfolio.png)                  |
| Pending Portfolio     | [Material evidence notice](screenshots/m6-4/03-pending-material-evidence.png)          |
| Restricted Portfolio  | [Raw and permission-aware amounts](screenshots/m6-4/04-restricted-funding.png)         |
| Mobile Portfolio      | [390 px coverage and review](screenshots/m6-4/05-mobile-portfolio.png)                 |
| Empty History         | [Before the first assessment](screenshots/m6-4/06-empty-history.png)                   |
| Multiple decisions    | [Three saved assessments](screenshots/m6-4/07-multiple-saved-assessments.png)          |
| Historical detail     | [Snapshot 2 record](screenshots/m6-4/08-historical-detail.png)                         |
| Selection detail      | [Snapshot 1 simulated choice](screenshots/m6-4/09-recorded-selection-detail.png)       |
| Mobile History        | [390 px timeline](screenshots/m6-4/10-mobile-history.png)                              |
| Explicit reassessment | [Saved request in the current composer](screenshots/m6-4/11-explicit-reassessment.png) |

## Responsive layout and accessibility

Firefox measurements include navigation, the closed shared confirmation notice and the footer. The Portfolio state is the confirmed fixture with diagnostics collapsed. History contains three saved assessments with no detail open.

| Viewport    | Portfolio height | Portfolio viewports | History height | History viewports |
| ----------- | ---------------: | ------------------: | -------------: | ----------------: |
| 320 × 720   |         2,136 px |                2.97 |       1,741 px |              2.42 |
| 390 × 844   |         1,870 px |                2.22 |       1,666 px |              1.97 |
| 768 × 900   |         1,649 px |                1.83 |       1,241 px |              1.38 |
| 1024 × 900  |         1,255 px |                1.39 |       1,176 px |              1.31 |
| 1440 × 1000 |         1,295 px |                1.30 |       1,196 px |              1.20 |

The document showed no horizontal overflow for either view at all five sizes. The expanded historical detail at 320 px also fit the document width. At 390 px the Portfolio is slightly beyond the two-viewport goal with all three account summaries and funding review visible in normal scroll order. The browser used the real cursor endpoint with a two-row page size to exercise keyboard pagination. An injected unavailable-detail response displayed its error and correlation reference, and Retry loaded the saved record from the server. Coverage uses labelled text equivalents, and key statuses appear as text alongside color and pattern.

Firefox exercised the desktop and narrow layouts, visible focus, and selected keyboard interactions. Screen readers, Safari/iOS, physical touch devices and participant comprehension remain untested. Document height increases with more accounts, saved decisions or expanded disclosures. History reflects the snapshot at the time of each read and refreshes through the existing controls.

## Validation

| Command                                   | Actual result                                                                                                           |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `npm test -- apps/web/test`               | Passed 270 frontend tests across 12 files.                                                                              |
| `npm run check`                           | Passed lint, formatting, type checks, 899 standard tests across 37 files, and the production build.                     |
| `npm run check:database`                  | Passed Prisma validation and 126 PostgreSQL tests across four suites using the established isolated synthetic database. |
| `npm run smoke:api`                       | Passed compiled backend liveness and graceful shutdown.                                                                 |
| `npm audit --audit-level=high`            | Zero vulnerabilities reported.                                                                                          |
| `npm audit --omit=dev --audit-level=high` | Zero vulnerabilities reported.                                                                                          |
| `git diff --check`                        | Passed, including explicit whitespace checks for the new text files.                                                    |

The combined result is 1,025 tests, preserving the 1,018-test baseline and adding seven standard regressions. The initial parallel validation hit a shared Prisma generation collision. The final project check, PostgreSQL suite and smoke test ran sequentially and passed. Live providers were disabled. Read-only metadata for all three inference ledgers matched the M6.3 snapshot. The working tree remains uncommitted for independent review.
