# AIC-1 A working read-only connector: OAuth sign-in, `/mcp`, the first tools, owner controls

| | |
|---|---|
| **Issue** | none yet (owner, 2026-12-03: "finish a working version", deploy to staging and try it with ChatGPT and Claude) |
| **Module** | ai-connector (new), platform (auth, permissions), back office (two screens), infra (Caddy, Vite proxy) |
| **Status** | Accepted by the owner (2026-12-03, spec §15 as recommended; the address `/mcp` on the back-office origin) |
| **Refs** | AIC-01…AIC-12; D-132, D-133, D-134, D-135 (amended 2026-12-03); D-081 (sessions), D-065 (origins), D-078 (migrations); spec §5–§9 |
| **Depends on** | nothing |
| **Size** | spec tasks T1–T6 and T8–T10 in one branch, about 8 days; the new report filters (T7) and directory listings (T12) come after the owner has tried it |
| **Test-first** | the integration test of the whole flow (authorize → connect → token → `tools/call` → revoke) and the unit tests of PKCE, client documents and the tool registry come before their code |

## What is built

### 1. Addresses (D-135 as amended)

All on the back-office origin, served by the API, outside its `/api` scope (no cookies, no same-origin check):

| Path | What |
|---|---|
| `POST /mcp` | MCP Streamable HTTP, JSON responses, no sessions. `GET` and `DELETE` answer 405. |
| `GET /.well-known/oauth-protected-resource/mcp` (and `/.well-known/oauth-protected-resource`) | RFC 9728 metadata |
| `GET /.well-known/oauth-authorization-server` (and `/.well-known/openid-configuration`) | RFC 8414 metadata. Other `/.well-known/oauth-*` paths answer JSON 404, never the SPA. |
| `GET /oauth/authorize` | Checks the request, then redirects to the connect page `/#/connect?…` with the same parameters. Nothing is stored. |
| `POST /oauth/token` | `authorization_code` and `refresh_token`, form-encoded (a form parser is added in that scope) |
| `POST /oauth/revoke` | RFC 7009 |
| `POST /api/ai/connect` | The connect page's sign-in and consent (inside `/api`: same-origin check, rate limit) |
| `GET /api/ai/connections`, `DELETE /api/ai/connections/:id` | Your connections (anyone's with `admin.settings`) |
| `GET/PUT /api/ai/settings` | The shop's switch (`admin.settings`) |

The issuer and resource come from the request's origin (`https://<host>`), so staging and production each answer for themselves: issuer `https://staging-app.zorbixtechnologies.com`, resource `https://staging-app.zorbixtechnologies.com/mcp`. A `resource` with a trailing slash is treated as the same.

### 2. Sign-in (D-133), with nothing pending on the server

- `/oauth/authorize` checks the following, then hands the parameters to the connect page:
  - the client (§3) and the exact `redirect_uri` from its document;
  - `response_type=code`, PKCE `S256`;
  - `resource` = this `/mcp`;
  - scope `erp.read` (or none).

  Errors that can't be sent back to the client (bad client or redirect) are shown as a plain page. Every refusal is logged with client, redirect and reason.
- The connect page shows the AI app's name and asks for **shop code, username and password**, then shows what the app may do (read only) with *Allow* and *Cancel*.
- `POST /api/ai/connect` checks everything `/oauth/authorize` checked again, and then the sign-in itself:
  - the **same function as `/auth/login`**: the password, the lockout and the audit, with `channel: 'ai'`. It is extracted from the login handler, not copied.
  - the shop's switch is on, the person holds `ai.connect`, and no password change is due.

  It then stores a one-time code (10 minutes, its SHA-256 only) and returns the redirect: `redirect_uri?code=<tenant>.<random>&state=…&iss=<issuer>`. *Cancel* returns `error=access_denied`.
- `/oauth/token`:
  - The code (tenant from its prefix, looked up under RLS) checks PKCE, `client_id`, `redirect_uri` and `resource`, then creates the **connection** and its tokens. Reusing a code ends the connection it made.
  - Tokens are `<tenant>.<random>`, SHA-256 stored. Access lasts 1 hour. Refresh is rotated on each use; a spent refresh used again ends the connection. A connection ends after 30 days unused or 90 in all.
- **A connection ends** when the person disconnects it or the owner does, when the person's sessions are all ended (password change, a temporary password, disabled), or when refresh reuse is detected. `endAiConnections(c, userId, at, reason)` is called beside each `UPDATE erp.sessions SET revoked_at …` that ends all of a person's sessions.

### 3. Clients: client ID metadata documents only

- `client_id` must be an `https` URL on an allowed host. The allowed hosts are `chatgpt.com`, `claude.ai` and `claude.com`, or `AI_CLIENT_HOSTS` in the API's environment.
- The document is fetched with a 5-second timeout and a 64 kB cap, without following redirects, and is cached in memory for an hour. Its `client_id` must equal the URL.
- `redirect_uri` must be one of its `redirect_uris`. A loopback `http://127.0.0.1` or `http://localhost` redirect matches on any port (RFC 8252).
- No Dynamic Client Registration (D-133). If a client turns out to need it, that is a new decision, not a quiet fallback.

### 4. `/mcp`

- **Protocol:** JSON-RPC 2.0 over POST. Requests handled:
  - `initialize`, which echoes a supported `protocolVersion` (2025-03-26, 2025-06-18, 2025-11-25), else the latest;
  - `notifications/*` (202), `ping`, `tools/list`, `tools/call`;
  - `server/discover`, which returns what `initialize` does.

  There is no `Mcp-Session-Id`. The `Origin` header, when sent, must be this origin or an allowed client host.
- **Auth:** `Authorization: Bearer`. Failing answers are 401 with `WWW-Authenticate: Bearer resource_metadata="…", scope="erp.read"`. The token is valid when all of these hold:
  - its connection is live;
  - the person is active;
  - the shop's switch is on;
  - the person holds `ai.connect` now.

  `last_used_at` is written at most every 5 minutes.
- **Tools:**
  - The registry is a table: name, title, description, input schema, the route, and the arguments → query.
  - Every tool carries `readOnlyHint: true`, `destructiveHint: false`, `openWorldHint: false`, and the registry refuses any other.
  - A tool call runs its GET route **in-process** (`app.inject`) as the person:
    - a single-use random principal key, kept in memory for that one request, is looked up by `requireSession`;
    - it is accepted only for `GET` and only on a path the tool declares;
    - it is refused when a password change is due;
    - the network can't use it, because an unknown key is a 401.
  - The outer request ID is passed on. `format=csv` is never sent.
- **Results:**
  - The route's JSON as text (and as `structuredContent`), cut to about 60,000 characters with a note saying so.
  - Money stays in the routes' **integer minor units**, with the route's own `money` block (currency, minor units, locale). The tool descriptions and skills say so. *This departs from AIC-12's decimal strings for this version* (decision log), because converting by field name would misread counts and quantities.
  - A refusal (403 and the permission) becomes a tool error the AI can read.
- **Journal:** `erp.ai_tool_calls` records each call: connection, person, tool, arguments, HTTP status, outcome, duration and request ID.
- **Limits:** 60 calls a minute per connection, in memory.

### 5. The first tools (this PR)

These tools wrap routes that exist today. Every filter is the route's own; the new ones (T7) come later.

| Tool | Route |
|---|---|
| `get_shop_context` | `/auth/me` + `/shop/today` |
| `search_items` | `/catalog/items` |
| `get_item` | `/catalog/items/:id` |
| `check_price_and_stock` | `/catalog/items` (code or text) → `/inventory/items/:id/card` |
| `get_sales_summary` | `/reports/sales-profit` |
| `get_sales_over_time` | `/reports/sales-over-time` |
| `list_sales_bills` | `/sales/bills` |
| `get_sales_bill` | `/sales/bills/:number` |
| `list_sales_returns` | `/sales/returns` |
| `get_stock_levels` | `/reports/stock-at` |
| `get_stock_movement` | `/reports/stock-movement` |
| `get_reorder_list` | `/reports/reorder` |
| `get_dead_stock` | `/reports/dead-stock` |
| `get_purchase_register` | `/reports/purchase-register` |
| `get_price_and_cost_rates` | `/reports/rates` |
| `search_customers` | `/customers` |
| `get_customer` | `/customers/:id` |
| `search_suppliers` | `/purchasing/suppliers` |
| `get_receivables_ageing` | `/reports/ageing` |
| `get_overdue_customers` | `/reports/overdue` |
| `get_partner_ledger` | `/reports/partner-ledger` |
| `get_profit_and_loss` | `/reports/profit-loss` |
| `get_balance_sheet` | `/reports/balance-sheet` |
| `get_trial_balance` | `/reports/trial-balance` |
| `get_cash_book` | `/reports/cash-book` |
| `get_expenses` | `/reports/expenses` |
| `get_cash_flow` | `/reports/cash-flow` |
| `get_exceptions` | `/reports/exceptions` |
| `get_report_choices` | `/reports/sales-choices`, `/reports/stock-choices` |

Each tool's input schema lists the query keys its route reads (checked by a test against the route's parser where practical).

