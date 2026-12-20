# Project Funding Guard — Product Requirements Document

**Version:** 0.2 — owner-approved scope

**Date:** November 26, 2026

**Status:** Approved MVP direction / proof of concept

**Target:** Relay Open Call and reusable engineering portfolio project

## 1. Product vision

Help project-based small businesses avoid solving one financial problem by unknowingly creating another. Before moving money or committing to spending, an owner should be able to understand which obligations, milestones and future receipts may be affected, and compare permissible alternatives.

## 2. Problem and customer

A small contractor may manage multiple jobs and separate accounts. Bank balances describe cash, but do not necessarily reveal unpaid bills, commitments made outside banking systems, project dependencies, restrictions on customer deposits, or uncertainty in expected receipts. A transfer that is technically possible may therefore create a shortfall elsewhere and delay a milestone-linked customer payment.

**Primary persona:** Owner of a small construction or renovation company managing multiple jobs. Bookkeepers and operations managers are secondary users, not separate roles in this prototype.

**Evidence status:** The underlying problem is plausible based on prior research into project-based banking and cash flow challenges. The specific workflow, willingness to adopt it, and differentiation from all existing products have not been validated directly with customers. This is a product hypothesis, not a claim about Relay's internal systems or roadmap.

## 3. Goals and non-goals

### Goals

- Evaluate a proposed transfer before it occurs.
- Distinguish settled cash, known commitments, expected receipts and unverified information.
- Detect funding shortfalls and trace them to affected milestones and expected receipts.
- Generate and explain permitted funding alternatives, or explicitly report that no feasible plan was found.
- Explain saved funding decisions with grounded financial claims and visible restrictions, competing trade-offs and residual gaps.
- Demonstrate an AI-assisted evidence workflow with human confirmation and deterministic financial calculations.

### Non-goals

- Real money movement, connection to live bank accounts, lending, accounting ledger or bookkeeping replacement.
- Live Gmail, QuickBooks or Xero integrations; use synthetic records and pasted sample emails.
- Predicting actual payment dates or probabilities without reliable data.
- Legal advice, automated determination of contractual restrictions, or autonomous financial authorization.
- Production-grade identity management, multi-tenancy, mobile application or infrastructure at scale.

## 4. Main demo scenario

All amounts are synthetic USD. All balances are settled and all listed obligations fall within the horizon. Fixtures explicitly permit the described transfer pairs; missing permission never implies permission. The initial demo uses a visible fixed as-of date of 2026-11-26 and an inclusive horizon ending 2026-12-25.

| Project      | Current cash | Recorded obligations | Additional information                                                                                              |
| ------------ | -----------: | -------------------: | ------------------------------------------------------------------------------------------------------------------- |
| A — Kitchen  |      $12,000 |               $8,000 | Recent supplier email says the same outstanding bill is now $10,000; completion unlocks a possible $15,000 receipt. |
| B — Bathroom |       $3,000 |               $7,000 | Supplier requires another $4,000.                                                                                   |
| C — Office   |       $8,000 |               $6,000 | Remaining commitments are confirmed.                                                                                |

1. Owner asks whether $4,000 can be transferred from A to B.
2. Under recorded obligations the transfer appears funded. AI extracts the conflicting $10,000 amount from a synthetic email and presents its source for review. It does not replace the $8,000 record automatically.
3. Owner confirms that the updated bill is valid. The new $10,000 amount replaces (does not add to) the $8,000 bill in the financial snapshot.
4. Engine shows that the proposed transfer would leave A with $8,000 against $10,000 of obligations: a $2,000 shortfall. It identifies A's milestone and associated $15,000 expected receipt as at risk, not as a guaranteed loss.
5. Engine recommends transferring $2,000 from A and $2,000 from C to B, subject to restrictions and required reserves. Result: A $10,000, B $7,000, C $6,000; all known obligations funded, but no spare buffer.
6. Owner records the preferred plan. No real transfer occurs. The record includes the snapshot, policy version, assumptions and explanation.

## 5. Functional requirements and acceptance criteria

