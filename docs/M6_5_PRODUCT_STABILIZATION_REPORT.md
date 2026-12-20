# M6.5 cross-application stabilization and release readiness

The work builds on the accepted M6.2–M6.4 changes on `feat/product-experience`, based on `f35a47f`. Concept 06 remains the approved reference.

## Follow-up findings

| Finding                                | Resolution                                                                                                                                                                                                                                                                                                                                                               |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| EV-01 · Source in verification         | The original communication is open when verification starts. Long source text has a bounded, keyboard-focusable scrolling region.                                                                                                                                                                                                                                        |
| EV-02 · Multiple observations          | The workspace and review dialog share the candidate renderer. Unresolved candidates open for inspection and distinguish original provider excerpts, application-attached context and offsets. Correction fields still start blank.                                                                                                                                       |
| EV-03 · Pending material warning       | Portfolio, Evidence and Funding decisions share a caution surface and explicit selection-blocking text.                                                                                                                                                                                                                                                                  |
| EV-04 · Readable dates                 | UTC timestamps appear in the Evidence workspace and review dialog. Provenance retains the supplied timestamp and exact stored recorded/review times.                                                                                                                                                                                                                     |
| EV-05 · Submission paths               | Shared source inputs precede an explicit extraction action and a separate manual form disclosure. Recovery can reopen manual entry with the preserved source. Changing inputs dispatches no extraction.                                                                                                                                                                  |
| PH-01 · Mobile funding review          | An in-flow link above the coverage overview takes keyboard and mobile users to the existing funding review actions.                                                                                                                                                                                                                                                      |
| PH-02 · Saved movement and eligibility | History labels both at the saved snapshot. An invalid original proposal retains its own blocked assessment even if a separate alternative is eligible.                                                                                                                                                                                                                   |
| PH-03 · Shared scale                   | A compact axis labels the common scale, with an intermediate marker on wide screens. Exact text and disclosure values remain accessible.                                                                                                                                                                                                                                 |
| PH-04 · Uncertainty references         | Portfolio identifies the verified account when the read model supports the relationship. Record IDs remain available through disclosure.                                                                                                                                                                                                                                 |
| PH-05 · History timestamps             | Recording and selection timestamps use the common UTC format, with exact values available in stored record metadata.                                                                                                                                                                                                                                                     |
| PH-06 · Detail focus                   | The selected History record receives focus and scrolls into view; an unavailable detail receives the same focus treatment and offers a retry.                                                                                                                                                                                                                            |
| M6.2b · Graph and reading order        | Comparison precedes the dependency map visually and in DOM order. At tablet content widths, the map can use the full analysis width. Higher contrast connectors use the same recorded edges and existing text equivalents. The duplicate pending-evidence action was reduced to the warning action. The compact grounded highlight and review priority remain available. |

The scope preserved the financial engine, evidence mutation and selection journals, canonical plan resolution, independent verification, contracts, pipelines for provider validation, and simulated-only selection.

## Changed files

- Evidence presentation and controls in `apps/web/src/evidence/Evidence.tsx` and `apps/web/src/evidence/EvidenceRecord.tsx`.
- Portfolio presentation in `apps/web/src/portfolio/Portfolio.tsx`, `apps/web/src/portfolio/AccountCoverage.tsx` and shared display formatting in `apps/web/src/portfolio/format.ts`.
- Saved decision presentation in `apps/web/src/history/History.tsx` and cross-workspace focus in `apps/web/src/App.tsx`.
- Funding decision layout and graph in `apps/web/src/decisions/DecisionExperience.tsx`, `apps/web/src/decisions/RippleMap.tsx`, and shared styling in `apps/web/src/funding-guard.css`.
- Regression coverage in `apps/web/test/evidence-presentation.test.ts` and `apps/web/test/portfolio-history-presentation.test.ts`.
- Development startup and verification in `README.md`, dependency audit enforcement in `.github/workflows/ci.yml`, and this report with `docs/screenshots/m6-5/`.

