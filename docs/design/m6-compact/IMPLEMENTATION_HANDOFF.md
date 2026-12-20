# Funding Guard — M6 design handoff

**Design candidate:** Concept 06 — Compact Decision Experience (supersedes Concept 05)\
**Target:** existing React/TypeScript application, not a standalone replacement\
**Accepted application baseline:** merged M5d, main `f35a47f`, 986 remotely verified tests\
**Reference files:** `concept.html` and the accompanying PNGs. Open the HTML locally; all inputs and scenarios are synthetic. The prototype is a visual and interaction reference, not a financial engine, database, live AI client, or production component library.

## 1. Design intent

Know what your money is protecting. Make the financial decision understandable before asking users to read implementation details. The principal visual sequence is: funding objective → assessment and selection status → grounded intelligence → related verified evidence → comparative funding options and recorded dependency impact → simulated selection. Use plain financial language, preserve every authoritative fact and required warning, and distinguish contingent exposure from actual loss.

The visual identity combines a quiet light workspace with a deep forest decision brief, editorial serif for a single main narrative heading, and precise sans-serif financial typography. Design should stay close to the supplied candidate rather than substituting a generic dashboard. Do not add decorative charts or fabricate financial data.

## 2. Visual system

| Token               | Value     | Intended use                               |
| ------------------- | --------- | ------------------------------------------ |
| canvas              | `#f4f6f2` | Application background                     |
| surface             | `#ffffff` | Content panels and controls                |
| ink                 | `#172e24` | Primary text                               |
| muted               | `#52665a` | Secondary text                             |
| line                | `#d9e2d8` | Borders and dividers                       |
| primary             | `#205540` | Primary action, eligible state             |
| forest              | `#15392e` | Signature decision brief                   |
| sage                | `#e7f0e3` | Supporting and eligible states             |
| risk                | `#963e2c` | New shortfall, blocked status              |
| risk surface        | `#f9ebe5` | Risk background                            |
| uncertainty         | `#805518` | Pending evidence, contingent exposure      |
| uncertainty surface | `#fcf1dc` | Caution background                         |
| focus               | `#32734f` | Visible keyboard focus (light backgrounds) |

Use system sans-serif and Georgia/Times serif fallback; no new remote font dependencies. Body 14px, secondary 12–13px, labels 11–12px, page titles 34px desktop/29px narrow, principal narrative 29–39px, key figures 28–34px. Tabular numerals; preserve cents for non-integer values and exact monetary meaning. Use 4/8/12/16/24/32px spacing, 12px panel corners, 8px control corners, 40–44px common action heights. No heavy shadows or gradients for ordinary panels. Status always has explicit text, not color alone. Avoid tiny secondary text where it would impede use.

Reuse the current Untitled UI-derived foundations where practical; the custom prototype is not a new Figma library. Keep existing accessible components and icons when equivalent. Consolidate semantic CSS rather than importing the accumulated prototype CSS wholesale. Use the PNGs for visual comparison and HTML for interaction behavior. The prototype's preview-only controls are not production requirements.

## 3. Shared application shell

- Four existing navigation entries: Portfolio, Funding decisions, Evidence, Decision history. Maintain route semantics and current selection. Keep synthetic workspace notice and no-money-moves boundary.
- Desktop: ~216px sidebar; compact topbar; content with 24–28px horizontal padding; two-column analytical workspace when space permits. Narrow viewports: existing navigation becomes compact; single-column decision, evidence and portfolio sections. Compare panels and map remain usable at 360px.
- Use common buttons, status labels, money display, notices, disclosure sections, page headings, loading/empty/error states, and focus behavior. Preserve keyboard interaction, native form labels, semantic tables, reduced motion and explicit disabled reasons. Move focus appropriately after navigation and evaluation. Aim for WCAG 2.2 AA and test; this document does not claim conformance.
- Never expose snapshot replay, fixed synthetic history, or recorded AI playback as actual customer controls. Use current state and saved history from the APIs. Journey indicators may link to relevant existing pages, but must not assert completion or rewind state without real data.

## Compact interaction requirements (Concept 06, supersedes inline editor/review layouts)

