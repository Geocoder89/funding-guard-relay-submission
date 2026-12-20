# M6.2a Product experience and Funding decisions

Implemented on `feat/product-experience` from merged M5d commit `f35a47f`. Concept 06 is the visual and interaction reference. The application uses the existing React workspace and live application read models. The verification below uses synthetic PostgreSQL fixtures and offline providers.

## Architecture and scope

| Area                               | Implementation                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shared shell                       | `App.tsx` retains the four existing routes, navigation semantics, skip link, and workspace guards. Keyboard navigation moves focus to the destination main region. The decision route uses the shared evidence notice in a compact form. Evidence, Portfolio, and History retain their workflows.                                                                                                                                                                          |
| Visual foundation                  | `funding-guard.css` supplies the forest and neutral palette, semantic status and focus tokens, shared controls, responsive navigation and the editorial serif decision heading. Reused existing typography, navigation glyphs, money formatters, controls and badges.                                                                                                                                                                                                      |
| Proposal editor                    | `Decisions.tsx` uses a labelled native dialog with a desktop side panel and full-screen mobile styling. It retains the existing draft parser, all supported transfers and alternatives-only evaluation. The existing store invalidates the assessment immediately after an edit. Unchanged dismissal preserves the assessment and returns focus to the opener. An invalid submission keeps its input and error in the editor. Successful evaluation focuses the new brief. |
| Decision brief and plan comparison | `DecisionExperience.tsx` uses the saved decision, stored plan identity and backend ranking. It aligns target funding, residual destination and portfolio gaps, shortfalls, reserve deficiency, receipt exposure, movement and simulated selection. Additional obligation shortfall sums positive per-account changes from the saved before/after positions. No financial calculations were added to the engine.                                                            |
| Ripple map                         | The same component renders active recorded edges as inspectable nodes grouped by entity type. The selected node shows its incoming and outgoing prerequisite relationships. Plan selection switches the map to that stored option. Baseline and remaining exposure and post-transfer settled account positions remain available through disclosures.                                                                                                                       |
| Intelligence                       | `Intelligence.tsx` retains the baseline and explicit explanation request lifecycles, origin display, response validation, cancellation, timeout and fallback. The compact brief shares the selected canonical comparison identity. The full server-authored explanation and exact warnings remain available through disclosure. A recognized stale HTTP 409 marks only the corresponding saved decision stale in `store.ts`.                                               |
| Tests and reference                | Frontend tests cover the modal markup, comparison rendering and canonical actions, stale invalidation, and reassessment. The static supplied concept HTML is excluded from formatting to preserve its original representation. The reference documents were formatted for the workspace check.                                                                                                                                                                             |

## Design adaptations and safeguards

- The page uses the real financial objective, actual saved snapshot version and recorded movement and simulated selection statuses. It avoids the concept's fixture switcher, journey completion indicators, AI replay, hardcoded transfers and fabricated history. The approved palette and split brief remain visible.
- The API exposes material evidence and verified facts, but the saved decision does not establish a single evidence record as the cause of its result. The page links to the Evidence workflow and shows pending review prominently. When the shared workspace records a review result, a compact notice keeps details available.
- Core restrictions and amounts stay visible in the main brief and aligned metrics. Full server wording, individual factual claims and technical codes are accessible through disclosure. Empty, prohibited and alternatives-only cases use the saved result. Missing obligation due dates remain visible even before intelligence loads. The post-transfer cash section shows saved positions, not a time-series forecast.
- When both columns refer to one canonical stored plan, the page offers one selection action. Partial funding retains remaining account gaps and the explicit acknowledgement. Pending evidence, stale results, invalid proposal and uncertainty prevent recording through the respective existing guards. The selection and recovery transaction, idempotency, financial engine and human verification paths remain in place.
- The mobile contextual action is in flow after the decision brief. It links to Evidence for pending review or focuses the comparison when an actionable assessment exists. The in-flow treatment avoids overlaying controls, error messages and the editor when the keyboard appears.
- Dependency cards represent active relationships from the evaluated plan. They identify potentially affected obligations, recorded prerequisites and contingent receipt exposure without asserting allocation, delay or actual loss. Identifiers and exact paths remain inspectable.

## Browser verification

Headless Firefox exercised React, Vite, Express and real PostgreSQL through loopback using two temporary schemas. The normal fixture was evaluated before evidence, with pending material evidence and after explicit confirmation. A second synthetic fixture exercised a prohibited donor and a partially funded alternative.

