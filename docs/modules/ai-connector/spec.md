# AI connector (MCP): spec and plan

| | |
|---|---|
| **Status** | **Accepted** (owner, 2026-12-03, §15 as recommended, except: the address is `/mcp` on the back-office origin, not a subdomain, and the work starts now on staging). **Read only** (owner, 2026-12-02): nothing the connector does changes the shop's data. Decisions D-132 to D-135 are Accepted. |
| **Intent** | [intent.md](intent.md) |
| **Requirements** | AIC-01 to AIC-12 ([README](README.md)) |
| **Related** | [Architecture §6.3 and §10](../../02-ARCHITECTURE.md) · D-065 (addresses) · D-079 (money) · D-081 (back-office sign-in) · D-110 and D-116 (reports) |

---

## 1. In one paragraph

The API gains a **remote MCP server** at `https://app.zorbixtechnologies.com/mcp` and a small **OAuth 2.1 authorization server** on the back-office origin. A person adds that one address to ChatGPT or Claude and signs in with their **back-office shop code, username and password**. The shop comes from the shop code, as in the back office, so one address serves every tenant. The AI app can then **read** what the person may read in the back office:
- prices and availability;
- sales, purchases and stock analysis;
- receivables;
- the financial statements.

Every tool takes rich **filters**: date ranges and presets, branch, location, counter, item, category, brand, supplier, salesman, customer, payment method, and price and amount ranges. Each tool runs the **same API routes the back office uses**, in-process, as that person, so the permissions and the hiding of cost are identical. **No tool changes anything.** A **plugin with skills** teaches the AI app which report answers which question. The same plugin serves Claude and ChatGPT.

## 2. When, and what it costs

- **Now:** the pilot is running, go/no-go is on 18 Dec and go-live on 1 Jan 2027. This feature is post-MVP (PRD §9).
- **Recommendation:** build nothing before go-live. Start with the T1 spike once go-live has settled (target mid-January 2027). The T1 spike (about 1 day, staging only) could run before 18 Dec if there is slack.
- **Why it's safe:** read only, so it can't touch the counter, sync, posting or the books. It adds routes, a few tables, one screen and some report filters.

| Phase | Tasks | Ships | Size |
|---|---|---|---|
| 1. Sign-in | T1–T6 | Connect page, tokens, MCP endpoint, the connections screen | ≈ 8 days |
| 2. Reading | T7–T10 | The missing filters, then every read tool | ≈ 7 days |
| 3. Skills | T11 (+ T12 optional) | Skills plugin and the question set; directory listings when selling to other shops | ≈ 1½ days (+ 1–2) |

**Total ≈ 16½ days**, down from about 23 for the version with changes.

## 3. What people see

**Owner, once:** Settings → **AI connections** → turn on. The owner also chooses which roles may connect (the `ai.connect` permission).

**Each person:**

| Where | Steps |
|---|---|
| **ChatGPT** | Plugins → *Add custom MCP server* → URL `https://app.zorbixtechnologies.com/mcp`, OAuth. ChatGPT opens our connect page. |
| **Claude** (web, desktop, mobile) | Settings → Connectors → *Add custom connector* → the same URL. On Team or Enterprise the owner adds it once for the organization, and each member signs in with their own account. |
| **Claude Code** | Add the URL as a remote HTTP MCP server, e.g. `claude mcp add --transport http zorbix https://app.zorbixtechnologies.com/mcp` (the exact command is checked in T1). |
| **Connect page** (`app.zorbixtechnologies.com/connect`) | Shop code, username, password → "**ChatGPT** (chatgpt.com) wants to **read Delux Autos** as **Muhammad**. It sees what you see in the back office. It can't change anything." → **Allow**. |
| **Then** | Install the skills plugin (optional, recommended). Settings → AI connections lists *my connections* (AI app, connected on, last used, **Disconnect**). The owner also sees *everyone's*. |

## 4. Shape

```mermaid
flowchart LR
  subgraph Clients["The person's own AI app"]
    GPT["ChatGPT<br/>(web, desktop, mobile)"]
    CL["Claude<br/>(web, desktop, mobile, Claude Code)"]
  end
  subgraph Server["Hetzner CX33 - same api container"]
    CADDY["Caddy"]
    MCP["/mcp<br/>MCP adapter: tools → GET route calls"]
    AS["/oauth/*<br/>authorization server"]
    API["/api/* routes<br/>(the back office's own)"]
    PG[("PostgreSQL<br/>RLS per shop")]
  end
  BROWSER["Browser: connect page<br/>app.zorbixtechnologies.com/connect"]
  GPT -->|"HTTPS + Bearer"| CADDY
  CL -->|"HTTPS + Bearer"| CADDY
  BROWSER --> CADDY
  CADDY -->|"app.zorbixtechnologies.com/mcp"| MCP
  CADDY -->|"app.zorbixtechnologies.com/oauth"| AS
  MCP -->|"in-process, as the person, GET only"| API
  API --> PG
  AS --> PG
```

## 5. Sign-in: our own OAuth 2.1 server on the back-office account (D-133)

