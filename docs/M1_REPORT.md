# M1 — pure financial evaluator handoff

Status: M1 passed independent review; PR #2 is merged into main (owner-confirmed).
This report preserves the historical M1 contract and validation record. Current authorization is
M3a persistence foundation on `feat/persistence-api`; see [M3a handoff](M3A_REPORT.md). M3b remains unauthorized.
Scope: R01–R03, synthetic fixtures and focused tests. No application integration, persistence,
alternative generation, graph traversal, AI or infrastructure was added.

## Public domain contract

Import from `@funding-guard/domain` (TypeScript source exports under the existing workspace setup).

| Export                                                                        | Contract                                                                                                                                                                                                       |
| ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `evaluateSnapshot(input: unknown): SnapshotEvaluation`                        | Validate, copy and canonicalize a snapshot; return baseline funding and uncertainty findings, or structured invalid input.                                                                                     |
| `evaluateTransfers(snapshot: unknown, proposal: unknown): TransferEvaluation` | Validate both inputs and evaluate the complete supplied transfer plan against original balances. Return baseline and hypothetical post-transfer funding separately.                                            |
| `assertCents(value: unknown)`                                                 | Assert a nonnegative safe integer, rejecting negative zero; throw `MoneyError` otherwise.                                                                                                                      |
| `parseUsdCents(text: string): Cents`                                          | Parse canonical unsigned decimal USD text exactly. Accept zero, whole dollars and one/two decimal places; reject whitespace, signs, grouping, leading zeros, exponent notation, excess precision and overflow. |
| `checkedAdd`, `checkedSubtract`, `checkedSum`                                 | Validate operands and prevent overflow/negative results. Empty sum is zero; missing entries in sparse arrays are invalid.                                                                                      |
| `isCalendarDate(value: unknown): value is string`                             | Check an exact ISO Gregorian calendar date, years 0001–9999, without the clock or timezone conversion.                                                                                                         |
| `MoneyError`, `ENGINE_VERSION`                                                | Stable money error code and evaluator version (`m1.0`).                                                                                                                                                        |

Public readonly types in `types.ts`: `Cents`, `IsoDate`, `Currency`, `Project`, `Account`,
`Obligation`, `ExpectedReceipt`, `EvidenceRisk`, `AccountReserve`, `TransferPermission`,
`FundingPolicy`, `FinancialSnapshot`, `Transfer`, `TransferProposal`, `ReasonCode`,
`InputIssue`, `Finding`, `AccountFundingPosition`, `PortfolioFunding`, `InvalidInput`,
`SnapshotEvaluation`, `FundingGapChange` and `TransferEvaluation`.

`Cents` is a number alias, not a runtime guarantee. The public evaluator accepts unknown data
and validates before calculating. This avoids assuming TypeScript types make external input safe.
The implementation uses small local validators rather than adding a schema dependency to the
domain. A future transport schema can reuse the public types while domain validation remains authoritative.

Inputs are plain JSON-like records. Identifiers use 1–64 ASCII letters/digits/underscores/hyphens,
starting with a letter or digit. Entity IDs are unique across the snapshot, including the business
identifier. References must resolve within the business; all financial currencies must be USD.
Versions are positive safe integers. Every account must have the same explicit as-of date and
exactly one explicit reserve policy, including zero reserves. Permissions are directional;
missing pairs deny movement, duplicate pairs and self-pairs are invalid.

Unknown due dates use explicit null. Missing required fields, malformed dates, invalid statuses,
duplicate IDs, unsafe scalar amounts and unsafe calculated aggregates fail closed. Validation
reports the first input issue with a code/path; it does not collect every malformed field.
Unknown extra object properties are omitted from the normalized copy. Order independence applies
to valid financial results; the first error path for invalid arrays can depend on input ordering.

## Financial formulas and assumptions

For each account, with settled balance B, hard reserve H and additional soft reserve S:

```text
D = sum of OPEN outstanding obligations dated on/before horizonEnd (including overdue)
U = sum of OPEN outstanding obligations with unknown due date
C = D + U
required = C + H
obligationShortfall = max(0, C - B)
fundingGap = max(0, required - B)
reserveDeficiency = fundingGap - obligationShortfall
rawSurplus = max(0, B - required)
preferredCapacity = max(0, rawSurplus - S)
```

