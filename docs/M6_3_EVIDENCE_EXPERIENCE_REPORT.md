# M6.3 Evidence Intelligence Product Experience

## Implementation

Concept 06 guided the forest comparison panel, the side-by-side source and verification cards, and the desktop side panel that becomes full-screen at mobile widths. The real workspace also needs history, page controls, varying source lengths and the existing uncertainty notice. The overview uses the source reference as the record title. It keeps original communication and current verified facts visible, with candidate spans, provider metadata and exact review identifiers available in disclosures. When an extraction needs resolution, the candidate list starts expanded.

| File                                          | M6.3 change                                                                                                                       |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `apps/web/src/evidence/Evidence.tsx`          | Evidence navigation, source and review flows, disabled reasons, recovery integration and confirmed-state action.                  |
| `apps/web/src/evidence/EvidenceRecord.tsx`    | Reported and verified amounts, like-for-like comparison, original source, candidates, extraction provenance and human correction. |
| `apps/web/src/evidence/EvidenceDialog.tsx`    | Native modal lifecycle, accessible name, initial focus, Escape and opener focus.                                                  |
| `apps/web/src/App.tsx`                        | Evidence action returns to Funding decisions and focuses the main workspace. Shared mutation notices stay available.              |
| `apps/web/src/funding-guard.css`              | Compact Evidence overview, comparison and responsive task panel styles.                                                           |
| `apps/web/test/evidence-presentation.test.ts` | Focused comparison and verification rendering regressions.                                                                        |
| This report and `docs/screenshots/m6-3/`      | Validation results and real application captures.                                                                                 |

## Financial and verification safeguards

The difference is the reported integer-cent outstanding amount minus the current verified outstanding amount for the same matched obligation and currency. A current portfolio record is required. An unresolved or rejected extraction, unmatched obligation, invoice total, payment, or change does not qualify. The current amount is labelled with its snapshot context. The API supplies the current balance and the preserved correction, so the UI avoids reconstructing prior verified balances.

Each review opens with a blank target, amount, date and reason and no acknowledgement. The target list retains the existing open-obligation and matched-obligation constraints. Changes to review values reset acknowledgement. Confirmation carries the captured snapshot and revision. A changed snapshot requires reopening review. The existing server guard still rejects stale expected versions and stale compared revisions. Dismissal preserves the source and provider original. Recoverable source submission failures retain the draft. Uncertain mutations keep their existing journal and read-only reconciliation controls, including explicit adoption where required. The confirmed action opens Funding decisions for explicit reevaluation.

The provider outcome is rendered from stored metadata. A rejected result does not show an accepted extraction. A recovered span is labelled as application-attached context. Original provider excerpts, exact offsets and raw response can be inspected independently. Source communication is displayed as text.

## Browser scenarios

The real React application used Vite, Express and separate disposable PostgreSQL schemas on loopback. Clear extraction used the existing mock provider. The competing candidate case replayed the captured synthetic excerpts through an injected offline transport with Bedrock provenance. The invalid-output case used the same transport with an invalid response. The browser intercepted an isolated failed submission response for the uncertainty check. AWS and the inference ledgers were outside the rehearsal.

| Scenario                                               | Actual application screenshot                                                                   |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| Empty Evidence workspace                               | [Before submission](screenshots/m6-3/01-before-submission.png)                                  |
| Submit a supplier communication                        | [Source submission](screenshots/m6-3/02-source-submission.png)                                  |
| Accepted, unverified $10,000 observation               | [Clear extraction](screenshots/m6-3/03-clear-extraction.png)                                    |
| Two reported observations, including recovered context | [Candidate review](screenshots/m6-3/04-shared-context-candidates.png)                           |
| Rejected provider output retained for review           | [Invalid extraction](screenshots/m6-3/05-invalid-extraction.png)                                |
| Pending evidence blocks selection                      | [Decision while evidence is pending](screenshots/m6-3/06-pending-material-blocks-selection.png) |
| Independent correction fields                          | [Desktop verification](screenshots/m6-3/07-desktop-verification.png)                            |
| Mobile overview                                        | [390 px overview](screenshots/m6-3/08-mobile-evidence-overview.png)                             |
| Mobile human review                                    | [390 px verification](screenshots/m6-3/09-mobile-verification.png)                              |
| Verified revision after confirmation                   | [Confirmed evidence](screenshots/m6-3/10-confirmed-evidence.png)                                |
| Dismissal preserves source                             | [Dismissed evidence](screenshots/m6-3/11-dismissed-evidence.png)                                |
| Explicitly reevaluated Kitchen transfer                | [Funding reassessment](screenshots/m6-3/12-funding-reassessment.png)                            |

