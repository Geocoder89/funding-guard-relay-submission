# M6.2b Signature Decision Experience refinement

Branch `feat/product-experience` from `f35a47f`. This hel`refinement builds on the M6.2a workspace and is ready for independent source and visual review once the checks below are complete. Concept 06 remains the visual reference.

## Review findings

| Finding                                   | Resolution                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| UX-01 · Alternatives-only                 | A requested alternatives search with an empty transfer list treats `EMPTY_PLAN` as expected. The brief identifies the alternatives-only assessment, shows coverage and residual outcomes for the saved option, and preserves unavailable and no-feasible-plan states. Genuine invalid input still displays diagnostics.                                                                                                                                                                                                                                                                                                       |
| UX-02 · Compact intelligence              | The brief identifies the provider origin, accepted headline, grounded highlighted claim and distinct review priority. The receipt highlight uses the same correlated plan facts and suppresses zero-only repetition. Other selected claims retain their server text. Equivalent highlight and priority text appears once. Supporting details retain every exact mandatory warning. The main assessment independently renders evidence and date blockers, movement restrictions, account-level deterioration, reserve deficiency, receipt exposure and acknowledgement conditions before intelligence loads or after fallback. |
| UX-03 · Recorded graph edges              | The map draws directional connectors between the actual typed edge endpoints. A connector exists only when both endpoints are included in the current plan overview. The inspector and complete text list expose the real prerequisite relationships. Neither geometry nor adjacency creates an edge.                                                                                                                                                                                                                                                                                                                         |
| UX-04 · Graph coverage and identity       | Obligations, milestones and receipts have distinct labels and styling. Supported record identifiers distinguish entities within the same account. Isolated entities remain inspectable. Newly and previously exposed receipts have explicit labels. The overview shows up to three nodes per type, with all prerequisite edges and remaining inspectable nodes available in the disclosure. Account-level shortfall stays separate from individual obligation allocation.                                                                                                                                                     |
| UX-05 · Funding comparison                | The aligned rows give positive shortfall, reserve deficiency and contingent exposure cells stronger visual emphasis. The composition bar represents relative saved transfer contributions, with the exact amounts in the adjacent list. Eligibility, residual gaps, soft reserve use and canonical IDs continue to come from the evaluated plan.                                                                                                                                                                                                                                                                              |
| UX-06 · Responsive refinement             | Analysis placement uses available content width. Both reference tablet sizes show the map and comparison side by side. The narrow editor gives account fields their full row width. The earlier in-flow mobile action links to Evidence or focuses the comparison. It occupies layout space and does not overlay the keyboard or focused controls.                                                                                                                                                                                                                                                                            |
| UX-07 · Action hierarchy and restrictions | A fully eligible stored option can take visual priority while the original proposal stays prominent when it is the only fully eligible plan. Blocked actions remain visibly disabled. Prohibited movement reasons and donor restrictions appear before technical disclosure. Partial funding shows the account gaps and retains explicit acknowledgement. An original and option sharing one canonical plan still share one selection action.                                                                                                                                                                                 |

The refinement keeps the Concept 06 forest brief, comparison and ripple panels. For longer or branching graphs it uses a bounded overview with text inspection. The full-page count can exceed the concept target when warnings, plan rows and the two relationship views are meaningful. No financial rewrites, backend features, provider changes, new packages, migrations, or redesign of the other workspaces were introduced.

## M6.2b changed files

| File                                            | Purpose                                                                                                                                          |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `apps/web/src/decisions/DecisionExperience.tsx` | Alternatives-only state, provider-independent primary safeguards, funding composition, risk emphasis and action hierarchy.                       |
| `apps/web/src/decisions/DecisionResults.tsx`    | Removes the expected empty-original diagnostic from the alternatives-only legacy detail.                                                         |
| `apps/web/src/decisions/Intelligence.tsx`       | Compact grounded highlight and distinct priority, exact warnings disclosure and alternatives-only summary.                                       |
| `apps/web/src/decisions/RippleMap.tsx`          | Typed graph projection, endpoint connectors, complete relationship disclosure and inspector.                                                     |
| `apps/web/src/funding-guard.css`                | Typed nodes, connector styling, comparison tones, tablet layout and narrow editor.                                                               |
| `apps/web/test/decision-presentation.test.ts`   | Primary visible safeguards, alternatives-only success/partial/no-plan, invalid and restricted states, mixed changes and reserve-only deficiency. |
| `apps/web/test/intelligence.test.ts`            | Actual offline runtime responses for multiple emphases and priorities, fallback, unavailable output and alternatives-only copy.                  |
| `apps/web/test/ripple.test.ts`                  | Exact identities, branching, convergence, bounded overview, isolated obligations and exposure classification.                                    |
| This report and `docs/screenshots/m6-2b/`       | Verification and screenshots from the actual application.                                                                                        |

## Browser verification and accessibility

Headless Firefox ran the real React, Vite and Express application with three disposable PostgreSQL schemas. Browser-only harnesses injected mock extraction and intelligence, deterministic fallback for invalid ordering, an unavailable provider, delayed baseline loading and a definitive stale HTTP response. The financial decisions used the real engine and API. The stale and transport variants were isolated offline responses.

- Snapshots 1, 2 and 3 reconciled across pending evidence and human confirmation. The owner path kept simulated selection blocked while evidence was pending. The revised USD 4,000 Kitchen proposal still added a USD 2,000 obligation shortfall and exposed USD 15,000 in contingent expected receipts. The stored USD 2,000 Kitchen plus USD 2,000 Office option closed the same destination gap without either additional risk.
- The revised decision rendered real movement and eligibility facts before the delayed narrative loaded. A deliberate explanation request retained the exact facts and mandatory warnings while changing the grounded emphasis. Invalid and unavailable providers preserved deterministic fallback and the independent safeguards. A verified stale response removed actions and stayed effective across navigation.
- The original showed its two recorded edges and the split showed an empty affected-path state. The branching fixture showed six connectors and multiple bills and receipts. The disclosure exposed all six recorded relationships and the omitted isolated entity. The map does not allocate unpaid amounts to a bill.
- A prohibited donor showed the actual restriction, and a partial alternatives-only search showed USD 4,000 residual target gap with an unchecked acknowledgement and no invalid-proposal warning.
- The browser exercised native modal tab containment, Escape at five widths, opener and brief focus, retained edited input after dismissal, inline invalid-amount handling, and visible focus restoration. It exercised the mobile Evidence and comparison actions, the node inspector and full relationship disclosure. Text, pressed states and named controls convey node and plan state alongside color. This was not a full accessibility audit. VoiceOver, Safari/iOS, a real on-screen keyboard and comprehension with participants remain open.

## Screenshots

| Case                                  | Actual application screenshot                                                                                   |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Revised Kitchen desktop               | [1440 px](screenshots/m6-2b/01-revised-desktop.png)                                                             |
| Revised Kitchen mobile                | [390 px](screenshots/m6-2b/02-revised-mobile.png)                                                               |
| Revised Kitchen tablets               | [768 px](screenshots/m6-2b/03-revised-tablet-768.png) · [1024 px](screenshots/m6-2b/04-revised-tablet-1024.png) |
| Original dependency path              | [Linear path and inspector](screenshots/m6-2b/05-original-path.png)                                             |
| Split dependency state                | [Empty affected-path state](screenshots/m6-2b/06-split-path-state.png)                                          |
| Branching and converging dependencies | [Graph with expanded relationship details](screenshots/m6-2b/07-branching-paths.png)                            |
| Pending material evidence             | [Evidence review required](screenshots/m6-2b/08-pending-evidence.png)                                           |
| Restricted movement                   | [Prohibited funding proposal](screenshots/m6-2b/09-restricted-funding.png)                                      |
| Partial alternatives-only funding     | [Search outcome](screenshots/m6-2b/10-partial-alternatives-only.png)                                            |
| Intelligence fallback                 | [Deterministic result after invalid provider output](screenshots/m6-2b/11-intelligence-fallback.png)            |
| Mobile proposal editor                | [Full-width labelled fields](screenshots/m6-2b/12-mobile-editor.png)                                            |

## Measured layout

Heights were measured in Firefox with the revised Kitchen decision, accepted mock explanation and closed disclosures. The editor was dismissed during measurement. The 390 px mobile action is visible within the first viewport, above the intelligence narrative and in normal page flow. The restored decision claims and warnings make the overview longer than the Concept 06 targets.

| Viewport    | Document height | Viewports |
| ----------- | --------------: | --------: |
| 320 × 844   |        2,938 px |      3.48 |
| 390 × 844   |        2,498 px |      2.96 |
| 768 × 1000  |        1,750 px |      1.75 |
| 1024 × 1000 |        1,693 px |      1.69 |
| 1440 × 1000 |        1,379 px |      1.38 |

At all five widths the page had no horizontal viewport overflow and the editor fit the viewport. The two tablet layouts placed the analysis panels side by side. All twelve screenshots were refreshed after the final source and style edits. The branching screenshot shows the recorded edge connectors beside the expanded relationship list, and the split screenshot shows the absence of affected paths for that plan.

## Final validation

| Check                                     | Result                                                                                             |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `npm run check`                           | Passed. 881 standard tests across 35 files, lint, formatting, type checks and production build.    |
| `npm run check:database`                  | Passed. 126 PostgreSQL tests across four suites using the established isolated synthetic database. |
| `npm run smoke:api`                       | Passed. Compiled API liveness and graceful shutdown.                                               |
| `npm audit --audit-level=high`            | Passed. Zero reported vulnerabilities.                                                             |
| `npm audit --omit=dev --audit-level=high` | Passed. Zero reported vulnerabilities.                                                             |
| `git diff --check`                        | Passed, including explicit whitespace checks for untracked deliverables.                           |

**1,007 tests passed**, preserving the 992-test baseline and adding 15 standard regressions. The full checks used disabled live providers, and the browser used offline synthetic providers. The interrupted run completed the required checks and final screenshot refresh. The continuation verified the outputs, captures and working tree, then completed this report. Read-only metadata for all three inference ledgers matched the M6.2a snapshot. The changes remain uncommitted for independent source and visual review.
