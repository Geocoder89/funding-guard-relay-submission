# Funding Guard — Engineering Case Study

**Samuel Omoarukhe | Relay Open Call: Builders and Problem Solvers | December 2026**

> Independent synthetic prototype. Source and local validation complete on December 19, 2026; a fresh container rebuild remains outstanding.

## Financial decisions need context, not just balances.

Funding Guard is a working, independently developed decision-support prototype for project-based small businesses. It makes the consequences of a proposed reallocation visible before a simulated decision is recorded.

| Assessment                      | Original single-donor proposal | Same proposal after verification | Split alternative after verification |
| ------------------------------- | -----------------------------: | -------------------------------: | -----------------------------------: |
| Bathroom gap covered            |                         $4,000 |                           $4,000 |                               $4,000 |
| Additional obligation shortfall |                             $0 |                           $2,000 |                                   $0 |
| Newly exposed expected receipts |                             $0 |                          $15,000 |                                   $0 |
| Simulated selection             |                       Eligible |                          Blocked |                             Eligible |

Starting settled cash: $23,000. Obligations increase from $21,000 to $23,000. The updated Kitchen obligation rises from $8,000 to $10,000. The alternative transfers $2,000 each from Kitchen and Office.

### Why this problem matters

**The product question.** Relay’s project-based banking guidance emphasizes organizing funds by job. Funding Guard explores the complementary decision problem: after the business has separated its accounts, how can an owner compare reallocations without losing sight of commitments and downstream receipts?

**The engineering decision.** Separate authoritative financial computation from uncertain information and optional model assistance. The system evaluates one recorded snapshot at a time; financial rules determine the consequences and eligibility, while human review controls changes to verified facts.

**A deliberate scope boundary.** This is a synthetic USD prototype, not a bank integration, payment execution system, cash forecast or globally optimal funding solver. It records simulated selections; no money is moved or reserved.

The central result: the same $4,000 proposal changes from eligible to blocked after new evidence is verified. A different funding split achieves the original objective without the newly identified shortfall or receipt exposure.