The MCP spec (revision 2026-07-28) makes the MCP server an OAuth **resource server**. It must publish protected resource metadata (RFC 9728) and accept only tokens issued for itself (RFC 8707). ChatGPT and Claude both discover the authorization server from that metadata and run the authorization-code flow with PKCE S256. "Same auth" therefore means our API also becomes the **authorization server**, and its sign-in step is the back-office login. This part can't be made smaller by going read-only: it is what both platforms require for a signed-in connector.

### 5.1 Addresses and endpoints

| Address | What |
|---|---|
| `https://app.zorbixtechnologies.com/mcp` | **The MCP endpoint and the OAuth resource.** POST only (GET and DELETE answer 405). Tokens are issued for exactly this URL. Permanent (D-135). |
| `https://app.zorbixtechnologies.com/.well-known/oauth-protected-resource/mcp` (and the root form) | Protected resource metadata: `resource`, `authorization_servers: ["https://app.zorbixtechnologies.com"]`, `scopes_supported: ["erp.read"]`, `bearer_methods_supported: ["header"]`. The 401 challenge carries `scope="erp.read"`. |
| `https://app.zorbixtechnologies.com/.well-known/oauth-authorization-server` | Authorization server metadata (RFC 8414), §5.6 |
| `…/oauth/authorize` | Checks the client, redirect, PKCE, `resource` and scope, stores a pending request, and sends the browser to the connect page |
| `…/oauth/token` | Code → tokens, and refresh (`application/x-www-form-urlencoded`) |
| `…/oauth/revoke` | Token revocation (RFC 7009) |
| `…/connect` | The connect page (a back-office SPA route) |

Staging uses `staging-app.`. Caddy sends `/mcp`, `/oauth/*` and `/.well-known/oauth-*` on the back-office origin to the `api` container (D-135). The resource and the issuer share one origin; the back-office cookie (path `/api`, `SameSite=Strict`) is never sent to `/mcp`, and `/mcp` reads no cookies.

**Why the issuer and the sign-in page sit on the back-office origin:** people only ever type their password at the address they already know, which helps against phishing. The page also reuses the back office's components and i18n.

**Why the resource gets its own origin:**
- it is permanent;
- it is never the POS origin (D-065);
- it reads no cookies;
- its Origin rule differs from `/api`'s.

The `/oauth/*` and `/mcp` routes live in their own Fastify scopes, outside the `/api` scope with its cookie and origin hooks.

### 5.2 Which AI apps may connect

- **Client ID Metadata Documents (CIMD)**, the method that the MCP spec, OpenAI and Anthropic now prefer. The AI app's `client_id` is an HTTPS URL. We fetch that document, check that its `client_id` equals the URL, and match the request's `redirect_uri` exactly against its `redirect_uris`.
- **Allow-listed client hosts only:** `chatgpt.com`, `claude.ai`, and the Claude Code document host that T1 finds. Any other client gets a clear page: "This AI app isn't supported yet". This keeps fetching to a few known hosts instead of arbitrary URLs (SSRF).
- **Fetch rules:**
  - HTTPS only, with no redirects followed;
  - private, loopback and link-local addresses refused after DNS resolution;
  - 5 s timeout and a 32 KB cap;
  - cached per `Cache-Control`, at most 24 h.
