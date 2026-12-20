# Project Funding Guard — Financial Domain Model

**Version:** 0.2 — approved financial decisions

**Status:** Implementation contract / proof of concept

**Companion:** PRODUCT.md v0.2

## 1. Domain objective

Evaluate whether a proposed funding decision is permissible, which known commitments it affects, and whether a better permitted alternative exists. The domain engine does not move money, provide legal advice, or guarantee future receipts. It operates on a versioned snapshot of synthetic financial and operational information.

The governing distinction is between a bank's available cash and cash that is safe to reallocate under a stated business policy and planning horizon.

## 2. Domain vocabulary

| Concept           | Meaning                                                                        | Example                                              |
| ----------------- | ------------------------------------------------------------------------------ | ---------------------------------------------------- |
| Business          | Owner of the portfolio and its funding policies                                | ABC Renovations                                      |
| Project           | A job with operational commitments and milestones                              | Kitchen renovation                                   |
| Account           | A cash container with a settled balance and funding restrictions               | Kitchen account: $12,000                             |
| Obligation        | An unpaid outgoing commitment with amount, funding account and due date        | $10,000 materials bill                               |
| Milestone         | A deliverable that may depend on funded obligations or other milestones        | Cabinet installation complete                        |
| Expected receipt  | A possible future inflow, optionally contingent on a milestone                 | $15,000 customer payment                             |
| Dependency        | A directed prerequisite relationship                                           | Materials payment is a prerequisite for installation |
| Funding policy    | Hard constraints and soft preferences supplied by the business                 | Keep tax reserves untouched                          |
| Evidence          | An external observation and its provenance, not automatically a financial fact | Supplier email reporting revised invoice             |
| Snapshot          | Versioned input state and as-of date for a decision                            | Portfolio version 12                                 |
| Transfer proposal | A requested movement between two accounts                                      | A → B: $4,000                                        |
| Funding plan      | A set of proposed internal transfers                                           | A → B: $2,000; C → B: $2,000                         |
| Decision record   | Immutable record of evaluation, assumptions and optional owner selection       | Simulation approved for record only                  |

## 3. Conceptual entities and relationships

```mermaid
erDiagram
    BUSINESS ||--o{ PROJECT : owns
    BUSINESS ||--o{ ACCOUNT : owns
    BUSINESS ||--o{ FUNDING_POLICY : defines
    PROJECT o|--o{ ACCOUNT : allocated_to
    PROJECT ||--o{ OBLIGATION : incurs
    ACCOUNT ||--o{ OBLIGATION : funds
    PROJECT ||--o{ MILESTONE : contains
    PROJECT ||--o{ EXPECTED_RECEIPT : expects
    ACCOUNT ||--o{ EXPECTED_RECEIPT : receives
    OBLIGATION ||--o{ OBLIGATION_REVISION : has
    EVIDENCE o|--o{ OBLIGATION_REVISION : supports
    BUSINESS ||--o{ SNAPSHOT : has
    SNAPSHOT ||--o{ DECISION_RECORD : evaluated_in
    DECISION_RECORD ||--o{ FUNDING_PLAN : considers
```

The canonical dependency representation is typed graph edges connecting obligations to milestones and milestones to later milestones or receipts. They are omitted from the ER diagram to avoid implying untyped relational foreign keys. The diagram is conceptual, not a Prisma schema.

### 3.1 Minimum entity fields