The initial Kitchen balance was $8,000. Extraction added pending evidence at snapshot 2 without changing the obligation or its revision. The browser verified blocked simulated selection before correction and rejection of an old selection request after correction. Explicit human review advanced the financial snapshot to 3, updated Kitchen to $10,000 and retained the source and extraction provenance. Reassessment of the $4,000 proposal preserved $2,000 in additional obligation shortfall and $15,000 in newly exposed contingent receipts. The stored split transferred $2,000 each from Kitchen and Office, closed Bathroom's $4,000 target gap and added neither shortfall nor receipt exposure.

## Responsive layout and accessibility

Firefox measured the clear pending record with its technical details collapsed. Document height includes workspace navigation, the mutation notice, evidence history and the footer. The verification panel filled the width at 320 and 390 px and used a 560 px side panel at the other widths.

| Viewport    | Document height | Viewports | Evidence overview height |
| ----------- | --------------: | --------: | -----------------------: |
| 320 × 720   |        1,645 px |      2.28 |                   998 px |
| 390 × 844   |        1,572 px |      1.86 |                   959 px |
| 768 × 900   |        1,296 px |      1.44 |                   761 px |
| 1024 × 900  |        1,073 px |      1.19 |                   603 px |
| 1440 × 1000 |        1,056 px |      1.06 |                   566 px |

The page and review panel showed no horizontal overflow at the five widths. The expanded two-candidate record measured 2,211 px high at 390 px and also showed no horizontal overflow. The narrowest viewport needs more than two screens for the full page. The original source, materiality warning, review action and accessible history controls remain available in normal scroll order.

The browser exercised Tab containment and Escape with focus restoration, blank review fields, acknowledgement reset on edit, a visible validation error with the source draft preserved, confirmation and dismissal, and focus when returning to Funding decisions. A second synthetic submission advanced the snapshot during an open review. The stale review received `STALE_SNAPSHOT` and left the newer snapshot and verified balance intact. The disabled provider left manual submission available. An injected HTTP 500 preserved the original submission journal and allowed read-only reconciliation without a retry. The complete browser scenario passed. It used three offline extraction calls and zero narrative-provider calls. Read-only ledger metadata matched the accepted M6.2b snapshot.

Browser verification covered Firefox at desktop and emulated mobile sizes. Screen readers, Safari/iOS, physical touch and on-screen keyboards, and participant comprehension remain untested. Longer communications and multiple observations can exceed the default viewport budget. Current financial facts cannot serve as a historical balance view.

## Validation

Live providers were disabled for the project checks. No backend, financial engine, API contract, dependency, lockfile or schema changes were made.

| Command                                   | Actual result                                                                                                               |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `npm test -- apps/web/test`               | 263 frontend tests passed across 11 files.                                                                                  |
| `npm run check`                           | Passed lint, formatting, type checking, 892 standard tests across 36 files and the production build.                        |
| `npm run check:database`                  | Passed Prisma validation and 126 PostgreSQL tests across four suites using the established isolated synthetic database URL. |
| `npm run smoke:api`                       | Passed compiled backend liveness and graceful shutdown.                                                                     |
| `npm audit --audit-level=high`            | Zero vulnerabilities reported.                                                                                              |
| `npm audit --omit=dev --audit-level=high` | Zero vulnerabilities reported.                                                                                              |
| `git diff --check`                        | Passed. New text files also checked explicitly.                                                                             |

The combined total is 1,018 tests, preserving the 1,007-test baseline and adding 11 standard regressions. These cover like-for-like comparison and unsupported comparisons, missing current facts, confirmed review display, and independent entry for matched manual evidence. Existing tests continue to cover stale comparison, context attribution, mutation recovery, evidence preservation and selection safeguards.