- Default to compact financial overview. On desktop, place comparative funding outcomes and ripple map side by side; on mobile, put the comparison first in document/focus order, then keep the interactive ripple map readily available. The same authoritative warnings, selection prerequisites, financial facts and relevant distinctions remain visible. Do not hide them to meet a height target.
- Proposal editing is a labelled, native or equivalent accessible modal side panel on desktop and full-screen dialog on narrow screens. Opening without edits does not invalidate an assessment. Once an actual draft changes, clear the actionable saved assessment, narrative and selection immediately, including when the panel is dismissed. Preserve edits until explicit reevaluation; an unchanged close restores focus to the opener. Do not offer a stale selection. A successful evaluation closes the panel and focuses the fresh brief. Support existing arbitrary transfer rows and alternatives-only flow; never copy fixture restrictions. An invalid submission stays open, with a clear inline error and no previous actionable result.
- On mobile, provide an accessible persistent contextual action: when material evidence is pending, navigate to Evidence; otherwise navigate/focus the actual comparison or other supported next step. Do not bypass explicit review or selection; remove or adapt the action when there is no fresh assessment. Reserve sufficient bottom space and verify it never obscures focused elements, critical text or controls at narrow widths, zoom or with on-screen keyboards. If that cannot be made reliable, use an in-flow action instead. Do not duplicate inaccessible controls.
- Show projected cash and technical details via labelled progressive disclosure. Preserve material warnings, contingent-exposure caveats, provenance and all unique facts. Avoid repeated amounts if already available in aligned comparisons. Keep disabled reasons explicit; do not suggest a blocked action is available.
- Evidence overview prioritizes reported versus verified facts, original source and required review. Put explicit verification in a labelled task dialog with the original source and verified facts still available in the dialog. Blank independent fields, required reason and explicit acknowledgement remain mandatory; preserve all real server review states and dismiss/preserve workflows. Errors remain inline. Opening/closing the form cannot confirm or mutate records. Successful confirmation requires explicit reassessment and restores appropriate focus.
- Test keyboard order, visible focus, Escape, focus containment/restoration, stale cancellation, error handling, comparison navigation and actual task completion. Check WCAG 2.2 AA using available tools and manual assistive-technology checks; do not claim conformance without an audit.
- Reference viewport targets for the simple flagship scenario: desktop 1440×1000, Funding decisions ~1–1.3 viewports, Evidence ~1, Portfolio/History ~1–1.2. Mobile 390×844, Funding decisions ~2–2.5 viewports, Evidence/Portfolio/History ~1.5–2. The measured prototype decision page is 2.53 mobile viewports, slightly over the target. These are goals, never hard limits for real data. Record actual heights with disclosure closed; expanded graphs, evidence and histories may exceed them. More important: key risk/eligibility facts and a next action should be available immediately, without scrolling on the reference mobile viewport. Test task panels separately, not as page length.
- The supplied first-viewport screenshots show initial visible content. Full-page screenshots with a fixed mobile action may show its captured position midway through the stitched image. Modal screenshots are viewport captures. UX_ACCEPTANCE.md records measured design-level evidence and outstanding real-app validation.

## 4. Funding decisions (M6.2 first)

References: `decision-desktop.png`, `decision-mobile.png`, `editor-desktop.png`, `editor-mobile.png`, `decision-pending.png`, `edited-split.png`, `reassess-desktop.png`.

Use existing `apps/web/src/decisions/Decisions.tsx`, `Intelligence.tsx`, `store.ts`, API clients, shared contracts and existing financial workflows as sources of truth. Inspect current implementation before selecting final component boundaries.

### Component responsibilities

| Component concept        | Required behavior                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Decision brief           | Saved snapshot, actual proposed transfers, authoritative gap/shortfall/exposure, explicit eligibility and movement permission. Primary status comes from server, not a local calculation.                                                                                                                                                                                                                                                                          |
| Proposal editor          | Preserve arbitrary supported account rows, destination selection, add/remove/edit, currency, amount validation and existing evaluate flow. Preserve alternatives-only flow. Editing invalidates previous actionable assessment and intelligence; no simulation on stale data.                                                                                                                                                                                      |
| Integrated intelligence  | Deterministic baseline loads without provider inference; explicit existing Explain request only. Respect actual origin, cache/fallback, loading, cancellation and freshness. Never substitute hardcoded model narrative or replay.                                                                                                                                                                                                                                 |
| Evidence notice          | Pending material evidence and selection restrictions prominent. Show verified change only if existing data supports the specific association; otherwise show truthful current evidence status and navigate to Evidence. No invented before-value or evidence-to-decision link.                                                                                                                                                                                     |
| Ripple map               | Render the actual active dependency graph/paths and relevant monetary facts, not the fixture's three nodes. Edges are recorded prerequisites. Support multiple branches, multiple obligations/receipts, deduplication, cycles rejected by domain, no-path states and text/table fallback. Preserve distinction between newly exposed, still exposed and baseline exposure. Do not invent specific unpaid allocations, milestone delays or guaranteed receipt loss. |
| Funding comparison       | Align equivalent financial measures for proposal and actual stored alternative, including residual destination gap vs portfolio gap, obligation/reserve components, exposure, donor restrictions and selection eligibility. Preserve all ranked options and partial/no-feasible alternatives. Do not assume split, complete funding or global optimality. Avoid duplicate selection controls when canonical plans match.                                           |
| Selection and disclosure | Existing explicit simulated selection flow with version/hash/idempotency safeguards. All mandatory human prerequisites and material warnings remain prominent; technical codes, detailed claims, exact provenance and limitations can use progressive disclosure, without discarding content. Never move money.                                                                                                                                                    |

Design prototype `calculate()`, `option()`, static `states`, snapshot controls, fabricated history rows and AI replay are prohibited in production code. Do not derive financial truth or eligibility from display numbers. Preserve canonical response data and existing validation.

## 5. Evidence (M6.3)

References: `evidence-desktop.png`, `evidence-mobile.png`, `evidence-confirmed.png`.