- **No Dynamic Client Registration.** It is deprecated in 2026-07-28, and it would leave an open registration endpoint on the internet. If T1 finds a target client that needs it, D-133 is revisited.
- **Redirects we expect** (taken from the clients' documents, never hard-coded):
  - ChatGPT: `https://chatgpt.com/connector_platform_oauth_redirect`, because we return `iss`;
  - Claude: `https://claude.ai/api/mcp/auth_callback`;
  - Claude Code: a loopback `http://localhost:<any port>/callback` or `127.0.0.1`, with the port ignored as RFC 8252 says.
- The connect page shows the AI app's name and the **redirect host**, as the spec requires.

### 5.3 The connect page

- **Always a fresh sign-in, never the back-office session.**
  - The `erp_session` cookie is `SameSite=Strict` on `/api`, so it isn't sent when ChatGPT or Claude brings the browser here.
  - Standing access from an outside app deserves a password anyway.
  - The page creates no back-office session.
- **The same rules as the back-office login (D-081):**
  - shop code, username and password, checked with Argon2id;
  - the same 5-tries lock counter and the per-IP rate limit;
  - unknown users take as long as wrong passwords;
  - audited as `login.success` / `login.failed` with `channel: oauth`;
  - **a PIN never signs in**;
  - a deactivated person is refused;
  - `must_change_password` → "Change your password in the back office first".
- **Then two checks:**
  - the shop has the connector on, else "Your shop hasn't turned on AI connections. Ask the owner";
  - the person holds `ai.connect`.
- **Consent:** one sentence (§3) and **Allow** / **Cancel**. Cancel returns `access_denied`. There are no levels or areas to choose, because a connection only reads.
- **How *Allow* is tied to the sign-in just done** (no session is created):
  1. A good password answers with a **consent ticket**: random, single-use, 5 minutes. Only its hash is stored, on the pending request, with the shop and the person's IDs.
  2. *Allow* must carry that ticket and the pending request's ID. The server takes the shop, the person and the client from its own records, never from the browser.
- **The `/oauth` scope's own hooks:** both POSTs are JSON from the connect page. The scope refuses a state-changing request whose `Origin` isn't the back-office origin, as the `/api` scope does for its own. `/oauth/token` and `/oauth/revoke` are called server-to-server by the AI app, without an `Origin`, and are form-encoded.
- **Hardening:**
  - `Content-Security-Policy` with `frame-ancestors 'none'`;
  - no third-party scripts;
  - the pending request is single-use and lasts 5 minutes.

### 5.4 Tokens

- **Opaque, like back-office sessions (D-081):** `<tenant id>.<32 random bytes, base64url>`. Only the SHA-256 is stored, looked up under RLS. Codes have the same shape, last 2 minutes and are single-use. A second use of a code ends the connection.
- **Bound to:** the connection (grant) → AI app, shop, person. The audience is the MCP URL: `resource` is required on authorize and token and must equal it exactly.
- **Access token: 1 hour** (proposal, question 3). It is checked against its connection on every call, so ending a connection takes effect at once.
- **Refresh token:** rotated on every use. **Reusing a spent refresh token ends the whole connection** (theft detection, required for public clients). Refresh tokens are issued without `offline_access` (T1 checks that both clients refresh that way).
- **A connection ends** after 30 days unused or 90 days in all, and the person reconnects (proposal, question 3).
- **Never logged:** tokens, codes and verifiers join the logger's redaction list, with its CI test (architecture §11.7).

### 5.5 What ends a connection

- The person disconnects it in the back office, or the AI app revokes it (`/oauth/revoke`).
- The owner ends anyone's connection, or all of them, in Settings → AI connections.
- **The same moments that end back-office sessions:**
  - the person is deactivated;
  - their password is changed by themselves (question 4), set or removed by an admin;
  - they lose `ai.connect`.
- A spent refresh token is reused, or the connection expires.
- **The shop turns the connector off:** every call is refused at once (403, with a clear message), and connections resume if it is turned on again.
- **Role changes apply on the next call**, because the person's roles are loaded live per call, as `requireSession` does today.

### 5.6 What the authorization server advertises

`issuer`, `authorization_endpoint`, `token_endpoint`, `revocation_endpoint`, `response_types_supported: ["code"]`, `grant_types_supported: ["authorization_code", "refresh_token"]`, `code_challenge_methods_supported: ["S256"]`, `token_endpoint_auth_methods_supported: ["none"]`, `client_id_metadata_document_supported: true`, `authorization_response_iss_parameter_supported: true` (RFC 9207: `iss` on every authorization response, errors included), `scopes_supported: ["erp.read"]`. No `registration_endpoint`.

## 6. Access: read what you may read, nothing more (D-134)

**A connection reads** what the shop allows (connector on) ∩ `ai.connect` ∩ the person's live role permissions ∩ every route's own checks.

| Layer | Set by | Example |
|---|---|---|
| **Shop switch** | Owner (`admin.settings`) | Off by default |
| **`ai.connect`** (new permission) | Roles | Owner (`*`). Templates: Manager, Accountant, Purchaser (question 2). |
| **Role permissions** | Roles | Someone without `reports.financial` gets no trial balance through an AI app either |
| **Route checks** | The existing API | Cost, value and profit left out without `cost.view` (D-116); the date caps |

**Enforced twice, so a slip can't write:**
1. Every tool is registered as read-only, and the tool registry refuses a tool that isn't.
2. The in-process principal (§7.3) allows **GET routes only**, so even a wrong tool definition can't reach a write route.

There are no write tools at all in this version. §18 says what a later "changes" version would add and why this design keeps that door open.

## 7. The MCP server

### 7.1 Where it runs

In `apps/api`, the same container and pool, in a new folder `apps/api/src/mcp/`:
- the transport;
- the tool registry;
- one file per area;
- the shared filter parsing;
- error mapping;
- the journal.

The authorization server goes in `apps/api/src/oauth/`. No new app is needed. Nothing is kept in memory between calls, so both scale with the API.

### 7.2 Transport

- **Streamable HTTP**, one endpoint, **stateless**: no MCP session is kept on the server.
- **The official TypeScript SDK** (`@modelcontextprotocol/sdk`).
  - We support the newest revision (2026-07-28: stateless, `server/discover`, `MCP-Protocol-Version` and `Mcp-Method` headers, `ttlMs` and `cacheScope` on list results).
  - We also support the older revision(s) ChatGPT and Claude still send, if they do. T1 records which.
- **Origin:** a request with an `Origin` header is refused (403) unless allow-listed.
- **Server `instructions`:** the essentials in the first 512 characters (§10).
- **Not used:** resources, subscriptions, sampling and the tasks extension. Every tool should answer in well under 30 s; Claude's limit is 240 s.

### 7.3 Tools run the back office's own routes

- **Each tool** is an input schema, then one or more `GET` route calls through Fastify's `inject`, then the output shaping.
- **What this keeps identical** to what the back office runs:
  - the permission checks;
  - the hiding of cost;
  - the date caps;
  - the report math.
  The adapter adds no business rule (rule 2).
- **How a route knows who is calling:**
  - After validating the token, the adapter registers a **one-time in-process principal**: a random handle in an in-memory map, valid for that call only.
  - It holds the person, the shop, the connection and **the GET routes this tool may call**.
  - `requireSession` accepts it **only on injected requests** and never from the network. Caddy also strips the header.
  - `requireSession` builds the usual `AuthContext`, with live roles, plus `channel: 'mcp'` and the connection ID.

**Rejected:**
- a separate app calling the public REST API with the token (it breaks the RFC 8707 audience rule);
- a generic "call any endpoint" or SQL tool (both directories reject it, and it would bypass the hiding of cost).

### 7.4 Errors

A route's refusal becomes a tool error (`isError: true`) with an **actionable sentence** plus the structured detail.

| Refusal | Tool error |
|---|---|
| 403 | "Your role can't see this report (needs `reports.financial`). Ask the shop owner." |
| `range_too_long` | "Lists cover at most 92 days and summaries a year. Ask for a shorter period." |
| Unknown code | "No item with code DNS-123. Did you mean …?", with the closest matches |
| 500 | The request ID as a reference |

Never a bare "Internal Server Error". Tool names, descriptions and error texts are for the AI app, so they are **English only, in one catalog file** (`apps/api/src/mcp/text.ts`). The connect page and the back-office screen use i18n like every screen (rule 10).

### 7.5 Journal and observability

- **Journal:** an append-only `erp.ai_tool_calls` (a tenant table) holds one row per call:
  - time, connection, person, AI app;
  - tool and `request_id`;
  - filters used;
  - outcome and duration;
  - row count.
  The owner can see who asked what through which AI app. The rows aren't shown in the back office in this version; they are kept for support.
- **Observability:** each call gets its request ID and trace.
  - Metrics: calls by tool, outcome, AI app and shop; latency; refusals.
  - Logs carry the connection ID, never a token.

### 7.6 Limits

- **Paging:** 25 rows by default, 100 at most, with a `cursor`. Totals and counts come with the first page, so the agent needn't page to count.
- **Result size:** kept under about 20k tokens. Claude Code stops at 25k tokens, and claude.ai at about 150k characters.
- **Report dates:** the back office's own caps (D-110, D-116): lists up to 92 days, summaries up to a year, statements and stock "as on" any date.
- **Rate (proposal):** 60 calls a minute per connection, 300 per shop. The 429 message says when to retry.

## 8. Tool conventions

- **Names:** `verb_object` in snake_case, unique, 64 characters at most, in a fixed order.
- **Annotations:** every tool has a `title`, `readOnlyHint: true`, `destructiveHint: false` and `openWorldHint: false`. Clients can then run them without asking each time.
- **Codes, not UUIDs:** tools take the codes people use:
  - an item code or any identifier (barcode, OEM number);
  - a customer code or phone;
  - a supplier code;
  - a counter code (`C03`);
  - a document number (`C03-S000412`).
  IDs are accepted but never required. Results give both.
- **Money as decimal strings** in the shop's currency with its exact minor digits (`"1250.00"`), and `currency` once per result.
  - The same in filters: `priceMin: "1000"`.
  - Parsed and formatted by `packages/domain`: exact, and too many decimals is an error (D-079).
  - Never floats, and never minor-unit integers in tool input or output.
- **Quantities** are decimal strings too.
- **Dates** are business dates `YYYY-MM-DD` in the shop's timezone. `get_shop_context` gives today's business date.
- **Results:** `structuredContent` with an `outputSchema`, the same as JSON text, and a one-line summary first.
  - **Hidden cost:** without `cost.view`, cost, value and profit fields are absent and `costHidden: true` says why, so the agent doesn't read them as zero.
  - **Links:** every item, bill and document has a `url` to its back-office page. The person can open and check it, and ChatGPT shows it as a citation.
- **Descriptions** say what question the tool answers, which filters it takes and what permission it needs. They contain no instructions to the model beyond describing the behaviour.

### 8.1 One filter vocabulary for every tool

Each tool accepts the filters that make sense for it, always with the same names and meanings.

| Filter | Values | Where it already exists |
|---|---|---|
| **Period** | `preset` (`today`, `yesterday`, `thisWeek`, `thisMonth`, `lastMonth`, `thisQuarter`, `lastQuarter`, `thisYear`, `lastYear`) or `from` / `to` | Every dated report (`rangeOf`) |
| **As on** | `asOf` / `at` (a date) | Balance sheet, stock at a date, balance trend, overdue |
| **Compare** | `previous`, `lastYear`, `none` | Sales reports, profit and loss, balance sheet |
| **Where** | `branch`; `location` (Shop, Godown, Damaged, In transit) | Branch on the day reports; location on the stock reports |
| **Counter** | a counter code, e.g. `C03`, or a list of them | **New** on the sales tools (T7) |
| **Item** | `item` (code or identifier), `query` (words) | Sales, stock and purchase reports |
| **Category · brand · vehicle make** | a name or code | Stock reports. **New** as filters on the sales reports (T7); today they are only groupings there. |
| **Supplier** | a supplier code | Sales, stock and purchase reports |
| **Salesman** | a username or name; a bill that was held counts for who held it first (W2-71) | Sales reports, bills list |
| **Customer** | a code, a phone or `walk-in` | Sales reports |
| **Payment method** | one of the shop's payment methods, or credit | Bills list |
| **Price range** | `priceMin` / `priceMax` with `tier` (Retail by default) | **New** on item search (T7) |
| **Sold price range** | `unitPriceMin` / `unitPriceMax`: the price each line actually sold at | **New** on the sales summary (T7) |
| **Amount range** | `amountMin` / `amountMax` on a bill's total | **New** on the bills list (T7) |
| **Stock level** | `out`, `low`, `ok`; `negative`; `noSaleDays` | Items list, stock at a date, dead stock |
| **Group by** | category, item, brand, make, salesman, customer, bill, day, month, **counter** | Sales summary. Counter is **new** (T7). |
| **Sort · limit · cursor** | per tool | §7.6 |

**The new filters are added to the API routes themselves (T7, tests first).**
- They work in SQL, so paging and totals stay right. Filtering a page after the fact would break both.
- The back office can offer them on its screens later at no extra cost.
- They change no report math. A filter only narrows the rows a report already reads.

## 9. Tool catalog (read only)

**Backed by:**
- *existing* = an `/api` route already built;
- *+ new filter* = the route gains a filter in T7.

Every report the back office has is already built (W1-20, W2-01 to W2-04, D-116). A read tool needs the same permission as the screen it reads, and uses whichever route the person may read. For example, items come through `/catalog/items` (`cat.item.edit` or `cat.price.edit`) or `/reports/items` (`reports.view`). Each task's plan confirms the exact routes and fields.

### 9.1 Context and search

| Tool | Backed by | Answers |
|---|---|---|
| `get_shop_context` | `/auth/me`, `/shop/today`, `/branches`, the lookups the person may read | Shop, currency, timezone, today's business date, branches, locations, counters, price tiers, payment methods, and what this person may see. ChatGPT's profile tool. |
| `search` · `fetch` | the list and detail routes | ChatGPT's deep-research shape, across items, customers, suppliers and documents: `{query}` → `{results: [{id, title, url}]}`; `{id}` → `{id, title, text, url, metadata}` |
| `get_dashboard` | `/dashboard` | The owner's dashboard figures for today, 7 or 30 days (`dashboard.view`) |

### 9.2 Prices and availability

| Tool | Backed by | Answers |
|---|---|---|
| `search_items` | `/catalog/items` or `/reports/items` **+ new filter** (price range by tier) | "Show Denso items between Rs 1,000 and 5,000 in Mechanic price, in stock." Filters: query, category, brand, make, supplier, stock level, status, price range and tier; sort by price, stock or value. |
| `check_price_and_stock` | `/catalog/items/:id` per code (up to 20) | "Do we have DNS-123 and 4471-20, and at what price?" For each code: name, every tier price, the floor (for people who see it), on hand in Shop and Godown, level. |
| `get_item` | `/catalog/items/:id` | Everything about one item: identifiers, vehicles, tier prices, floor, **price history**, stock by location, average cost (`cost.view`) |
| `get_purchase_and_sale_rates` | `/reports/rates` | What we paid and what we sold at for one item or party, up to a year |

### 9.3 Sales analytics

`reports.view` unless noted. Profit, margin and cost need `cost.view`.

| Tool | Backed by | Answers |
|---|---|---|
| `get_sales_summary` | `/reports/sales-profit` **+ new filters** (counter, category, brand, sold price range; group by counter) | "Sales and profit by category this month vs last, at counter C03 only." Filters: period, compare, counter, item, category, brand, make, supplier, salesman, customer, sold price range. Group by any §8.1 grouping. |
| `get_sales_over_time` | `/reports/sales-over-time` **+ new filters** (counter, category, brand) | Trend by day or month, and busy hours by weekday |
| `list_sales_bills` · `get_bill` | `/sales/bills` **+ new filters** (counter, amount range) · `/sales/bills/:number` | "Bills over Rs 50,000 paid by credit last week at C01." Filters: period, counter, salesman, payment method, amount range, words. |
| `list_returns` | `/sales/returns` **+ new filter** (counter) | Returns by period, counter, salesman |
| `get_sales_register` | `/reports/sales-register` | The daily register by bill, salesman, counter and tender (RPT-01) |
| `get_overrides_report` · `get_voids_returns_report` | `/reports/overrides` · `voids-returns` | Below-list and below-floor sales and their approvers; voids and returns by reason |
| `get_day_reconciliation` · `get_cash_variance` | `/reports/day-reconciliation` · `cash-variance` | A day's cash by session; variances by cashier |

### 9.4 Stock

| Tool | Backed by | Answers |
|---|---|---|
| `get_stock` | `/inventory/items` or `/reports/stock` | On hand by location, level, value (`cost.view`) |
| `get_stock_at_date` · `get_stock_movement` | `/reports/stock-at` · `stock-movement` | Stock "as on" a date (negative only, if asked); opening → in → out → closing, grouped by category, brand, location or supplier |
| `get_stock_card` · `get_stock_ledger` | `/inventory/items/:id/card` · `/reports/stock-ledger` | Every movement of one item, with running balances |
| `get_reorder_list` | `/reports/reorder` | At or below the minimum, and the quantity up to the maximum (PUR-07) |
| `get_dead_stock` · `get_inventory_analysis` | `/reports/dead-stock` · `inventory-analysis` | No sale in N days, with value; turnover and cover |
| `get_transfer_needed` | `/inventory/transfer-needed` | Items short in the Shop that the Godown holds |
| `list_stock_documents` | `/inventory/adjustments`, `/inventory/transfers` | Adjustments and transfers by status and period (read only) |

### 9.5 Purchases and suppliers

| Tool | Backed by | Answers |
|---|---|---|
| `search_suppliers` · `get_supplier` | `/purchasing/suppliers` | Terms, contacts, balance (`pur.receive` or `acc.payment.create`) |
| `list_goods_receipts` · `get_goods_receipt` | `/purchasing/receipts` | Receipts by supplier, status and period |
| `get_purchase_register` | `/reports/purchase-register` | Purchases by period, supplier and item, with lines |

### 9.6 Customers and receivables

| Tool | Backed by | Answers |
|---|---|---|
| `search_customers` · `get_customer` | `/customers` | Balance, credit limit, tier (`cust.edit` or `cust.terms.edit`) |
| `get_ageing` · `get_overdue` · `get_over_limit` | `/reports/ageing` · `overdue` · `over-limit` | Who owes what and for how long; over their limit |
| `get_partner_ledger` · `get_statement` · `get_balance_trend` | `/reports/partner-ledger` · `statements` · `balance-trend` | One customer's or supplier's ledger, statement and balance over time |
| `get_collections` | `/reports/collections` | Money collected, by period and collector |

### 9.7 Finance

`reports.financial` unless noted.

| Tool | Backed by | Answers |
|---|---|---|
| `get_profit_and_loss` · `get_balance_sheet` · `get_trial_balance` · `get_cash_flow` | `/reports/profit-loss` · `balance-sheet` · `trial-balance` · `cash-flow` | The statements, with comparisons |
| `get_cash_book` · `get_day_book` · `get_expenses_report` | `/reports/cash-book` · `day-book` · `expenses` | Cash and bank movements, every document of a day, expenses by category |
| `list_accounts` · `get_account_ledger` | `/accounting/accounts` · `…/:id/ledger` | The chart and one account's ledger |
| `list_accounting_documents` · `get_accounting_document` | `/accounting/documents` | Receipts, payments, expenses, transfers, journal vouchers |
| `get_period_checklist` | `/accounting/periods/checklist` | What is left before a month can be closed (`acc.period.close` or `acc.period.reopen`) |

### 9.8 Control

| Tool | Backed by | Answers |
|---|---|---|
| `list_exceptions` | `/reports/exceptions` | Below-floor sales without an override, offline cap breaches, negative stock, clock skew, and so on (`reports.view`) |
| `trace_bill` | `/support/bills/:number` | One bill's whole life (`support.trace`, owner) |
| `get_user_activity` | `/reports/user-activity` | Who did what, when (`admin.users`, owner) |

**About 55 tools.**
- **Hiding what a person can't use:** if both clients accept a tool list that differs per token (`cacheScope: "private"`, T1), `tools/list` hides the tools the person's role can't use. A purchaser then never sees the financial statements.
- **If tool choice suffers:** T1 and the question set (§13) check how well the AI app picks tools.

## 10. Skills

Three layers, because the platforms differ. Skills only guide; the server enforces everything.

1. **Server `instructions`** reach every client. The first 512 characters cover:
   - call `get_shop_context` first;
   - identify things by their codes;
   - money is decimal strings in the shop's currency;
   - prefer one report with filters over many calls;
   - quote figures from tool results only, with their links.
2. **One plugin, two packages:** `.mcp.json` pointing at the URL, plus `skills/<name>/SKILL.md`.
   - **Distribution:**
     - Claude: an organization plugin, or the directory's *Plugin bundle*.
     - ChatGPT: a plugin ZIP with the skills and the MCP server together in the first ZIP.
   - **Where it lives:** in this repository under `integrations/ai-plugin/`.

   | Skill | Teaches |
   |---|---|
   | `erp-basics` | Shop, branches, locations, counters, business date, documents vs ledgers, codes, money format, the date caps, what a refusal means |
   | `erp-prices-and-stock` | Answering "do we have it and what does it cost": identifiers, tiers, floors, Shop vs Godown, levels, reorder and transfer-needed |
   | `erp-sales-analytics` | Which sales report answers what; filters and groupings (counter, salesman, category, price ranges); comparisons; busy hours; presenting tables and charts |
   | `erp-stock-analysis` | Stock at a date and its movement, dead stock, turnover and cover, value at average cost |
   | `erp-finance` | Reading the P&L, balance sheet, trial balance and cash flow; the month-end checklist; expenses; cash and bank books |
   | `erp-receivables` | Ageing, overdue, over-limit, statements and collections; drafting a reminder message for the person to send themselves |

3. **MCP prompts** (optional) carry the same playbooks, from the same text, where a client shows server prompts (checked in T1).

A test checks that every tool a `SKILL.md` names exists in the registry.

## 11. Safety and privacy

- **Data leaves for OpenAI or Anthropic** under the person's own account and those companies' terms.
  - That is why the connector is **off until the owner turns it on**, and why `ai.connect` decides who may connect.
  - Our privacy policy and terms get a section.
  - Customer names and phone numbers are personal data. Masking phones to the last 4 digits by default is question 5.
- **Read only removes the biggest risk.** Text in item names or notes that tries to steer the AI app can't make it change anything. The worst case is a wrong answer, so skills ask the AI app to quote tool figures with their links.
- **Tenant isolation:** the token carries the shop, every query runs under `withTenant` with RLS, and a test proves shop A's token sees nothing of shop B.
- **Abuse:** rate limits, the login lock shared with the back office, and alerts on bursts of refusals.

## 12. Data model (migration 0027)

| Table | Kind | What |
|---|---|---|
| `erp.ai_grants` | tenant, RLS, audited | A connection: person, AI app (`client_id` URL and name), created, last used, expires, revoked (when, by whom, why) |
| `erp.ai_tokens` | tenant, RLS | Access and refresh token hashes, expiry, refresh used-at and replaced-by |
| `erp.ai_auth_codes` | tenant, RLS | Code hash, PKCE challenge, redirect, resource; 2 minutes, single-use |
| `erp.oauth_pending` | **global** (RLS allow-list, like `tenant_directory`) | An authorize request before the shop is known: client, redirect, challenge, state, scope, resource. After the password check it also holds the shop and person IDs (no names) and the consent ticket's hash. Deleted after use or 5 minutes. |
| `erp.oauth_client_documents` | **global** (allow-list) | Cached client metadata documents (public data) |
| `erp.ai_tool_calls` | tenant, RLS, append-only | The journal (§7.5) |

**Other changes:**
- **Shop setting** `ai_connector: { enabled }` (owner, `admin.settings`), audited.
- **Permission** `ai.connect` added to the catalog (`packages/domain`).
- **Not synced** to counters.
- **Mirrored** in `packages/db/src/schema.ts`. The RLS test covers the new tables and the two allow-listed ones.
- **The new filters (T7)** need no tables. They may need an index or two, decided in T7's plan.

## 13. Tests and the question set

| Layer | Proves |
|---|---|
| **OAuth** (integration, Postgres) | Metadata documents. PKCE S256 required. Exact redirect match. Client document refusals: host not allowed, private address, too big, `client_id` mismatch. Wrong `resource` refused. Codes single-use, reuse ends the connection. Refresh rotation, reuse ends the connection. Every ending trigger. The lock shared with the back-office login. A PIN can't sign in. `must_change_password` refused. `iss` present. |
| **Resource server** | 401 with `WWW-Authenticate` and `resource_metadata`. Wrong audience → 401. `Origin` refused. Shop A's token sees nothing of shop B. **The in-process principal reaches GET routes only, and only the tool's own.** The network can't use it. A tool not marked read-only can't be registered. |
| **New filters** (T7, tests first) | Each filter narrows the rows and keeps totals right: counter, category and brand on sales; price range by tier on items; sold price range; amount range on bills; group by counter. Each changes nothing when absent. |
| **Tools** | One integration test per tool on a seeded shop (input with filters → structured output). Permissions: Manager, Accountant, Purchaser and Owner. Cost hidden without `cost.view`. Codes resolved. Paging and totals. Money and dates as decimal strings and business dates (golden cases in `packages/domain`). |
| **Protocol** | MCP Inspector, or Postman's MCP testing, against staging for each protocol version the clients use |
| **E2E** (Playwright) | Connect page: sign in → consent → redirect with the code. Settings → AI connections: disconnect. |
| **Real clients** (manual, recorded in the PR) | ChatGPT, claude.ai and Claude Code: connect, ask the question set, disconnect |
| **Question set** (07 §5) | About 15 questions on the staging demo shop with known answers. Examples: "is DNS-123 in stock and what's the Mechanic price?"; "what did counter C03 sell last week, by category?"; "which items between Rs 1,000 and 5,000 haven't sold in 90 days?"; "who has owed us more than 60 days?"; "why is this month's profit lower than last month's?". Each answer is checked against the report's own figures. They run when tools or skills change. |

## 14. Tasks

One GitHub issue per task, each with its own `plan.md` (D-069). Wave and issue numbers are given when the owner schedules it.

| Task | What | Requirements | Depends on | Size |
|---|---|---|---|---|
| **T1** | **Spike on staging, thrown away afterwards.** The SDK in a Fastify scope, stateless HTTP, one stub tool and a stub OAuth server. Connect from ChatGPT, claude.ai and Claude Code, and record everything in §16. | — | — | 1–1½ |
| T2 | Authorization server 1: the tables, both metadata documents, authorize with pending requests, client documents (fetch, allow-list, cache, SSRF guards). Tests first. | AIC-02 | T1 | 1½ |
| T3 | Authorization server 2: codes, the token endpoint (code + PKCE, `resource`, refresh rotation and reuse), revoke, `iss`. Tests first. | AIC-02 | T2 | 1 |
| T4 | The connect page (sign-in, consent ticket, *Allow*); the shop's switch in Settings; the `ai.connect` permission and templates | AIC-02, AIC-04 | T3 | 1 |
| T5 | The resource server: `/mcp` on its address (DNS, Caddy, staging), protected resource metadata, the 401 challenge, audience, the in-process principal (GET only, the tool's routes only), error mapping, the journal, rate limits, metrics | AIC-01, AIC-03, AIC-06 | T3 | 2 |
| T6 | Settings → AI connections: mine and (owner) everyone's, disconnect; the ending triggers in the users and password routes | AIC-05 | T4, T5 | 1 |
| T7 | **The missing filters, in the API.** Counter on sales bills, returns, the sales summary and sales over time, and group by counter; category, brand and make as filters on the sales reports; sold price range on the sales summary; price range by tier on item search; amount range on the bills list. Tests first. | AIC-08 | — (any time) | 2 |
| T8 | Read tools 1: context, search and fetch, prices and availability, stock | AIC-07, AIC-12 | T5, T7 | 2 |
| T9 | Read tools 2: sales analytics, purchases, customers and receivables | AIC-07, AIC-08 | T8 | 2 |
| T10 | Read tools 3: finance, control, dashboard. **Release: the connector for Delux.** | AIC-07 | T8 | 1 |
| T11 | The skills plugin (Claude and ChatGPT packages), server instructions, MCP prompts; the question set | AIC-10, AIC-11 | T9, T10 | 1½ |
| T12 | *Only when selling to other shops:* privacy policy and terms, a demo shop on production, OpenAI domain verification and submission, Anthropic directory submission | AIC-11 | T11 | 1–2 |

**Total ≈ 16½ days, plus T12 when wanted.**
- T7 touches only the report routes, so it can run beside T2–T6 in its own worktree (07 §6).
- T9 and T10 don't share files, so they can run side by side too.

## 15. Questions for the owner

| # | Question | Recommendation |
|---|---|---|
| 1 | When to start | After go-live, T1 from mid-January. T1 alone may run on staging before 18 Dec if there is slack. T7 (filters) can come first, since the back office benefits too. |
| 2 | Who may connect (`ai.connect` in which templates)? | Owner (`*`), Manager, Accountant, Purchaser. Not Cashier or Salesman. |
| 3 | How long a connection lasts | Access 1 h; ends after 30 days unused or 90 days in all |
| 4 | Does changing your password end your AI connections? | Yes, as it ends your other sessions (D-081) |
| 5 | Customer phone numbers in results | Last 4 digits by default; full only through `get_customer` for people with `cust.edit` |
| 6 | Should the new filters (T7) also appear on the back-office screens? | Later, screen by screen, when wanted; the API has them either way |
| 7 | The address, permanent, and the plugin's public name | **Decided (owner, 2026-12-03):** `/mcp` on the back-office origin, `app.zorbixtechnologies.com/mcp` (D-135). The name follows the product name. |
| 8 | Directory listings (ChatGPT, Claude) | Later, when the product is sold to other shops (T12). Delux adds the URL by hand. Read-only tools make review simpler. |

## 16. Not verified yet (T1 settles these)

Several facts come from summaries of long pages or from third-party guides.

- **Protocol revision:** which revision each client sends today (2026-07-28 stateless, or the older `initialize` / session flow), and whether the TypeScript SDK supports 2026-07-28.
- **Client registration:** the CIMD `client_id` URLs and redirect URIs of ChatGPT, Claude and Claude Code, and whether any of them still needs DCR.
- **Scope:** whether each client asks for `erp.read` from the challenge or the metadata.
- **Refresh:** whether each client refreshes without `offline_access`, and sends `resource` when it does.
- **ChatGPT access:** which ChatGPT plans and workspaces may add a custom MCP server.
- **Per-token tool lists:** whether both clients accept a tool list that differs per token.
- **Tool choice:** how well each AI app picks tools with about 55 of them.
- **Two shops:** whether Claude lets one person connect two shops through the same connector.
- **Claude Code and prompts:** the exact `claude mcp add` command for a remote server with OAuth, and whether Claude and ChatGPT show MCP prompts.

## 17. Sources (read 2026-12-02)

- [MCP authorization, revision 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization) · [changelog](https://modelcontextprotocol.io/specification/2026-07-28/changelog) · [Streamable HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http)
- OpenAI: [authentication](https://developers.openai.com/plugins/build/auth) · [MCP server](https://developers.openai.com/plugins/build/mcp-server) · [connect to ChatGPT](https://developers.openai.com/plugins/deploy/connect-chatgpt) · [skills](https://developers.openai.com/plugins/build/skills) · [plugin guidelines](https://developers.openai.com/plugins/plugin-guidelines) · [submission](https://developers.openai.com/plugins/deploy/submission) · [MCP in the API docs](https://developers.openai.com/api/docs/mcp)
- Anthropic: [authentication](https://claude.com/docs/connectors/building/authentication) · [review criteria](https://claude.com/docs/connectors/building/review-criteria) · [submission](https://claude.com/docs/connectors/building/submission) · [add a custom connector](https://claude.com/docs/connectors/custom/add-unlisted) · [building connectors](https://claude.com/docs/connectors/building/index) · [plugins](https://claude.com/docs/plugins/build)

## 18. Later: changes through the connector (not in this plan)

Dropped from this version (owner, 2026-12-02):
- price and item edits, including bulk;
- stock adjustments and transfers;
- goods receipts;
- customers and suppliers;
- receipts, expenses and journal vouchers.

With them went the work they needed:
- access levels and areas on the consent page;
- retry keys;
- preview and apply for bulk prices;
- the counted-quantity rule.

If the owner wants changes later, the design takes them without rework:
- new scopes (`erp.write`, `erp.post`) beside `erp.read`;
- the principal's route list widened from GET to the tool's own write routes;
- the same routes and rules the back office uses.

That would be a new decision and its own plan.
