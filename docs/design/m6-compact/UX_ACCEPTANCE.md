# Concept 06 — UX acceptance evidence

## Decision

Approve as the implementation design reference, conditional on real-app UX/accessibility validation. No further standalone redesign is recommended. This is not a claim of customer-validated usability or WCAG conformance.

## Measured page density

Chromium, device scale factor 1. Same Concept 05 and 06 fixture states: snapshot 3 decisions, portfolio and history; snapshot 2 evidence. Closed disclosures, no dialogs. Viewports 1440×1000 desktop and 390×844 mobile. `document.documentElement.scrollHeight`, which is at least the viewport height. Values include prototype navigation and mobile action padding.

| Screen    | Device  | Concept 05 px | Concept 06 px | Reduction | Concept 06 viewports |
| --------- | ------- | ------------: | ------------: | --------: | -------------------: |
| Decision  | Desktop |         1,405 |         1,224 |     12.9% |                 1.22 |
| Evidence  | Desktop |         1,122 |         1,000 |     10.9% |                 1.00 |
| Portfolio | Desktop |         1,000 |         1,000 |      0.0% |                 1.00 |
| History   | Desktop |         1,077 |         1,000 |      7.1% |                 1.00 |
| Decision  | Mobile  |         3,047 |         2,138 |     29.8% |                 2.53 |
| Evidence  | Mobile  |         2,119 |         1,377 |     35.0% |                 1.63 |
| Portfolio | Mobile  |         1,851 |         1,692 |      8.6% |                 2.00 |
| History   | Mobile  |         1,717 |         1,368 |     20.3% |                 1.62 |

## Browser checks performed

- All four screens at widths 360, 390, 768, 1024, 1280, 1440 with no horizontal viewport overflow. Both task dialogs checked for contained overflow at each width.
- Baseline/recorded AI replay, comparison, map plan and node inspection, expandable cash projections, split editing, overspend rejection, dirty draft dismissal and reevaluation, no replay on changed proposal.
- Pending evidence blocks simulated selection; explicit independent fields/reason/acknowledgement required. Incorrect fixture amount rejected inline; verified confirmation invalidates prior assessment. Reassessment gives $2,000 shortfall/$15,000 contingent exposure, alternative eligible. Selection preview only; nothing persisted.
- Native modal state, keyboard tab containment (browser chrome can temporarily take focus), Escape, focus restoration for unchanged editor and review, skip link, contextual comparison action focus, mobile risk metrics above persistent action area at reference width. No JS page errors in final exercised runs.
- Sample token contrast ratios (sRGB WCAG relative luminance formula): ink/canvas 13.29:1; muted/canvas 5.67:1; risk/risk surface 5.97:1; uncertainty/uncertainty surface 5.81:1; primary/sage 7.38:1; white/primary 8.62:1; light headline/forest 11.72:1. These are sampled palette pairs, not a rendered-element or complete contrast audit.

## Known limits and implementation gates

- The mobile decision overview is 2.53 reference viewports, fractionally above 2.5 target. Desktop review action follows the comparison and may require a short scroll; do not sacrifice meaningful comparison data to force one viewport. Complex scenarios will need more space.
- No real participant testing, screen-reader validation, Safari/iOS testing, full keyboard/focus-obstruction audit, full WCAG audit, or production React integration was performed. No measured 10–15 second comprehension result. Validate with actual reviewers using a task-based test before submission.
- Proposed participant tasks: (1) explain why the original $4,000 transfer is blocked, including distinction between contingent receipts and losses; (2) identify both split contributions; (3) find supporting evidence and explain why verification is mandatory; (4) independently verify and explicitly reevaluate; (5) find original source, provenance and history. Record completion, errors, time, and qualitative feedback without coaching; aim for all critical safeguards understood and no incorrect claims. Test actual app on desktop/mobile, not only synthetic concept. Do not fabricate success rates.
- Synthetic calculations, fixed scenarios, replayed AI emphasis and non-persistent selection are illustrative only. No repository change or AWS call made. Existing 986 remotely verified production tests remain the implementation baseline, not rerun here.