Use the existing Evidence workflow and endpoints. Retain manual evidence submission, actual AI extraction, all provider states (including unavailable, invalid and NEEDS_RESOLUTION), history/pagination and source entry. Separate original source, model observations, current verified facts, and human corrections. Show exact validated excerpts, offsets and explicit application-attached context attribution; preserve raw output and provider metadata with disclosure. Display reported amount vs verified amount only when meaning, currency and association allow a valid comparison. Do not confuse invoice total, adjustment, payment and outstanding balance. Multiple observations require resolution; never automatically choose or prefill verified correction. Preserve explicit target, amount, date, review reason, acknowledgement, dismiss/preserve source, stale response behavior and new revision confirmation. Reassessment is explicit, not automatic. Do not require new document upload/OCR or integrations.

## 6. Portfolio and history (M6.4)

References: `portfolio-desktop.png`, `history-desktop.png`.

Portfolio: use actual settled cash, recorded obligations, account-level shortfalls, reserve/constraint distinctions, and raw surplus; chart scale derives from real values and is shared across accounts. Expected receipts are not settled cash. Preserve existing policy context, horizon, pending evidence and account details. Do not equate raw surplus with permitted transferable cash. Empty or zero states are meaningful.

History: visually organize real saved decisions and recorded selections; preserve version/snapshot, historical state, actual outcomes and current-versus-historical distinction. No fake chronology, snapshot rewinding or current actions from historical results. If existing read models do not support a narrative grouping, use a straightforward real list rather than adding an API or deriving unsupported connections.

## 7. Implementation sequence

**M6.2a — shared shell/tokens and Funding decisions:** first implementation batch, using the real routes and data. Read `AGENTS.md` and existing UI/contract/test code. Plan a small component decomposition. Preserve all current financial features and test coverage. Implement the core decision workspace, proposal editing, comparison, graph and intelligence presentation. Test with offline providers. Stop for independent review before M6.3.

**M6.3 — Evidence**; **M6.4 — Portfolio and history**; **M6.5 — responsive/accessibility/stabilization**. Subsequent batches require separate approval. M6.5 includes clean-checkout startup, shared contracts build order, reproducible native PostgreSQL/Docker workflow, explicit CI dependency audit gates, and full demo rehearsal. Do not expand scope to infrastructure during M6.2a.

## 8. Acceptance criteria for the first implementation batch

- 986 accepted baseline tests remain semantically covered; do not delete or weaken safeguards to accommodate presentation. Add targeted tests for changed presentation/state and report counts. Test with live providers disabled, mock only when needed.
- Offline real-app rehearsal on isolated disposable PostgreSQL: snapshot 1 original $4k Kitchen → Bathroom eligible; snapshot 2 pending evidence blocks selection, verified $8k unchanged; after explicit confirmation at snapshot 3 verified $10k, original proposal adds $2k obligation shortfall and $15k contingent receipt exposure; stored $2k Kitchen + $2k Office option closes $4k target without either new risk.
- Exercise restriction/partial alternative, no alternative, pending evidence, identical proposal/option, empty draft, arbitrary valid transfers, invalid amounts, stale, loading, errors, disabled and mock intelligence; preserve real server warnings and facts. Test baseline no AI, explicit Explain only, stale response ignored, no wrong-plan relationships. Verify comparison labels do not conflate destination and portfolio gaps.
- Browser screenshots at 1440×1000 desktop and 390×844 narrow; check widths 360, 390, 768, 1024, 1280, 1440. No horizontal viewport overflow; allow contained table scrolling if necessary and accessible. Keyboard navigation, focus visible, modal behavior and forms; check contrast and accessibility with available tools. Document unresolved issues without claiming full compliance.
- Run `npm run check`, isolated `npm run check:database` (actual configured disposable test DB), `npm run smoke:api`, `npm audit --audit-level=high`, `npm audit --omit=dev --audit-level=high`, `git diff --check`. Keep all providers disabled for validation. Report any existing warnings. Never use owner evaluation database for destructive fixture setup.
- Produce `docs/M6_2A_PRODUCT_EXPERIENCE_REPORT.md`: files, component mapping, design deviations, acceptance results, test counts, screenshots, remaining UX/operational issues. Do not fabricate screenshots or measurements.

## 9. Restrictions

No AWS calls, ledger changes, new dependencies unless separately justified/approved, financial engine changes, migrations, provider protocol changes, backend feature expansion, actual transfers, hardcoded fixture business logic, production replay controls, commits or pushes. Work on `feat/product-experience` from merged M5d after confirming clean baseline. If a needed datum is unavailable, preserve the truthful existing behavior and report the design adaptation rather than changing the financial architecture. Stop for review.

## 10. Prototype verification and limitations

Concept 06 uses the same fixed fixture and simplified transfer arithmetic. See UX_ACCEPTANCE.md for the exact checks performed on Concept 06, measured comparison and limitations. These checks are not production tests, accessibility certification, or customer usability testing. No repository changes or AWS requests were made. The design can be adapted if genuine API data requires it; the full existing application behavior takes priority over exact screenshot matching.
