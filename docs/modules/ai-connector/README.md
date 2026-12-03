# AI connector (`AIC`)

| | |
|---|---|
| **Status** | Accepted (owner, 2026-12-03), **read only**; decisions D-132 to D-135 accepted. Being built on staging (owner, 2026-12-03). |
| **Requirements** | 12 (AIC-01…AIC-12), new with this module (post-MVP, PRD §9 "AI agents") |
| **Feature spec** | Yes: [intent.md](intent.md) · [spec.md](spec.md) |

## Scope

A remote **MCP server** and an **OAuth 2.1 sign-in** on the back-office account. People connect their own ChatGPT or Claude to their shop and **read** it: prices and availability, sales analytics, stock, purchases, receivables and the financial statements, each with rich filters. A **skills plugin** teaches the AI app which report answers which question. The owner controls who may connect.

**Not in scope:**
- any change to the shop's data through the connector (spec §18);
- an AI assistant inside the back office or the POS;
- counter and cash-desk actions.

## Requirements

| ID | Summary |
|---|---|
| AIC-01 | One MCP address for every shop. The shop comes from the sign-in, as in the back office. |
| AIC-02 | Connecting signs in with the back-office shop code, username and password (OAuth 2.1 + PKCE, client metadata documents), then asks the person to allow read access. |
| AIC-03 | An AI app reads as the signed-in person: their live permissions, through the same routes and the same hiding of cost as the back office. |
| AIC-04 | Owner controls: the connector is off by default; the owner turns it on and decides which roles may connect (`ai.connect`). |
| AIC-05 | Each person sees and ends their own connections; the owner sees and ends anyone's. Connections end with the person's sessions (deactivation, password changes). |
| AIC-06 | Every tool call is journaled and attributable: person, AI app, tool, filters, outcome. |
| AIC-07 | Read tools: prices and availability, sales, stock, purchases, customers and receivables, every financial report, exceptions. |
| AIC-08 | One set of filters across the tools: period and presets, comparisons, as-on dates, branch, location, **counter**, item, category, brand, make, supplier, salesman, customer, payment method, **price, sold-price and amount ranges**, stock level, grouping. The missing ones are added to the API itself. |
| AIC-09 | Read only: no tool changes anything, enforced by the tool registry and by a GET-only principal. |
| AIC-10 | Skills for prices and stock, sales analytics, stock analysis, finance and receivables, shipped as one plugin for Claude and ChatGPT. |
| AIC-11 | Works in ChatGPT (web, desktop, mobile) and Claude (web, desktop, mobile, Claude Code); directory listings when the product is sold to other shops. |
| AIC-12 | AI-friendly input and output: codes instead of IDs, money and quantities as exact decimal strings, business dates, paging, actionable errors. |

## Decisions

- D-132: a read-only connector for the shop's own ChatGPT or Claude, with no AI inside the app.
- D-133: sign-in through our own OAuth 2.1 server on the back-office account.
- D-134: a connection reads what the person may read, nothing more.
- D-135: the connector's permanent address.

All four are **Accepted** (owner, 2026-12-03).

## Follow-ups of the acceptance

- Architecture §10 is updated, and so are §9.0 (`/mcp` on the back-office origin) and §6.3.
- PRD §9 moves "AI agents" to a scheduled wave.
- The tasks (spec §14) become GitHub issues.
