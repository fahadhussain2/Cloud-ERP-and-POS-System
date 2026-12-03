# Intent: an AI connector for the shop's own ChatGPT or Claude

| | |
|---|---|
| **Status** | Accepted (owner, 2026-12-03). Read only (owner, 2026-12-02). |
| **Asked by** | Owner, 2026-12-02 |
| **Spec and plan** | [spec.md](spec.md) · decisions D-132 to D-135 (accepted) |

## The problem

Owners, managers and accountants already use ChatGPT or Claude every day. Today those apps can't see the shop's prices, stock or figures, so people open several reports and copy numbers by hand. Nobody can just ask "is DNS-123 in stock and what's the Mechanic price?" or "what did counter C03 sell last week, by category?".

PRD §9 puts "AI agents" in a later phase, and architecture §10 planned agents inside the product. The owner wants something else: **no AI inside the app**. Each person brings their own AI app, and the ERP provides a **connector** that the app signs in to.

## Who it is for

- **Owner:** sales and profit analysis, prices, the financial statements.
- **Manager / purchaser:** availability, stock health, reorder, dead stock, purchases.
- **Accountant:** ledgers, receivables, cash and bank books, month-end checks.
- **Any shop on the platform:** one connector for every tenant ("multi vendor"). The shop is chosen when the person signs in, as in the back office.

## The outcome we want

1. A person adds one address to ChatGPT or Claude, signs in with their **back-office shop code, username and password**, allows read access, and is connected.
2. The AI app can answer **price, availability, sales, stock, purchase, receivable and finance** questions from every report the person may read. It can narrow them by date range, counter, item, category, brand, supplier, salesman, customer, payment method, and price or amount range.
3. Skills teach the AI app which report answers which question, so it uses the tools well without the person explaining the ERP.
4. The owner stays in control: the connector is off until they turn it on, they decide which roles may connect, and they can end any connection at once.

## Not part of this

- **Changing anything through the connector.** Prices, stock, documents and master data are all out of scope (spec §18 keeps the door open).
- An assistant or chat window inside the back office or the POS.
- Anything at the counter or the cash desk.

## How we'll know it works

- The owner connects ChatGPT and Claude to Delux on staging and production without help.
- The question set in [spec.md §13](spec.md#13-tests-and-the-question-set) gets answers that match the reports' own figures.
- Every call can be traced to the person, the AI app and the tool.
- No cross-shop read is possible (RLS tests), and no tool can reach a route that changes data.