| Entity             | Proposed fields                                                                                                                                                               |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Business           | id, name, currency, snapshotVersion                                                                                                                                           |
| Project            | id, businessId, name, status                                                                                                                                                  |
| Account            | id, businessId, optional projectId, name, settledBalanceCents, currency, asOf, transfer restriction                                                                           |
| Obligation         | id, projectId, fundingAccountId, currentRevisionId, status (OPEN/PAID/CANCELLED)                                                                                              |
| ObligationRevision | id, obligationId, outstandingAmountCents, dueDate, mandatory flag, source reference, recordedAt, version                                                                      |
| Milestone          | id, projectId, name, targetDate, status                                                                                                                                       |
| ExpectedReceipt    | id, projectId, destinationAccountId, amountCents, expectedDate, status (prerequisites derive from Dependency edges)                                                           |
| Dependency         | fromNodeId/type, toNodeId/type, relationship; typed endpoints validated                                                                                                       |
| FundingPolicy      | id, businessId, version, allowed transfer pairs, hard reserve per account, soft reserve target per account                                                                    |
| Evidence           | id, sourceType, sourceReference, original text, excerpt/offsets, observedAt, original AI output, extracted fields, human corrections, status, optional matchedObligationId    |
| Snapshot           | businessId, version, asOf, horizonEnd, immutable input payload, policyVersion                                                                                                 |
| FundingPlan        | proposed transfers, before/after funding position, rule findings, affected dependencies, ranking metrics                                                                      |
| DecisionRecord     | id, snapshot reference, engineVersion, policyVersion, proposal, results, recordedAt (selection is a separate immutable record with plan ID, idempotency key and request hash) |

All financial records must belong to the same business and currency for a decision. Multiple accounts may belong to one project; the demo uses one account per project. An operating account need not belong to a project. No inter-business transfers.

## 4. Money and time semantics

- Use USD only. Represent money in integer cents; validate individual safe integers and checked aggregate arithmetic. Persist cents as PostgreSQL bigint with explicit checked conversion at repository boundaries. Never use floating-point arithmetic for currency.
- Settled balance means usable bank cash before the prototype's own funding constraints; do not add expected receipts. Assume no pending debits or holds in synthetic fixtures; a real integration would need authoritative available-balance and pending-transaction semantics.
- Outstanding obligations are unpaid amounts, not original invoice totals if partially paid. Paid/cancelled obligations do not reserve cash.
- Expected receipts remain projections until reconciled to a new settled balance snapshot. Never count both the actual receipt and its projection.
- Use date-only ISO dates for business due dates and UTC timestamps for audit metadata. Initial demo: fixed visible as-of date 2026-11-26, 30 calendar days inclusive, horizon end 2026-12-25 (start + 29 days). Include overdue open obligations. Pass dates explicitly; do not use the wall clock in the engine. Configurable horizon UI is deferred. Dates outside the horizon are not certified funded.
- Validate calendar dates and nonnegative balances, outstanding amounts and reserves. Parse decimal currency text exactly into cents; reject excess precision. An open obligation with unknown due date blocks selection until resolved rather than disappearing from totals.
- In conservative funding evaluations, do not use expected receipts to increase current transferable cash. Future receipt scenarios are a separate projection, not a source of authorized transfers.

## 5. Financial rules

For an account at the selected horizon:

```
datedCommitted = sum(open outstanding obligations due on or before horizonEnd)
undatedCommitted = sum(open outstanding obligations with unknown due date)
committed = datedCommitted + undatedCommitted
required = committed + hardReserve
obligationShortfall = max(0, committed - settledBalance)
fundingGap = max(0, required - settledBalance)
reserveDeficiency = fundingGap - obligationShortfall
rawSurplus = max(0, settledBalance - required)
preferredCapacity = max(0, rawSurplus - softReserve)
```

All open obligations through the horizon are reserved, regardless of mandatory flag; MVP does not schedule payment deferrals. Undated open obligations are conservatively included and reported separately, and block selection until their dates are resolved. This diagnostic assumption does not certify that the dates are within the horizon. A hard residual reserve is additional to modeled obligations; do not reserve the same amount twice. If a restriction prohibits outgoing transfers, transferable surplus is zero for prohibited destinations regardless of raw surplus. For MVP, restrictions are account-wide or explicit source/destination allowlists, not legal interpretations of individual deposits. If permissions are missing, treat the relevant transfer as unverified and do not recommend it.

Soft reserve is additional preferred cash above both obligations and the hard reserve. Separate obligation shortfalls from reserve deficiencies in outputs; reserve-only deficiency does not establish unpaid-obligation exposure.

### Hard constraints