| ID    | Priority  | Requirement                                | Acceptance criteria                                                                                                                                                                                                                                                                                                            |
| ----- | --------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| FR-01 | P0        | View financial snapshot                    | Show projects, settled balances, dated obligations, expected receipts, restrictions and last-updated timestamps. Separate cash from projected receipts.                                                                                                                                                                        |
| FR-02 | P0        | Simulate a transfer                        | Given valid source, destination and positive integer-cent amount, return before/after balances and funding gaps without mutating account balances. Reject invalid input; report prohibited movement distinctly from a valid diagnostic evaluation that reveals funding risk. Prohibited or unsafe plans are not selectable.    |
| FR-03 | P0        | Evaluate dated obligations and constraints | Identify shortfalls within a defined horizon, enforce transfer permissions and mandatory minimum reserves, and explain which rule failed. An already-existing deficit is reported rather than silently hidden.                                                                                                                 |
| FR-04 | P0        | Trace operational dependencies             | Given a funding gap, report linked milestones and expected receipts that may be delayed. Do not double-count affected receipts reached along multiple paths; reject cyclic dependency data.                                                                                                                                    |
| FR-05 | P0        | Generate alternative plans                 | Use direct permitted donor surplus to cover one destination's baseline funding gap without creating new mandatory funding violations. Rank supported candidates by explicit policy, including reserve preferences; do not claim global optimality unless proved. Return unresolved amount when no feasible full plan is found. |
| FR-06 | P0        | Explain and record a decision              | Display rule violations, affected obligations, assumptions, residual shortfall and proposed transfers. Persist an immutable evaluation snapshot and chosen simulated plan; reject recording approval against a stale snapshot.                                                                                                 |
| FR-07 | P1 (core) | AI-assisted commitment discovery           | Extract amount, currency, due date if known, project reference and supporting evidence from a sample email. Flag conflicting values for review. Never treat an inferred or unconfirmed extraction as a verified record. Confirm or dismiss before updating; preserve original evidence and revision history.                   |
| FR-08 | P2        | Natural-language copilot                   | Convert a question to a validated simulation request, call restricted read-only simulation tools, and communicate the engine's results. Missing or ambiguous required inputs trigger clarification. A form-based workflow works if AI is unavailable.                                                                          |
| FR-09 | P2        | Compare receipt scenarios                  | Compare on-time, delayed and not-received outcomes within the planning horizon. Label future funding gaps as projected, not actual overdrafts. Expected receipts never increase currently transferable settled cash.                                                                                                           |
| FR-10 | P2        | Additional evidence and policy inputs      | Extend sample evidence sources, policy configuration and risk ranking only after core demonstration is stable.                                                                                                                                                                                                                 |

Approved core = all P0 requirements plus FR-07 with a real Amazon Bedrock adapter and mock providers for tests. P0 precedes AI integration. P2 = stretch, including copilot and receipt-scenario UI. A complete evidence-to-decision flow takes priority over deployment polish. The M5d synthetic demonstration connected supplier evidence, explicit confirmation, reassessment, and a grounded explanation. Customer decision-quality improvement remains unmeasured. [Live acceptance](M5D_EVIDENCE_INTELLIGENCE_LIVE_EVALUATION_REPORT.md)

## 6. Domain rules and decision policy

- Use one currency (USD) and integer cents; no floating-point monetary arithmetic or FX.
- Distinguish account balance, committed obligations, transferable surplus, expected receipts and unverified evidence.
- Reserve all recorded open obligations due through the explicit simulation horizon, including overdue items, regardless of the mandatory flag. The initial horizon is 30 days inclusive from a fixed visible as-of date. Obligations outside the horizon are not silently represented as fully covered.
- Enforce account transfer restrictions and mandatory minimum balances as hard constraints. The engine must not recommend circumventing them.
- Treat mandatory payments as policy-defined requirements. If resources cannot cover mandatory obligations, report infeasibility; do not recommend skipping payroll based solely on potential revenue.
- Separate obligation shortfalls from reserve deficiencies; a reserve-only gap does not itself establish an unpaid bill or receipt exposure.
- Soft reserves are additional preferred cash above obligations and hard reserves. No chained transfers or financing outgoing transfers with incoming transfers in the same plan.
- Soft preferences (such as extra reserves for uncertain expenses, exposure to delayed revenue, or fewer transfers) rank otherwise permissible plans. Make preference assumptions visible. If a hard constraint makes the full plan impossible, explain the unresolved amount and distinguish possible external actions from confirmed funding.
- For MVP planning, use settled cash as the conservative funding basis. Future receipt simulation is stretch work under explicitly selected scenarios.
- A milestone-linked receipt is contingent on completion and payment; do not represent exposure as a guaranteed loss or automatic receipt.
- If a material discrepancy or missing input could change feasibility, allow labelled diagnostic simulations but block plan selection until reviewed. A recent email is not inherently authoritative.
- Preserve original evidence, AI output, human corrections, timestamp, confirmation status and version. The same supplier bill must not be counted twice when updated.
- AI cannot authorize transfers, override policy, invent facts or independently modify verified data. Every financially consequential AI tool is read-only; changes require an explicit separate human action.

