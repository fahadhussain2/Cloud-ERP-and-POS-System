---
name: erp-finance-and-receivables
description: Read a Zorbix ERP shop's financial statements, cash and bank, expenses, and what customers owe — profit and loss, balance sheet, trial balance, cash book, day book, cash flow, ageing, overdue and over-limit customers, collections and ledgers. Use with the Zorbix ERP connector.
---

# Finance and receivables

## The financial reports

These need the financial reports permission.

| Question | Tool |
|---|---|
| Did we make money? | `get_profit_and_loss` (period, `compare`) |
| What do we own and owe? | `get_balance_sheet` (`at`, `compareAt`) |
| Do the books balance; per-account totals | `get_trial_balance` (`level: groups` for a summary) |
| Cash and bank in and out | `get_cash_book` (`accountId` for one bank), `get_cash_flow` |
| Every posted document | `get_day_book` |
| Expenses by category | `get_expenses` |
| Today and this month at a glance | `get_dashboard` (owner only) |

## Receivables and payables

| Question | Tool |
|---|---|
| Who owes us, and how old is it? | `get_ageing` (`side: customers`; `suppliers` for what we owe) |
| Who is past their credit days? | `get_overdue_customers` (`days` to set a minimum) |
| Who is over their credit limit? | `get_over_limit_customers` |
| One customer's or supplier's account | `search_customers` / `search_suppliers` → `get_partner_ledger` (`role`) |
| Money collected | `get_collections` |

## Notes

- **Signs:** a customer's positive balance is what they owe the shop; a supplier's is what the shop owes them.
- **Control:** `get_exceptions` lists what the system flagged for review, such as sales below the floor price, cash
  mismatches and negative stock.
- Figures come from the posted books. Recent counter sales may still be syncing; mention it if today's numbers look
  low.