- Positive integer-cent transfer amount; distinct existing accounts; same business/currency.
- No chained transfers; incoming transfers cannot finance outgoing transfers in the same plan. Validate aggregate outgoing amounts against the original snapshot.
- Aggregate outgoing transfers cannot exceed source settled cash or violate a mandatory reserve or transfer permission. Proposed scenarios may show hypothetical funding gaps, but must not represent prohibited transfers as permissible.
- A recommended plan must not create or worsen a funding gap for any account and must not worsen any existing mandatory-obligation shortfall. If the requested target cannot be fully funded, explicitly identify remaining unmet commitments.
- A portfolio with unresolved mandatory obligations must never be described as fully funded or fully compliant. Policy flags are user-supplied, not a legal compliance determination.
- Material unresolved evidence allows diagnostic evaluations but blocks plan selection until reviewed. Missing material inputs likewise block selection. A plan must be evaluated against the latest confirmed snapshot before an owner selection can be recorded.

### Soft preferences

- Preserve extra reserves for expense uncertainty.
- Prefer avoiding exposure to disruption of milestone-linked receipts.
- Prefer fewer transfers when other policy outcomes are equivalent.

Soft preferences rank otherwise permissible plans. They never override hard constraints. Expected receipt value is exposure, not guaranteed profit or a reason to ignore payroll or other mandatory obligations.

## 6. Proposed evaluation workflow

1. Validate snapshot, graph, account IDs, monetary ranges, policy and proposal.
2. Calculate baseline funding gaps for all accounts in the horizon.
3. Check proposed movement against permissions, settled cash and hard reserves; if structurally possible, compute hypothetical post-transfer balances without mutating the snapshot.
4. Compute post-transfer funding gaps and distinguish pre-existing gaps from new or worsened gaps.
5. For accounts with obligation shortfalls (not reserve-only deficiencies), identify potentially underfunded obligations. Where individual allocation is unknown, conservatively mark relevant obligations as potentially affected rather than claiming which exact bill will fail.
6. Trace affected nodes through the dependency graph; report milestones and contingent receipts at risk, deduplicating by ID.
7. Check unresolved material evidence; surface scenario bounds or require verification.
8. Generate alternatives and explain trade-offs, restrictions, remaining gaps, horizon and assumptions.
9. Return an evaluation with structured reason codes, not a vague AI-generated verdict.

Report movement eligibility, funding findings, evidence status and selection eligibility separately; do not hide multiple findings behind one label. Suggested display outcomes: `PERMISSIBLE`, `CONDITIONAL`, `FUNDING_RISK`, `PROHIBITED`, `INVALID_INPUT`; separately report alternative status `FULL_PLAN`, `PARTIAL_PLAN`, `NO_PLAN_FOUND`, `BLOCKED_BY_EVIDENCE`. A technically executable transfer may still have funding risk. A partial plan is not a complete solution. FULL_PLAN means the target gap is covered, not that the entire portfolio is funded. A hard-safe partial plan may be selected with explicit residual-gap acknowledgement after material evidence is reviewed. Persist a no-plan evaluation without fabricating a selection. Selection never reserves cash or changes balances; separate selections are independent counterfactuals.

## 7. Dependency graph

A directed acyclic graph uses the direction prerequisite → dependent. Supported MVP node types: obligation, milestone, receipt. Example:

```
Materials bill -> Cabinet installation -> Expected $15,000 customer receipt
```

Use DFS or BFS for reachability; detect cycles at input validation and reject malformed graphs. Require explicit known dependencies rather than inferring a financial relationship solely from an amount or date. If several affected obligations reach the same receipt, count its exposure once. Completed milestones stop propagation for completion-prerequisite edges; received/cancelled receipts are excluded. Validate supported endpoint types, same-business membership, unique node IDs and references. Compare baseline versus proposed exposure rather than attributing every pre-existing risk to the proposal. A funding gap means a downstream milestone may be delayed; it does not prove a delay or loss.

### M2a concrete graph and exposure contract

Snapshots require explicit `milestones` and `dependencies` arrays; `[]` means a known empty graph,
while omitted, null or malformed graph fields fail validation. Milestones have globally unique ID,
business ID, project ID, nonblank name of at most 200 characters, nullable validated target date,
and status `PENDING`, `IN_PROGRESS` or `COMPLETED`. No cancelled-milestone semantics are inferred.