## Development and CI

The [local startup and validation sequence](../README.md#reproduce-the-local-workspace-and-release-checks) covers a locked install, isolated loopback PostgreSQL, migration and synthetic seed, Prisma generation and shared contract builds, disabled provider configuration, Vite cache recovery and cleanup. Run project, database and smoke checks in sequence. Multiple local writers to the same generated Prisma directory can collide with an `EEXIST` error. A clean sequential rerun uses the same dependencies and generated files.

The GitHub Actions quality job runs the full and production dependency audits at the high threshold immediately after the locked install. Both steps propagate failure to CI. Existing lint, formatting, type checks, builds, smoke and PostgreSQL validation remain in their existing jobs. GitHub execution awaits the independent handoff.

## Browser and accessibility verification

The complete workflow passed in installed Firefox and Chromium using the real React, Express and PostgreSQL application on loopback. Two disposable schemas separated the connected Kitchen workflow from ambiguous and invalid extraction. The rehearsal injected offline provider fixtures, including a captured synthetic excerpt replay. The live providers stayed disabled. Each engine recorded three offline extraction calls and two explicitly requested narrative calls. The first complete Chromium attempt exposed intermittent focus transfer during navigation. Focus now moves to the main landmark after the new page is committed, and both final runs passed.

- Portfolio opened the proposal editor with Bathroom as the destination. The initial assessment used the verified $8,000 Kitchen obligation. Offline extraction persisted pending evidence at snapshot 2 without updating the obligation, and simulated selection stayed blocked.
- Explicit verification advanced the Kitchen obligation to $10,000 at snapshot 3. The revised $4,000 proposal added a $2,000 obligation shortfall and $15,000 contingent receipt exposure. The stored split sent $2,000 each from Kitchen and Office, closed Bathroom's $4,000 gap and added neither risk. The original graph showed its two recorded edges, and the split showed no affected paths.
- Deterministic and accepted mock intelligence preserved the same financial facts and mandatory warnings. Invalid mock ordering used the existing deterministic fallback. Simulated selection recorded the canonical split without advancing the financial snapshot. History opened the saved detail with focus and explicit reassessment created a new evaluation.
- The ambiguous review showed both candidates and the application-attached context with blank correction fields. Local validation preserved source input, acknowledgement reset after edits, a stale review was rejected without another write, and an uncertain submission retained its original journal and read-only reconciliation.
- Both browsers checked a single main landmark and page heading, named navigation with a current-page indicator, focus after navigation and history detail, Tab containment, Escape and opener restoration. The main mobile navigation and funding jump link have 44 px minimum heights. Exact numbers and recorded path lists provide text equivalents for the coverage and graph visuals.
- Sampled rendered palette pairs meet applicable text or non-text contrast thresholds. Main ink on canvas measured 13.29:1, secondary text 5.67:1, brief labels 9.71:1, warning text 10.26:1, recorded connectors on white 7.97:1, and the light-background focus outline 5.22:1. These samples and browser checks cover representative WCAG 2.2 AA criteria. VoiceOver, assistive announcements, zoom and physical touch remain owner checks.

Safari is installed. Its WebDriver session reported that remote automation is disabled. Safari settings were left as configured. The owner checklist covers Safari and WebKit acceptance. Independent participant comprehension is pending.

### Layout measurements

Document heights include navigation, compact mutation notices and the footer. The Funding decision is the revised assessment with mock intelligence, Evidence is the pending clear-extraction overview, and History includes three saved assessments. Both desktop browser engines showed no horizontal overflow at all five widths, including the exercised verification dialogs. The table shows Firefox heights; Chromium differed by at most 21 px in these states.

| Viewport    | Portfolio | Funding decisions | Evidence | Decision History |
| ----------- | --------: | ----------------: | -------: | ---------------: |
| 320 × 720   |  2,187 px |          2,938 px | 1,647 px |         1,905 px |
| 390 × 844   |  1,921 px |          2,498 px | 1,574 px |         1,762 px |
| 768 × 900   |  1,700 px |          1,868 px | 1,298 px |         1,241 px |
| 1024 × 900  |  1,240 px |          1,790 px | 1,075 px |         1,176 px |
| 1440 × 1000 |  1,279 px |          1,379 px | 1,058 px |         1,196 px |

Focused review may require vertical scrolling, particularly when competing observations are expanded. The source is visible on entry and correction controls remain reachable in the dialog's flow.

### Final screenshots

| Workspace or scenario            | Actual React captures                                                                                                                                                                               |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Portfolio                        | [Desktop](screenshots/m6-5/01-portfolio-desktop.png) · [Mobile](screenshots/m6-5/02-portfolio-mobile.png)                                                                                           |
| Revised Funding decision         | [Desktop](screenshots/m6-5/12-funding-reassessment.png) · [Tablet and recorded graph](screenshots/m6-5/14-decisions-tablet.png) · [Mobile](screenshots/m6-5/13-decisions-mobile.png)                |
| Evidence overview                | [Clear extracted observation](screenshots/m6-5/03-clear-extraction.png) · [Mobile](screenshots/m6-5/08-mobile-evidence-overview.png) · [Confirmed](screenshots/m6-5/10-confirmed-evidence.png)      |
| Evidence source and verification | [Submission](screenshots/m6-5/02-source-submission.png) · [Desktop verification](screenshots/m6-5/07-desktop-verification.png) · [Mobile verification](screenshots/m6-5/09-mobile-verification.png) |
| Ambiguity                        | [Competing candidates](screenshots/m6-5/04-shared-context-candidates.png) · [Ambiguous review dialog](screenshots/m6-5/18-ambiguous-review.png)                                                     |
| Decision History                 | [Desktop](screenshots/m6-5/16-history-desktop.png) · [Mobile](screenshots/m6-5/15-history-mobile.png) · [Historical reassessment](screenshots/m6-5/17-historical-reassessment.png)                  |

The native startup rehearsal used a fresh workspace-local PostgreSQL 16 cluster and moved to a free loopback port after the first port was already in use. All migrations applied. The synthetic seed returned `CREATED`, then `UNCHANGED`. The compiled API served snapshot 1 with extraction disabled and shut down gracefully. The disposable cluster was stopped. Docker Compose configuration validation passed and the existing daemon reported version 24.0.7. Browser and database verification used native PostgreSQL; the prior read-only Docker mount was outside this rehearsal. The locked-install instructions were reviewed, and validation reused the existing installed dependencies.

## Owner acceptance checklist

Use the synthetic workspace on the owner's Mac. Start with all live providers disabled. When rehearsing the explicit extraction and explanation actions, use only the offline mock mode documented in the README.

1. In Safari at normal zoom and again at 200%, use the keyboard to move among the four workspace entries. Check the skip link, focus order and visible focus indicators. Enable Safari keyboard navigation for all controls if needed.
2. In VoiceOver, use the Rotor to find the main landmark, headings and buttons. Confirm that the current workspace, loading or error state, and selection blocks are understandable. Open a proposal and a verification dialog. Check the announced title, Tab and Shift-Tab containment, Escape and return to the opener.
3. On a physical mobile device where available, use touch to reach funding review from the top of Portfolio. Open source and review dialogs. Verify full-width fields, scrolling, visibility of focused controls with the keyboard open, and tap targets. Check History detail focus and return navigation. Use only an existing owner-approved local access method that preserves loopback bindings.
4. In the connected Kitchen scenario, ask an independent participant to identify Bathroom's $4,000 funding objective, explain why the original revised proposal is blocked, and distinguish the $15,000 contingent receipt exposure from a guaranteed loss.
5. Ask the participant to find the supporting communication, identify the reported and verified figures, demonstrate explicit verification on the disposable fixture, and identify the stored $2,000 Kitchen plus $2,000 Office alternative. Have them reopen the saved assessment and explain what explicit reassessment does. Record observed task completion, assistance and confusion. Participant outcomes are pending.

## Validation and handoff

| Check                                     | Actual result                                                                                     |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `npm test -- apps/web/test`               | 272 tests passed in 12 files.                                                                     |
| `npm run check`                           | Passed lint, formatting, type checking, 901 standard tests in 37 files, and the production build. |
| `npm run check:database`                  | Passed Prisma validation and 126 PostgreSQL tests in four suites with the explicit isolated URL.  |
| `npm run smoke:api`                       | Compiled API liveness and graceful shutdown passed.                                               |
| `npm audit --audit-level=high`            | Zero vulnerabilities reported.                                                                    |
| `npm audit --omit=dev --audit-level=high` | Zero vulnerabilities reported.                                                                    |
| `git diff --check`                        | Passed, with separate whitespace checks for new text files.                                       |

The complete validation preserved the 1,025-test baseline and added two standard regressions, for 1,027 total. The added tests cover readable Evidence timestamps with exact provenance and the invalid-original-versus-eligible-alternative case in History. The browser rehearsal exercised navigation focus in both engines. The workspace diff and untracked candidates were inspected for credentials, database artifacts, generated caches and unrelated changes. Local rehearsal files stayed ignored. All three inference ledgers matched the prior read-only metadata snapshot. The working tree remains uncommitted for final review and owner acceptance.

## Proposed pull request

**Title** — Refine Funding Guard's product experience and stabilize the synthetic workflow

**Description** — Integrates the Concept 06 Portfolio, Funding decisions, Evidence and Decision History experiences with the existing API. Makes funding coverage, contingent exposure and required human verification easier to inspect. Keeps simulated selection, saved snapshots and recovery safeguards intact. Adds focused regressions and audit gates, documents reproducible local startup, and includes the connected offline browser rehearsal. See the milestone reports for captures, validation results and remaining owner acceptance.

## M6.5a supporting information polish

On `feat/product-experience`, the compact intelligence disclosure now renders a dedicated neutral panel. It presents the exact server-authored warnings grouped by scope, the exact supporting claims, donor restrictions, recorded paths, technical finding codes and analysis limitations. The existing decision page continues to present the main comparison, mandatory financial safeguards and selection restrictions independently of intelligence. The compact brief retains its provider origin, scoped highlight and review priority.

Evidence provenance now uses three labelled sections with definition lists. Extraction details distinguish the configured model or inference profile from a provider-reported serving model. The inspector shows unavailable serving-model metadata as unavailable. Human verification details show the stored review status, reason and any confirmed correction. The technical audit trail retains exact identifiers, timestamps, source excerpts, prompt and schema versions, findings, context attribution and UTF-16 offsets. Original provider output remains available as escaped text in a native disclosure. The ambiguous screenshot uses recorded Bedrock-format output replayed through an offline fixture, with no live invocation.

### AI discoverability and transparency

The compact Decision intelligence heading and both AI actions share a restrained sparkle icon and forest-and-sage treatment. **Explain with AI** remains an explicit action. The existing API reports provider availability when that action is requested. The rule-based baseline therefore makes no claim that a provider is enabled. In-progress requests have a loading status, and completed responses distinguish Bedrock prioritization, offline mock output, disabled AI and deterministic fallback. The Bedrock label identifies the origin of the accepted ordering and makes no freshness claim. The trust disclosure states that AI prioritizes validated findings and that calculations and selection rules are deterministic.

The evidence action uses the same visual treatment and retains its explicit offline mock label and separate manual entry path. Request correlation, cancellation, selection safeguards and human evidence verification keep their existing behavior.

### Affected files

- `apps/web/src/decisions/Intelligence.tsx` and shared icon `apps/web/src/AiSparkle.tsx`
- `apps/web/src/evidence/EvidenceRecord.tsx` and the extraction action in `apps/web/src/evidence/Evidence.tsx`
- `apps/web/src/funding-guard.css`
- `apps/web/test/intelligence.test.ts`, `apps/web/test/evidence-presentation.test.ts`, `apps/web/test/evidence.test.ts` and `apps/web/test/extraction.test.ts`
- This report and `docs/screenshots/m6-5a/`

### Before-and-after screenshots

| View                                             | Before                                                      | After                                                     |
| ------------------------------------------------ | ----------------------------------------------------------- | --------------------------------------------------------- |
| Expanded intelligence, desktop                   | [Before](screenshots/m6-5a/before-intelligence-desktop.png) | [After](screenshots/m6-5a/after-intelligence-desktop.png) |
| Expanded intelligence, mobile                    | [Before](screenshots/m6-5a/before-intelligence-mobile.png)  | [After](screenshots/m6-5a/after-intelligence-mobile.png)  |
| Confirmed evidence provenance, desktop           | [Before](screenshots/m6-5a/before-provenance-desktop.png)   | [After](screenshots/m6-5a/after-provenance-desktop.png)   |
| Confirmed evidence provenance, mobile            | [Before](screenshots/m6-5a/before-provenance-mobile.png)    | [After](screenshots/m6-5a/after-provenance-mobile.png)    |
| Ambiguous evidence with recovered source context | [Before](screenshots/m6-5a/before-recovered-context.png)    | [After](screenshots/m6-5a/after-recovered-context.png)    |

The final set also shows [rule-based analysis](screenshots/m6-5a/after-ai-rule-based.png), [loading](screenshots/m6-5a/after-ai-loading.png), [deterministic fallback](screenshots/m6-5a/after-ai-fallback.png), [disabled AI](screenshots/m6-5a/after-ai-disabled.png), and [offline evidence extraction](screenshots/m6-5a/after-ai-evidence-extraction.png). The expanded intelligence captures identify the offline mock response.

### M6.5a verification

The before and after captures use Firefox, the real local React and API stack, disposable PostgreSQL schemas and offline providers. The after run verified every exact warning and supporting claim in the expanded intelligence disclosure, with one primary financial comparison on the page. The provenance inspector retained the original raw text byte-for-byte as rendered text. Document width matched the viewport at 1440 and 390 px, including at 390 px with the original provider output expanded. The Firefox rehearsal also verified the opt-in transition from rule-based analysis through loading and offline mock output, plus the disabled and deterministic fallback responses. The Bedrock presentation was tested with a synthetic response in the frontend suite. Expanded disclosures require vertical scrolling. These focused browser checks did not repeat the M6.5 cross-engine, assistive-technology or physical-device acceptance work.

| Check                                     | Actual result                                                                      |
| ----------------------------------------- | ---------------------------------------------------------------------------------- |
| `npm test -- apps/web/test`               | 279 tests passed across 12 files.                                                  |
| `npm run check`                           | Passed lint, formatting, type checks, 908 standard tests and the production build. |
| `npm run check:database`                  | Passed all 126 tests on the isolated synthetic PostgreSQL service.                 |
| `npm run smoke:api`                       | Compiled API liveness and graceful shutdown passed.                                |
| `npm audit --audit-level=high`            | Zero vulnerabilities reported.                                                     |
| `npm audit --omit=dev --audit-level=high` | Zero vulnerabilities reported.                                                     |
| `git diff --check`                        | Passed, including separate whitespace checks for new text files.                   |

The complete sequential validation preserved the 1,027-test baseline and added seven standard regressions, for 1,034 total. No live provider requests were made. Read-only inference ledger metadata matched the M6.5 snapshot. The working tree and visual captures remain uncommitted for focused final review.