All additions and monetary subtractions use checked arithmetic. The decimal parser constructs
integer cents using digit strings and BigInt, then range-checks before conversion to number;
it never multiplies a floating-point dollar amount by 100. BigInt is not exposed in results.

Open obligations are reserved regardless of the mandatory flag; paid/cancelled records are
excluded. Undated obligations are included conservatively, itemized separately and always block
selection until resolved, even when their recorded amount is zero. This is a diagnostic assumption,
not a claim that an unknown date lies within the horizon. Outside-horizon open obligation IDs
remain visible and are not certified funded. This interpretation is also recorded in DOMAIN.md.

Portfolio gaps are sums of account gaps: spare cash in A never conceals a deficit in B.
Expected receipts are validated but never added to settled cash, even if their status is RECEIVED;
reconciliation must supply an updated settled-balance snapshot instead. No receipt exposure is
calculated in M1 because the dependency graph belongs to M2.

The fixed demonstration is 2026-11-26 through 2026-12-25 inclusive. The engine accepts other
explicit valid date pairs exactly 29 days apart; it never consults the wall clock or assumes a
particular month. There is no configurable-date UI.

Funding-only capacities are distinct from permission-aware capacities. Transferable surplus and
preferred transferable capacity are zero when there is no eligible destination, and otherwise
apply only to the returned eligible destination IDs. Capacities remain diagnostic when material
uncertainty exists; they do not override the selection gate.

## Transfer evaluation and selection gates

1. Normalize copied inputs into deterministic ID/pair order and calculate the baseline.
2. Accumulate incoming and outgoing amounts per account with checked arithmetic. Also check the
   total plan amount. Repeated pair entries are accumulated, never overwritten or silently dropped.
3. Check each permission, account-wide restriction, combined outgoing amount and original balance.
   Any account appearing as both a source and destination is a prohibited chain, even if it has
   enough cash. Round trips cannot bypass rules by netting to zero.
4. A debit exceeding original cash or leaving the source below its absolute hard-reserve balance
   floor is prohibited. Return baseline/findings and null post-transfer results; never manufacture
   a negative balance. A malformed proposal is invalid input rather than a financial diagnostic.
5. For permitted movement, apply aggregate debits/credits to copies of original balances, recompute
   funding and assert total cash conservation. Compare each account's gap to its baseline and
   retain baseline and residual findings.
6. Block selection for any new/worsened funding gap, unknown open obligation date or pending
   material evidence. Existing or improved residual gaps require explicit acknowledgement in a
   later selection workflow. A gap-free, evidence-clear diagnostic is eligible on these inputs.

| Result dimension       | Values and meaning                                                                                                                                                   |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `valid`                | False means invalid input with structured `issues` and blocked eligibility. It does not mean a well-formed risky scenario is invalid.                                |
| `movement`             | ALLOWED or PROHIBITED describes transfer mechanics and the absolute reserve floor, not financial safety or approval.                                                 |
| `funding`              | NO_GAPS, EXISTING_GAPS, NEW_OR_WORSENED_GAPS, or NOT_EVALUATED when movement is prohibited.                                                                          |
| `evidence`             | CLEAR or UNRESOLVED_MATERIAL_EVIDENCE describes pending material evidence records. Unknown obligation dates appear separately in findings and still block selection. |
| `selectionEligibility` | ELIGIBLE, REQUIRES_GAP_ACKNOWLEDGEMENT, or BLOCKED. None performs selection or authorizes actual movement.                                                           |

For example, cash may remain above H after a transfer but be below C + H. That is a valid
diagnostic with a residual reserve deficiency and a blocked selection when newly created/worsened.
This distinguishes an executable hypothetical debit from a financially safe recommendation.
An unchanged pre-existing gap remains visible; acknowledgement is a later workflow requirement,
not an implemented bypass for new violations or uncertainty.

