---
name: erp-sales-analytics
description: Analyse a Zorbix ERP shop's sales — totals, trends, best and worst sellers, salesmen, counters, customers, discounts and profit — for any period and filter. Use with the Zorbix ERP connector.
---

# Sales analytics

| Question | Tool |
|---|---|
| How much did we sell (and earn) in a period, by category / item / brand / make / salesman / customer / day / month? | `get_sales_summary` (`group`) |
| How are sales trending; busiest hours and weekdays; top and bottom items? | `get_sales_over_time` (`by`: sales, profit or qty) |
| Which bills, how paid, over or under an amount? | `list_sales_bills` (`method`, `amountMin`, `amountMax`) |
| One bill in full | `get_sales_bill` (its printed number) |
| Returns, voids, below-list sales | `list_sales_returns`, `get_voids_and_returns`, `get_overrides_and_discounts` |

## Filters

- Every sales tool takes:
  - a period;
  - the ids of a category, brand, make, item, location, salesman, customer (or `walk-in`) and **counter** (`counterId`,
    from `get_report_choices` → `sales.counters`);
  - words (`q`).
- `compare`: `previous` (the period before, the default), `last-year`, or `none`. Report the change as an amount and a
  percent.

## Figures

- Sales are what customers paid, after line and bill discounts; returns count against the period they happen in.
- Cost, profit and margin need the cost permission. Without it they are null: say that rather than estimating.
- A summary row's `bills` counts bills, and a return counts as a bill too.

## Good habits

- For "this month so far" against last month, use `compare: previous`. The tool compares like with like.
- Rank by profit only when it is shown. Otherwise rank by sales and say so.
- Keep tables short: the top 10, with "and N more", unless more are asked for.
