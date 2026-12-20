# Funding Guard

**See the consequences of moving money before making the decision.**

Product brief | Relay Open Call: Builders and Problem Solvers | Samuel Omoarukhe | December 2026

## The problem

A renovation business can have enough cash overall yet still be unable to meet the commitments of an individual project. Deposits, supplier invoices and milestone-based customer payments follow different schedules. Moving money to close one project’s funding gap can introduce a shortfall on another and put future receipts at risk.

Relay’s guidance on project-based banking describes the importance of organizing funds by job and protecting committed project budgets. Funding Guard explores a complementary question: once money is organized into separate accounts, what should an owner know before reallocating it?

## The product

Funding Guard is an independent, working financial decision-support prototype for owners and operators of project-based small businesses. It enables them to:

- See settled cash, verified obligations, shortages and reserves across project accounts without treating expected receipts as cash already received.
- Simulate proposed transfers and compare them with eligible alternative funding plans.
- Trace recorded dependencies from obligations through milestones to expected receipts.
- Review new supplier evidence, independently verify changes, and reassess a previously evaluated decision.
- Request an AI-assisted explanation of validated findings and retain historical assessments and simulated selections.

The goal is to help the owner understand what a funding choice solves, what it may put at risk, and whether a better alternative exists.

## A representative decision

The synthetic renovation portfolio starts with $23,000 in settled cash and $21,000 in verified obligations. Bathroom renovation has a $4,000 funding gap. Kitchen has $4,000 of raw surplus and Office has $2,000.

Initially, a $4,000 Kitchen-to-Bathroom proposal closes the gap without creating a new shortfall. A supplier update then increases Kitchen’s verified obligation from $8,000 to $10,000. After human confirmation, the exact same proposal produces a different result.

| Outcome on the updated snapshot | Original proposal | Alternative funding option |
| ------------------------------- | ----------------: | -------------------------: |
| Kitchen contribution            |            $4,000 |                     $2,000 |
| Office contribution             |                $0 |                     $2,000 |
| Bathroom gap remaining          |                $0 |                         $0 |
| New obligation shortfall        |            $2,000 |                         $0 |
| Newly exposed expected receipts |           $15,000 |                         $0 |
| Simulated selection             |           Blocked |                   Eligible |

The original proposal could affect a Kitchen obligation that supports a cabinet installation milestone and a linked $15,000 expected receipt. The exposure is contingent, not a predicted or realized loss. The alternative covers the same destination gap without introducing the recorded shortfall or new exposure.

## Trust is part of the product

- **Deterministic financial rules:** Financial calculations, comparisons and selection eligibility are not delegated to a language model.
- **Human verification:** AI extraction can suggest information from unstructured evidence; it cannot independently change verified obligations.
- **Transparent AI:** Amazon Bedrock is integrated for evidence extraction and grounded explanations; rule-based decision support remains available when AI is unavailable.
- **Accountability:** Saved assessments retain their original snapshot. Material unresolved evidence can block simulated selection; a new evaluation is required to reassess changed information.

## Scope and next steps

The prototype is deployed for invited evaluation and uses synthetic USD data. It is not connected to Relay or other real bank accounts, does not initiate or reserve payments, and does not promise that modeled receipts will arrive. It is not an exhaustive global funding optimizer.

The next product steps would be to test comprehension with real operators, improve evidence-entry usability, and explore permissioned accounting and banking integrations with appropriate consent and financial-data safeguards. Success measures would include correct identification of funding risks, time to compare alternatives, and the rate of correctly verified evidence; these are proposed measures, not measured results.

**Research basis:** Relay, [Project-based business banking: organize by job](https://relayfi.com/blog/project-based-business-banking/); [Open Call: Builders and Problem Solvers](https://jobs.ashbyhq.com/relayfi/45b98aa5-476e-4380-b2c9-ae89b3184079). The scenario results are from Funding Guard's synthetic demonstration, not Relay customer data.