The engine returns snapshot, policy and engine versions for traceability. It cannot establish
freshness, lock rows or validate a real actor's permissions. M3 must re-evaluate stored plans against
coherent fresh data and implement the approved transaction/idempotency protocol. Callers must
inspect selection eligibility rather than treating `valid: true` or `movement: ALLOWED` as approval.

The algorithm uses direct scans and maps, with canonical sorting. Funding calculation is roughly
O(A × (O + P + A)) plus sorting, where A is accounts, O obligations and P permission pairs;
proposal checks add O(T × P), where T is transfers. This is intentionally simple for tiny synthetic
portfolios. Indexing can reduce repeated scans later if measured performance justifies it.

## Worked examples (USD)

The shared fixture has A $12,000, B $3,000 and C $8,000: total settled cash $23,000.

| Scenario                                        | Supplied transfer plan  | Post-transfer A / B / C | Result                                                                          |
| ----------------------------------------------- | ----------------------- | ----------------------- | ------------------------------------------------------------------------------- |
| Recorded bills A $8k, B $7k, C $6k              | A → B $4k               | $8k / $7k / $8k         | All known obligations funded; eligible without unresolved evidence.             |
| Same bills, material supplier evidence pending  | A → B $4k               | $8k / $7k / $8k         | Same diagnostic money results; selection blocked pending review.                |
| A bill replaced with $10k in snapshot version 2 | A → B $4k               | $8k / $7k / $8k         | A has $2k obligation shortfall, zero reserve deficiency; selection blocked.     |
| Revised A bill                                  | A → B $2k and C → B $2k | $10k / $7k / $6k        | No gaps, no spare buffer; eligible. Plan is supplied explicitly, not generated. |
| Unrelated C bill is $9k; A bill remains $8k     | A → B $4k               | $8k / $7k / $8k         | B is funded; C's pre-existing $1k gap remains and requires acknowledgement.     |

Reserve-only example: B = $10,000, C = $8,000, H = $3,000. Required funding is $11,000,
obligation shortfall is $0 and reserve deficiency is $1,000. This does not prove an unpaid bill.

Additional preference example: B = $12,000, C = $8,000, H = $1,000, S = $1,000.
Required = $9,000; raw surplus = $3,000; preferred capacity = $2,000. A $3,000 donation
uses the soft preference but preserves obligations and the hard reserve. B's remaining $1,000
gap in the main fixture is still explicitly reported.

## Changed files

| File                                      | Responsibility                                                                                      |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `AGENTS.md`                               | M1 authorization and reviewed-main/feature-branch workflow; review and validation gates.            |
| `README.md`                               | Current milestone and link to this handoff.                                                         |
| `docs/DOMAIN.md`                          | Explicit conservative treatment of unknown obligation dates in the formulas.                        |
| `docs/REQUIREMENTS.md`                    | Current R01–R03 authorization and exclusions.                                                       |
| `docs/IMPLEMENTATION.md`                  | M0 owner-confirmed completion, M1 authorization and required checks.                                |
| `docs/M1_REPORT.md`                       | This contract, reasoning, examples, validation and review handoff.                                  |
| `fixtures/README.md`                      | Fixture contents and limits.                                                                        |
| `fixtures/portfolios/main.json`           | Synthetic fixed-date three-project baseline.                                                        |
| `packages/domain/package.json`            | Include domain tests in strict type-checking. No dependency changes.                                |
| `packages/domain/src/index.ts`            | Public domain exports.                                                                              |
| `packages/domain/src/types.ts`            | Readonly serializable domain contracts, result unions and stable reason codes.                      |
| `packages/domain/src/money.ts`            | Exact parsing, runtime cents validation and checked arithmetic.                                     |
| `packages/domain/src/dates.ts`            | Calendar validation and explicit-date horizon arithmetic.                                           |
| `packages/domain/src/validation.ts`       | Runtime snapshot/proposal parsing, references, policies and canonical copies.                       |
| `packages/domain/src/funding.ts`          | Funding positions, uncertainty findings and stable ordering.                                        |
| `packages/domain/src/evaluator.ts`        | Complete-plan transfer diagnostics, conservation and selection gates.                               |
| `packages/domain/test/helpers.ts`         | Isolated fixture copies, valid-result helpers and input freezing.                                   |
| `packages/domain/test/money.test.ts`      | Exact parsing/arithmetic examples and full safe-range BigInt oracle properties.                     |
| `packages/domain/test/snapshot.test.ts`   | Scope, dates, identity, reference, policy, range and aggregate validation.                          |
| `packages/domain/test/evaluator.test.ts`  | Worked scenarios, permissions, reserves, chains, uncertainty and purity.                            |
| `packages/domain/test/properties.test.ts` | Financial formula oracle, conservation, capacity, determinism/order and receipt independence.       |
| `packages/domain/test/tsconfig.json`      | Strict test checking and JSON fixture import; Node/DOM test types remain outside production config. |