### 6. Owner controls and the back office

- **Permission `ai.connect`:**
  - added to `PERMISSIONS`, and to the manager, accountant and purchaser templates (spec §15 question 2); the owner has it through `*`;
  - given to the roles already made from those templates by migration 0028, as 0020 did for `cust.edit`;
  - golden snapshots and labels updated.
- **The shop's switch:** a new table `erp.ai_settings` (tenant, enabled, who and when). It is not synced and is audited by an explicit `audit_log` row. It is off until the owner turns it on.
- **Screens:**
  - **`#/connect`** is the connect page, standalone, needing no back-office session.
  - **Settings → AI connections** (`#/ai`):
    - the switch, for the owner;
    - your connections, or everyone's for the owner, with the app, the person, when it was made and last used, and *Disconnect*;
    - the address to paste, `https://<this host>/mcp`.
  - Every string is an i18n key.

### 7. Data: migration `0028_ai_connector.sql`

Every table is tenant-scoped with forced RLS (`erp.enable_tenant_rls`), not synced, and mirrored in `schema.ts`.

- `erp.ai_settings`: `tenant_id` PK, `enabled`, `updated_at`, `updated_by_user_id`.
- `erp.ai_auth_codes`:
  - `id`, `tenant_id`, `user_id`, `code_hash` (unique);
  - `client_id`, `client_name`, `redirect_uri`, `code_challenge`, `resource`, `scope`;
  - `created_at`, `expires_at`, `used_at`, `connection_id`.
