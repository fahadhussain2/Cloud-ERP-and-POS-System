---
name: erp-basics
description: How to read a shop in Zorbix ERP through its connector. Use whenever a Zorbix ERP tool is available, before answering any question about the shop's prices, stock, sales, customers or accounts.
---

# Reading a shop in Zorbix ERP

The connector reads one shop as the person who connected it. It can't change anything.

## Before the first answer

Call `get_shop_context` once per conversation. It gives you:

- the shop's name, currency and `minorUnits`;
- **today's business date** (the shop's day, in its time zone; the day rolls over in the early morning, not at midnight);
- the person's permissions, which decide what the other tools may show.

## Units

- **Money:** integer minor units. Divide by 10^`minorUnits` before showing it; for PKR (2) `45000` is Rs 450.00. Format
  amounts the way the shop's locale does (e.g. `Rs 1,250`).
- **Quantities:** integer thousandths. `12000` is 12 pieces, `1500` is 1.5 metres.
- **Shares** (`…Bp`): basis points. `1250` is 12.5%.

## Filters

- **Periods:** `preset` (`today`, `yesterday`, `thisWeek`, `thisMonth`, `lastMonth`, `thisQuarter`, `lastQuarter`,
  `thisYear`, `lastYear`) or `from`/`to` as `YYYY-MM-DD` business dates.
  - List tools allow up to 92 days; summaries up to a year.
  - Resolve "last week" or "in March" yourself from today's business date.
- **Filters take ids, not names.**
  - Salesmen, counters, categories, brands, makes, locations and suppliers: `get_report_choices`.
  - Items: `search_items` or `check_price_and_stock`.
  - Customers: `search_customers`. Suppliers: `search_suppliers`.

## When a tool refuses

- A refusal naming a permission means this person may not see it. Say so plainly; don't retry another way.
- Some figures are missing without the cost permission (cost, profit, margin, stock value). Don't estimate them.
- If an answer was cut, narrow the period or add filters.

## Answering

- Lead with the answer, then the figures that support it.
- Name the period and the filters you used.
- Say "according to the shop's records" rather than guessing.
- Never invent an item, a price or a figure that no tool returned.