## Validation and command record

No dependencies were added or installed; the lockfile is unchanged. Domain production code has
no runtime package imports. Tests use the existing Vitest and fast-check dependencies.

Final local command results are recorded below. Read-only inspection used `pwd`,
`git branch --show-current`, `git status --short`, `git diff`, `rg`, `cat` and `sed`.
Edits used workspace patches and local text replacements; targeted formatting used the existing local Prettier binary.
No install, Docker, Git write, remote CI, network or AWS command was run for M1.

| Required command       | Result                                                    |
| ---------------------- | --------------------------------------------------------- |
| `npm run lint`         | PASS, exit 0; zero ESLint warnings.                       |
| `npm run format:check` | PASS, exit 0; all matched files formatted.                |
| `npm run typecheck`    | PASS, exit 0; root, all four workspaces and domain tests. |
| `npm test`             | PASS, exit 0; 162 tests in five files.                    |
| `npm run build`        | PASS, exit 0; existing Vite web entry.                    |
| `git diff --check`     | PASS, exit 0; no whitespace errors in tracked changes.    |

The existing npm user configuration emits an unrelated unknown `python` setting warning.
No user configuration outside this workspace was changed. `git diff --exit-code -- package-lock.json`
also passed, confirming no tracked lockfile changes. New files are covered by formatting, lint,
type-checking and tests; `git diff --check` itself does not inspect untracked files.

The suite has 162 tests across five files: 161 domain tests plus the existing foundation smoke
test. Seven property tests perform 4,500 generated cases with fixed reproducible seeds. Money
properties use 1,000 runs each; five portfolio properties use 500 runs each. Properties supplement
worked examples; they do not establish correctness for every possible input.

Regression cases include sparse monetary/entity arrays and trailing line terminators in amounts,
dates and IDs, found during self-review. Other boundaries include unsafe aggregates, combined
debits across destinations, hard-reserve floors, maximum safe total cash, missing/restricted pairs,
chains and round trips, undated bills, unrelated gaps, reordered evidence, frozen inputs and exact
replacement-bill totals. No tests or validation rules were weakened.

## Remaining limitations and review points

- M1 has no approval action. Eligibility is conditional on the supplied facts; freshness,
  authorization, provenance storage and verification transitions require M3 and later work.
- Evidence metadata is supplied by the caller. A CONFIRMED status does not itself change an
  obligation; the snapshot must contain the current verified revision. M1 cannot prove that all
  obligations were provided or detect two different IDs describing the same real-world bill.
- Review conservative unknown-date treatment, the absolute-floor versus residual-reserve
  distinction, and conditional acknowledgement of existing gaps before building consumers.
- This is a horizon funding evaluator, not a scheduled-payment ledger or cashflow forecast.
  No payment prioritization or deferral is inferred from the mandatory flag.
- No plan generator or receipt-risk traversal exists. The split-plan test validates a supplied
  plan; it does not fulfill M2. Persistence, API/UI, Bedrock and deployment remain excluded.
- Existing `npm run build` compiles the blank Vite web entry only. Domain source and tests are
  strictly type-checked and exercised by Vitest; packaged backend compilation remains later work.
- Boundary validation assumes ordinary JSON-like data, not hostile JavaScript objects with
  executable getters/proxies. HTTP size limits and authentication belong to later adapters.
- Local validation is not remote M1 CI or independent review. No commit, push or merge was made.

Stop here for independent review. Subsequent milestones require explicit approval.