- `erp.ai_connections`:
  - `id`, `tenant_id`, `user_id`, `client_id`, `client_name`, `scope`, `resource`;
  - `created_at`, `last_used_at`, `expires_at`, `ended_at`, `end_reason`, `ended_by_user_id`.
- `erp.ai_tokens`: `id`, `tenant_id`, `connection_id`, `kind` (`access` | `refresh`), `token_hash` (unique), `created_at`, `expires_at`, `used_at`.
- `erp.ai_tool_calls`: `id`, `tenant_id`, `connection_id`, `user_id`, `at`, `tool`, `arguments`, `status`, `outcome`, `duration_ms`, `request_id`.

### 8. Infra

- **Caddy:** `handle /mcp`, `handle /oauth/*` and `handle /.well-known/*` go to the API (no compression on `/mcp`).
- **Vite:** the back office's dev and preview proxies add the same paths.

## Tests (written first)

- `apps/api/src/ai-connector.int.test.ts` (PostgreSQL), each against two shops:
  - **metadata:** both documents, `/.well-known/openid-configuration` as JSON;
  - **authorize:**
    - refused: an unknown client host, a redirect not in the document, `plain` PKCE, a wrong `resource`;
    - accepted: redirected to `/#/connect`;
  - **connect:**
    - a wrong password counts towards the lockout;
    - the switch off → refused;
    - no `ai.connect` (cashier) → refused;
    - the right person → a code;
  - **token:**
    - refused: a wrong verifier, a reused code (which ends the connection), a wrong `redirect_uri`;
    - refresh rotation and reuse (which ends the connection);
  - **`/mcp`:**
    - no token → 401 with the challenge;
    - `initialize`, `tools/list` (every tool read-only, names at most 64 characters, a title on each), `tools/call`;
    - `check_price_and_stock` and `get_sales_summary` answer the routes' own figures;
    - a manager's call hides cost as the route does;
    - a tool's route refusal → a tool error;
    - another shop's token sees only its shop;
    - a journal row per call;
  - **the inject seam:** a forged principal header from outside → 401; a principal used twice → 401; a POST with a principal → 401;
  - **ending:**
    - disconnect, then the token → 401;
    - a password change, a temporary password and disabling the person each end the connection;
    - the switch turned off stops every token.
- **Unit:** PKCE S256 (RFC 7636 appendix B vector), loopback redirect matching, the client-document check, the registry refusing a tool that isn't read-only.
- **Back office:** the connect screen (sign-in, consent, cancel) and the AI connections screen with mocked API answers.
- **Domain:** the role matrix golden.

## Not verified by these tests (the owner's staging try settles them)

- Which MCP protocol revision ChatGPT and Claude send today, and whether either needs DCR.
- ChatGPT's and Claude's real client documents and redirect URIs.
- Whether each client sends `resource` and `scope` as expected.

Each refusal is logged with its reason so that one try shows what to fix.