Every dependency has a globally unique ID, business ID, typed `fromNodeId`/`toNodeId` endpoints,
and explicit `COMPLETION_PREREQUISITE` relationship. Only `OBLIGATION -> MILESTONE`,
`MILESTONE -> MILESTONE`, and `MILESTONE -> RECEIPT` are accepted. Both endpoint records must
belong to the snapshot business; cross-project dependencies within that business are allowed.
Duplicate endpoint pairs, self-loops and cycles in any component are invalid, including components
with completed milestones. Graph validation never relies on current funding or reachability.

A completion prerequisite means that noncompletion of the source may prevent completion of the
dependent milestone or realization of the dependent receipt. A completed milestone has satisfied
its incoming prerequisites for this analysis: it is not marked affected and traversal stops before
entering it. An independently reachable bypass can still expose a later milestone or receipt.
This does not undo completion or assert that the associated bill was paid.

Only positive outstanding obligations included by the funding evaluator on an account with an
obligation shortfall originate exposure. All such bills are potentially affected because payment
allocation is unknown; this does not assert that each will fail. Undated open obligations remain
conservatively included and block selection. Paid, cancelled, zero-outstanding and outside-horizon
bills do not originate exposure. Reserve deficiencies alone do not establish receipt risk.

The horizon limits originating obligations, not downstream reachability. Milestone target dates
and receipt expected dates (including null, overdue or beyond the horizon) are descriptive, not
proof of completion or a reason to prune an explicit dependency. Only `EXPECTED` receipts count;
received/cancelled receipts and their incoming exposure edges are excluded. Zero-value expected
receipts can be identified but add zero cents. Totals count each receipt once across all paths.

Results retain sorted origin obligation IDs, affected milestone IDs, receipt IDs/checked totals,
and active dependency edges sufficient to reconstruct paths against the normalized snapshot.
Transfer results separately report baseline and post-transfer exposure. Receipt set differences
identify newly exposed, pre-existing remaining, and no-longer-identified exposure. Increased
shortfall severity or a changed originating bill does not make an already exposed receipt new.
Prohibited transfers return baseline diagnostics and null post-transfer exposure/comparisons.
No-longer-identified exposure is not a guarantee of payment. These are contingent risks, not
probabilities, loss estimates, payment schedules or additions to settled cash.

## 8. Alternative funding algorithm (MVP)

Scope: one destination shortfall, a single planning horizon, direct transfers from eligible donor accounts, no chained transfers or projected revenue. This intentionally avoids a general multi-period optimizer.

1. Compute the destination's baseline funding gap before applying the proposed transfer; this is the target even if it differs from the requested amount. Compute eligible donor surplus from the same original snapshot. Exclude restricted or unverified transfer pairs.
2. Calculate preferred capacity = max(0, rawSurplus - additionalSoftReserve).
3. Allocate from preferred capacity first, then from other eligible surplus if the hard constraints permit it. Use ascending account ID in both passes as the initial documented donor ordering. The second pass may consume soft reserves; disclose this trade-off.
4. Merge amounts from the same donor. An optional second candidate may order by descending capacity within each pass, then account ID; deduplicate canonical transfer lists. This is a heuristic for transfer count, not a minimum-count proof.
5. Re-evaluate the complete plan with the same evaluator; reject candidates that violate hard constraints or worsen an unrelated gap.
6. Rank valid candidates by (a) target amount funded, (b) least incremental soft-reserve consumption in cents with equal weights, (c) fewest transfers, (d) lexicographic canonical transfer list (account IDs and integer amounts). Use milestone-linked exposure as an explanation or explicit policy input only when supported by the data; avoid pretending to estimate loss probabilities.
7. Return funded amount, residual shortfall and reasons for excluded accounts. If the donor capacity cannot cover the target, return the maximum permitted partial amount or no plan as appropriate. Do not claim global optimization beyond the supported search.

Under these independent direct-donor capacities, divisible cents and no fees/minimum transfer sizes, maximum funding is min(target gap, sum of eligible capacities). This narrow feasibility result does not prove globally optimal preference ranking. Always report pre-existing and remaining portfolio gaps.