- Verified Kitchen remained USD 8,000 during pending extraction at snapshot 2. Explicit confirmation advanced the fixture from snapshot 2 to 3 and created a new verified USD 10,000 revision. The old decision was rejected with HTTP 409 `STALE_SNAPSHOT`. A separate correctly formed 409 response from the intelligence route hid selection actions and remained sticky across navigation.
- The revised USD 4,000 proposal showed USD 2,000 additional obligation shortfall and USD 15,000 newly exposed contingent receipts. The stored USD 2,000 Kitchen plus USD 2,000 Office split closed Bathroom’s target without either additional risk. The restricted case showed prohibited movement. The partial case retained USD 4,000 residual target gap and kept selection disabled before acknowledgement.
- The initial narrative used zero provider dispatches. The explicit explanation made one mock dispatch and preserved the exact facts, mandatory warnings and available selection controls. A separate invalid provider reply displayed deterministic fallback.
- Keyboard checks covered modal tab containment, Escape dismissal, opener focus restoration and focus on a newly evaluated brief. Dirty dismissal retained input and removed the old assessment. A validation error focused the inline message and kept the panel open.
- The pending mobile action navigated to Evidence. The normal mobile action focused the comparison. Node inspection exposed recorded prerequisites and the safe split showed an empty affected-path state.

## Screenshots

All screenshots are from the React application with synthetic fixtures and offline providers.

| Scenario                  | Screenshot                                                   |
| ------------------------- | ------------------------------------------------------------ |
| Initial Kitchen           | [Desktop](screenshots/m6-2a/01-initial-kitchen.png)          |
| Pending material evidence | [Desktop](screenshots/m6-2a/02-pending-evidence.png)         |
| Revised Kitchen           | [Desktop](screenshots/m6-2a/03-revised-kitchen.png)          |
| Original versus split     | [Comparison](screenshots/m6-2a/04-original-versus-split.png) |
| Restricted funding        | [Desktop](screenshots/m6-2a/05-restricted-funding.png)       |
| Partial funding           | [Desktop](screenshots/m6-2a/06-partial-funding.png)          |
| Intelligence fallback     | [Desktop](screenshots/m6-2a/07-intelligence-fallback.png)    |
| Proposal editor           | [Desktop](screenshots/m6-2a/08-desktop-editor.png)           |
| Decision overview         | [Mobile](screenshots/m6-2a/09-mobile-overview.png)           |
| Proposal editor           | [Mobile](screenshots/m6-2a/10-mobile-editor.png)             |

## Measured layout and accessibility

With the revised Kitchen decision, accepted mock explanation, disclosures closed and modal dismissed, Firefox measured the document heights below. The 1440 × 1000 desktop view fits the Concept 06 target. The 390 × 844 mobile view is about 2.62 viewports, just beyond the approximate 2.6 target. A narrower 320px viewport needs additional vertical space. All five widths had no horizontal document overflow and the editor stayed within the viewport width.

| Viewport    | Page height | Viewports |
| ----------- | ----------: | --------: |
| 320 × 844   |    2,607 px |      3.09 |
| 390 × 844   |    2,210 px |      2.62 |
| 768 × 1000  |    1,683 px |      1.68 |
| 1024 × 1000 |    1,626 px |      1.63 |
| 1440 × 1000 |    1,287 px |      1.29 |

The modal uses native focus containment and Escape behavior, a labelled title, labelled inputs and an inline alert. The comparison uses table headers and a focusable landmark. The ripple inspector uses named buttons, pressed states and a live region for the selected node. Sampled palette contrast ratios were 13.29:1 for primary text on canvas, 8.62:1 for white on the primary action, 12.31:1 for brief text on forest, 9.93:1 for highlighted brief figures, and 5.22:1 for focus green on canvas. These checks do not constitute a full accessibility audit. Screen-reader use, actual mobile on-screen keyboards, Safari/iOS and participant comprehension still need verification. Complex multi-account assessments may be longer than the flagship fixture.

## Regression validation

| Check                                     | Actual result                                                                                   |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `npm run check`                           | Passed. 866 standard tests across 34 files, lint, formatting, type checks and production build. |
| `npm run check:database`                  | Passed. 126 tests across four suites on the established isolated PostgreSQL test service.       |
| `npm run smoke:api`                       | Passed. Compiled API liveness and graceful shutdown.                                            |
| `npm audit --audit-level=high`            | Passed. Zero reported vulnerabilities.                                                          |
| `npm audit --omit=dev --audit-level=high` | Passed. Zero reported vulnerabilities.                                                          |
| `git diff --check`                        | Passed.                                                                                         |

**992 distinct tests passed**, preserving the accepted 986 tests and adding six frontend regressions. The full suite ran with live providers disabled. The read-only metadata snapshots for all three inference ledgers matched before and after final validation. The build retained the existing Zod annotation and local npm configuration warnings.

## Review and follow-up

Review the compact warning hierarchy, relative prominence of the comparison and map, and mobile density before further redesign. Follow-up acceptance should include larger dependency graphs and longer plan lists, real mobile keyboard checks, and task-based participant review. Evidence, Portfolio, and History redesigns remain separate milestones.