## 7. User experience

1. Review the financial snapshot and its fixed visible as-of date and 30-day horizon.
2. Submit a transfer through a form; natural-language input is stretch work.
3. Review any evidence conflict; verify or dismiss it and refresh the simulation.
4. See the proposed transfer, funding gaps, affected dependencies and explanations.
5. Compare permissible alternatives, assumptions, target residual and pre-existing portfolio gaps.
6. Record the selected simulated plan (or retain an evaluation showing no feasible plan). Selection neither reserves nor moves funds; saved choices are independent counterfactuals.

Core screens: portfolio overview, evidence review, decision simulator/results, decision history. Favor one polished end-to-end flow over a broad dashboard.

## 8. Quality, security and reliability

- Deterministic engine is independent of the HTTP, persistence and AI layers.
- Same versioned inputs and rules yield the same financial evaluation.
- Internal transfers conserve total settled cash, never create money and never produce negative actual balances.
- Validate inputs, use appropriate integer range checks, and make invalid/cyclic dependencies explicit.
- Protect against duplicate decision-record submissions and stale snapshot approval.
- Treat document/email contents as untrusted data; use allowlisted AI tools and server-side validation.
- Use synthetic data only. Do not log secrets or unnecessary document contents. Provide an AI-disabled fallback.
- Demonstrate reproducible local setup, automated CI checks, and a small cloud deployment if time and budget permit. Detailed architecture belongs in ARCHITECTURE.md, AI design in AI_DESIGN.md.

## 9. Success criteria

The submission is successful as a prototype when:

- The main scenario runs end-to-end and all amounts reconcile exactly.
- Automated tests cover feasible and infeasible transfers, restrictions, missing or conflicting evidence, dependencies, stale inputs and conservation of funds.
- A restricted-funds case reports a residual gap rather than violating policy.
- Real Bedrock extraction requires review, preserves provenance and human corrections, and cannot change verified financial facts. Mock-provider tests and a bounded live AI evaluation have recorded results. Manual review remains usable when AI is unavailable.
- A reviewer can run the application locally from documented instructions and understand a short demonstration without access to real financial accounts.
- The README states limitations and does not claim validated customer impact or production readiness.

No real-world adoption or financial-loss reduction metric has been established. Future validation could measure time to evaluate a transfer and the proportion of seeded risks correctly identified.

## 10. Delivery boundaries and open decisions

- Target effort: 21-hour core, up to 27 focused hours including contingency and conditional deployment. These are timeboxes, not guarantees. See IMPLEMENTATION.md.
- Target cloud/AI spend: CAD $50 planning ceiling, not an enforced AWS hard cap. Deploy briefly, monitor usage and tear down billable resources.
- Planned stack: TypeScript, Node.js, Express, React, PostgreSQL, Prisma, Zod, Vitest/fast-check, Docker, GitHub Actions, Bedrock and Terraform. The modular monolith is approved; deployment remains conditional on core completion and explicit approval.
- Approved financial and concurrency contracts are defined in DOMAIN.md and ARCHITECTURE.md. AI_DESIGN.md defines extraction and verification. Provider/model/region selection and a priced hosting plan remain decisions for their respective milestones.
- Customer discovery remains optional for this application but should be clearly identified as an outstanding validation step.

## 11. Supporting contracts

DOMAIN.md defines financial rules; REQUIREMENTS.md defines acceptance cases; ARCHITECTURE.md defines boundaries and concurrency; AI_DESIGN.md defines extraction; IMPLEMENTATION.md defines delivery gates. Derive APIs and persistence from these rules, not the reverse.