### M2b planner contract

`generateFundingAlternatives(snapshot, { destinationAccountId })` validates unknown inputs and
uses the destination's original baseline funding gap. There is deliberately no requested amount
or post-transfer snapshot parameter. Extra request fields follow existing normalization rules
and do not influence planning. A destination must resolve to an account in the validated snapshot.

The planner produces at most two candidates: ascending account ID in both passes, and descending
available capacity in each pass with account ID ties. Second-pass capacity is remaining raw surplus
after that candidate's first-pass allocation. Identical merged, canonical transfer lists are
removed before evaluator revalidation. Ranking compares funded cents descending, incremental
soft-buffer consumption ascending, transfer count ascending, then canonical transfer tuples
(source ID, destination ID, numeric integer cents) lexicographically. Receipt exposure remains
diagnostic, never a probabilistic ranking score.

Each donor's incremental soft consumption is the reduction in its actually funded buffer:
`min(softReserve, baselineRawSurplus) - min(softReserve, postTransferRawSurplus)`.
This does not count a pre-existing shortfall against the preferred buffer as newly consumed.
Raw and preferred capacities come from the financial evaluator; permission-aware capacities are
specific to this destination. Non-destination accounts report all applicable exclusion reasons:
outgoing restriction, missing permission, denied permission and insufficient surplus.

Results use `FULL_PLAN`, `PARTIAL_PLAN`, `NO_PLAN_FOUND`, and `BLOCKED_BY_EVIDENCE`, plus the
explicit refinement `NO_FUNDING_NEEDED` for a zero baseline target. `coverage` preserves the
funding outcome even when `status` is `BLOCKED_BY_EVIDENCE`. That status covers both pending
material evidence and unknown obligation due dates; typed uncertainty findings distinguish them,
and the existing `evidence` field retains its narrower material-evidence meaning.

No need and zero permitted funding both return no candidates, never empty transfer proposals.
Selection eligibility is `BLOCKED` when no candidate exists because there is nothing to select;
`coverage` explains whether funding was unnecessary or unavailable. Nonempty candidates retain
the evaluator's selection gates, findings, all remaining portfolio funding positions and M2a
exposure comparisons. Partial/residual gaps require acknowledgement; uncertainty blocks selection.
`FULL_PLAN` means the target is covered, not that all portfolio gaps are resolved.

Top-level funded/residual amounts and selection eligibility refer to the first ranked candidate.
`maximumFundableCents` is the model's capacity bound, independently of defensive revalidation.
Candidates failing evaluator validation, allowed movement or non-worsening gap checks are retained
only as rejected diagnostics. Baseline diagnostics remain available even without candidates.
No selection action, persistence or movement is performed.

## 9. Expected receipts and scenarios (stretch)

For a given account, project a cumulative funding position over the horizon using dated obligations and explicitly selected receipt scenarios (on time, delayed by a stated number of days, or not received). Place outflows before uncertain receipts on the same date unless timing is known. Record the earliest projected gap, maximum gap, and affected obligations.

A negative projected position is an unmet funding need, not an actual negative bank balance. The projection assumes scheduled outflows are due even if they cannot be paid. Do not represent an expected receipt contingent on an unmet prerequisite as guaranteed; label it conditional or omit it in the conservative scenario. Do not authorize funding based solely on a positive future projection.

## 10. Evidence and obligation revisions

Evidence is an observation, not a confirmed obligation. Suggested state transitions:

```
PENDING_REVIEW -> CONFIRMED
PENDING_REVIEW -> DISMISSED
```

- AI extracts proposed fields and supporting excerpts from synthetic emails. The application validates schemas and matching identifiers. Ambiguous bill matches require human review.
- A discrepancy compares the extracted outstanding amount with the current verified revision for the same bill. Do not match by amount alone or sum duplicate observations.
- Confirmation is a separate human action; preserve the original source, AI output and corrected human fields, append a new obligation revision and atomically advance snapshot version. Preserve the original record and evidence provenance.
- Dismissal retains the evidence and reason without updating the obligation. Stale confirmations must be rejected or explicitly re-reviewed.
- Inferred recurring costs may be flagged as unverified, but predictive modeling is outside this MVP.
- AI tools for simulation are read-only. The decision engine uses validated inputs and deterministic rules, not model-generated financial totals.