_Evidence and implementation pointers:_ Research: Relay, Project-based business banking: organize by job (https://relayfi.com/blog/project-based-business-banking/). Scenario: Funding Guard recorded walkthrough and rehearsal evidence.

## Separate the product, control plane and model boundary.

A TypeScript monorepo keeps the financial domain and API contracts separate from React presentation, persistence, hosted access and the inference implementation.

```mermaid
flowchart LR
  U[Browser / React] -->|HTTPS| N[Nginx]
  N -->|Private ingress| A[Node / TypeScript API]
  A --> W[(Workspace databases / distinct logins)]
  A --> C[(Control database)]
  A -->|Unix socket| B[Governed host broker]
  B --> C
  B --> I[(Independent witness)]
  B -->|Scoped temporary credentials| M[Amazon Bedrock]
```

One PostgreSQL cluster, logically isolated workspace and control databases. Nginx serves the static frontend and proxies API traffic.

### Boundaries that matter

**Workspace isolation.** The hosted registry requires distinct database names and runtime logins within a PostgreSQL cluster. Each database has an independently verified workspace identity and generation. Startup rejects a swapped or mismatched database, instead of trusting its configured name.

**Session authorization.** Single-use invitations and sessions use random tokens with digest-only storage. Secure, HttpOnly, SameSite=Strict cookies, canonical origin checks, workspace context and CSRF proof protect requests. Grant/workspace generation and absolute expiry invalidate stale access.

**Private inference route.** The API forwards admitted requests through a Unix socket. A separate broker owns model credentials, policy and dispatch accounting. The production API has no need for direct AWS model credentials.

_Evidence and implementation pointers:_ Implementation: apps/api/src/access/{control,http,registry}.ts; apps/api/src/server.ts; apps/api/src/inference/{broker,providers}.ts; deploy/production/compose*.yaml.

## Use AI to interpret and explain, not to decide.

The model is helpful when the owner receives unstructured supplier information or needs an understandable explanation, but it is not an authority over financial balances, eligibility or approvals.

```mermaid
flowchart LR
  E[Supplier evidence] --> X[Optional AI extraction]
  X --> H[Human verifies candidate]
  E --> H
  H --> S[New verified snapshot]
  S --> D[Deterministic assessment]
  D --> A[Optional grounded explanation]
  D --> R[Simulated selection / saved history]
```

### Failure should preserve financial truth

**Evidence gates.** A supplier message is retained as source evidence. Extraction suggests candidates and ambiguities. Independently verified amount, due date and obligation binding are confirmed before the authoritative financial state changes. Unresolved material evidence prevents simulated selection.

**Deterministic assessment.** The engine compares the proposal and ranked funding options using recorded amounts, transfer permissions, reserves and dependency links. Expected receipts remain distinct from cash. Receipt exposure describes a contingent dependency impact, not a prediction of loss or delay.

**Recoverable explanation.** AI can prioritize or explain validated findings. Rule-based analysis remains available. The browser recovery path uses scoped terminal receipts and refuses mismatched context; it does not promote an unverified extraction to financial truth.

Why it matters: the original proposal still transfers $4,000 to Bathroom, but the revised Kitchen obligation makes that proposal introduce a $2,000 shortfall and $15,000 of newly exposed expected receipts. The model does not determine those numbers.

_Evidence and implementation pointers:_ Implementation: apps/api/src/application/{decisions,evidence,extraction,narrative-runtime}.ts; apps/web/src/evidence/terminal-recovery.ts; packages/contracts/src/index.ts. Financial outcomes: synthetic walkthrough.

## Treat inference as a bounded, auditable operation.

Live inference is explicitly authorized. A credentialed provider is not, on its own, sufficient authority to perform a billable request.

```mermaid
flowchart LR
  A[Named grant + window] --> R[Reserve]
  R --> C[Claim + durable witness]
  C --> P[One model dispatch]
  P --> S[Accounted]
  P --> U[Uncertain / containment]
```

### Three design responses to uncertainty

**Admit before dispatch.** The broker checks the exact approved model/profile, time window, grant generation, request scope, reservation and remaining named allocation. Database transactions and lineage locking serialize admission; one approved request does not imply indefinite access.

**Preserve debit history.** The ledger records reservation, claim and settlement. An independent durable filesystem witness is kept separate from the control database. If a provider response is lost, an attempt may remain uncertain rather than be silently retried or credited. A mismatched or restored ledger/witness can fence further dispatch.

**Contain and continue safely.** The operating windows are explicit and limited. Earlier debits survive successor windows; a revoked grant is excluded. Temporary broker credentials are scoped and refreshed while authorized. Model access can be suspended without stopping deterministic financial evaluation.

Observed external pilot configuration: 18 additional named reservations at US$0.24 each (US$4.32 nominal). This is an estimated reservation envelope, not a guaranteed AWS billing cap. Historical accounted and uncertain attempts were preserved.

_Evidence and implementation pointers:_ Implementation: apps/api/src/inference/{risk,ledger,broker,witness,live}.ts; control migrations 202612160004–202612180007; apps/api/test/live-governance.database.test.ts. External-window activation/status evidence.

## Ship a controlled prototype, and be honest about its boundaries.

The deployment is deliberately small and time-bounded: a single ARM64 EC2 host, encrypted database storage, private ECR images, Nginx TLS termination and a PostgreSQL cluster. Terraform and host scripts encode admission, resource and lifecycle controls.

### Verification evidence

**Exact-image acceptance.** Rehearsal logs show trusted HTTPS, a 308 HTTP redirect, successful authenticated portfolio and deterministic decision evaluation, manual evidence acceptance, single-use invitation redemption, and session expiry checks. The inference-disabled exact-image rehearsal recorded zero new inference attempts; a separate offline mock rehearsal exercised extraction and explanation.

**Limited production activation.** Post-activation evidence showed the root route returning 200, anonymous portfolio access returning 401, API/proxy identities matching the staged candidates, and the original database retained. A later external inference window was explicitly approved; credential rotation and independent witness checks were observed.

**Container and supply-chain controls.** Runtime Compose specifies non-root identities, dropped capabilities, no-new-privileges, private database networking, read-only API/proxy roots and CPU/memory limits. The pinned Chainguard base passed Cosign verification before the proxy build. The deployed minimal proxy was scanned with 28 Wolfi packages and no reported high/critical Trivy findings; independent ECR scan reported no findings for that proxy digest. This does not establish that the whole system is vulnerability-free.

**Current source-review boundary (original private source).** On December 19, the reconciled source passed 960 standard tests in 43 files and 175 PostgreSQL tests in 10 files (1,135 total). Lint, prospective formatting, type checking, build, compiled API smoke and deployment static checks passed. The API has documented inherited scan findings; verifying a base signature is not signing the final images.

The reviewer source snapshot omits historical captures and the privileged release workflow and substitutes non-production infrastructure identifiers. The original validation counts do not establish a fresh pass of that derivative snapshot.

The proxy recipe and its immutable minimal-base pin have been reconciled in source. A fresh container build and exact-image runtime acceptance remain open for this revised recipe. Source also contains later governance revisions; byte-for-byte reproduction of the deployed images is not claimed. Improve date entry, test with real operators and evaluate multi-host resilience before broader adoption.

_Evidence and implementation pointers:_ Implementation: deploy/production/bin, compose.yaml; infra/funding-guard/{main,iam,variables}.tf; CI workflows. Evidence: supplied M7.5f base-signature verification, publication, exact-image rehearsal, activation and external-window logs; December 19 local quality and disposable PostgreSQL validation logs.