## 11. Worked scenarios and expected outcomes

### A. Main demo: updated supplier obligation

| Account  | Balance | Recorded obligations | Confirmed obligations after review |
| -------- | ------: | -------------------: | ---------------------------------: |
| Kitchen  | $12,000 |               $8,000 |                            $10,000 |
| Bathroom |  $3,000 |               $7,000 |                             $7,000 |
| Office   |  $8,000 |               $6,000 |                             $6,000 |

All commitments are within the horizon; hard and soft reserves are zero for this fixture; transfers allowed. A recent email reports the Kitchen bill increased from $8,000 to $10,000. Pending review, a $4,000 Kitchen-to-Bathroom proposal is conditional. Once confirmed, the proposal creates a $2,000 Kitchen shortfall and places its associated $15,000 receipt at risk. Alternative: $2,000 from Kitchen and $2,000 from Office to Bathroom. All known commitments funded; zero extra buffer. Total cash remains $23,000.

### B. Restricted account

A has $20,000 / $18,000 obligations; B $4,000 / $10,000; C $14,000 / $9,000. C cannot transfer to B. Only $2,000 permitted surplus from A. B's $6,000 shortfall cannot be fully covered: residual $4,000. Do not circumvent C's restriction.

### C. Competing feasible plans

Same balances as B but C transfers allowed. Set A's soft reserve to $1,000 and C's to zero. A $1,000 + C $5,000 meets B's gap and preserves A's preferred buffer. A $2,000 + C $4,000 also meets known obligations but consumes A's buffer. Prefer the former under this explicit policy. Both conserve total cash of $38,000.

### D. Delayed receipt (stretch)

Start $10,000. Monday obligation $6,000; Wednesday expected receipt $15,000; Friday obligation $8,000. On-time scenario ends Friday at $11,000. Receipt delayed to next Monday: Friday projected shortfall $4,000, recovering to $11,000 on Monday if received. Never treat this projected recovery as confirmed current funds.

### E. Infeasible mandatory obligations

$12,000 unrestricted funds; $7,000 mandatory payroll, $5,000 materials, $3,000 equipment rental all due tomorrow. The total gap is $3,000. Report infeasibility of paying everything on time. A possible plan prioritizing payroll and materials requires explicit owner policy and review of equipment obligations; do not infer that the rental can legally be deferred or that a $25,000 future receipt will arrive immediately. Detailed payment deferral scheduling is outside the transfer-only MVP.

## 12. Domain acceptance checks

- Identical snapshot, proposal, policy and engine version produce identical evaluation and ranking (excluding audit timestamps/IDs).
- Every simulated internal transfer conserves cash; no negative actual balance, unauthorized transfer or cross-business operation.
- Each recommended plan respects hard reserves and does not worsen other funding gaps.
- Restricted funds yield an explicit residual shortfall.
- Confirming a revised bill replaces its current amount; the original evidence remains auditable.
- Cyclic or missing graph references fail validation; multiple paths never double-count receipts.
- Unconfirmed material evidence cannot produce an unconditional recommendation.
- Expected receipt scenarios do not change current settled cash.
- Duplicate decision-record requests are idempotent; approval against stale snapshot is rejected. No real money moves.

## 13. Approved boundaries

Approved defaults (not customer-validated): USD, 30-day horizon, account-level restrictions, explicit soft reserves, deterministic donor ordering, single destination per alternative search, synthetic evidence and balances. Business owners must confirm transfer rights, obligations and policy assumptions. The prototype cannot prove that all obligations are known or determine legal compliance.

REQUIREMENTS.md specifies API/use-case acceptance criteria; ARCHITECTURE.md specifies persistence, concurrency and conditional deployment. IMPLEMENTATION.md gates delivery; AI_DESIGN.md covers extraction. Keep the domain engine independent of Express, Prisma and Bedrock.
