# Back-office sessions: 48 hours idle, 7 days at most; an ended session goes back to sign-in

| | |
|---|---|
| **Issue** | to open (branch `auth-fixes`) |
| **Module** | platform (PLT-04), touching the auth API and the back office's API client |
| **Status** | Accepted (owner, 2026-12-08): 48 h idle, **a 7-day cap** (answer 1 the other way) |
| **Refs** | PLT-04; D-081 (sessions: 12 h absolute, 2 h idle), D-083 (password change ends sessions), D-133 (AI connections end where sessions end); W0-09 (sessions); CLAUDE.md rule 10 |
| **Depends on** | nothing |
| **Size** | about ½ day: API ⅛, back office ⅛, tests and docs ¼ |
| **Test-first** | Yes: the integration and component tests below, committed failing before the change |

## The problem

1. **People sign in too often.** A back-office session ends after **2 hours without a request**, and after **12 hours** whatever happens (`apps/api/src/auth/session.ts:6-7`). Someone who opens the back office each morning signs in every day, often more.
2. **An ended session isn't noticed.** The back office asks `/api/auth/me` only when the page loads (`App.tsx:116-128`). After that, every call answers `401 unauthenticated`, but nothing in `apps/backoffice/src` looks for it: screens show their general refusal, or nothing, and the person stays on a screen that looks signed in until they reload. A save fails without saying why.

## Decision asked for (owner's direction, 2026-12-08)

- A session ends after **48 hours without a request**. Each request moves the end forward, so a back office used at least every two days stays signed in.
- **At most 7 days** from sign-in (owner's answer 1), instead of 12 hours.
- Sign-out, a password change, a password reset, deactivation and the shop wipe still end sessions **at once**, as now (unchanged: the session is looked up on every request).
- Any request answered `401 unauthenticated` takes the back office to the sign-in screen with a message that the session ended.

### Question for the owner

1. **A hard cap after all?** With no cap, a stolen cookie works for as long as it is used at least every 48 hours, until a password change or deactivation.
   *As first asked:* **no cap**.
   *Otherwise:* a long cap, e.g. 30 days from sign-in.

**Owner's answer (2026-12-08):** a cap of **7 days** from sign-in.

## Design

| What | How |
|---|---|
| **Limits** | `session.ts`: `SESSION_IDLE_MS = 48 * 3600_000`; `SESSION_ABSOLUTE_MS = 7 * 24 * 3600_000` |
| **One end time** | `expires_at` becomes the **sliding** end: set to sign-in + 48 h, and moved to *min(now + 48 h, created_at + 7 days)* whenever `last_seen_at` is written (at most every 5 minutes, `SESSION_TOUCH_MS`, unchanged). The lookup keeps `expires_at > now` and drops the separate `last_seen_at > now − idle` test; since `expires_at` never passes the cap, the cap needs no condition of its own. No migration: the columns stay as they are |
| **The cookie slides too** | Today the cookie's `maxAge` is 12 h, so the browser would drop it even if the server kept the session. The login sets `maxAge` 48 h, and **`requireSession` sends the cookie again with a `maxAge` matching the new `expires_at` whenever it moves `expires_at`**, same attributes (HttpOnly, Secure, `SameSite=Strict`, path `/api`). The token itself never changes, so concurrent requests can't race and nothing is rotated |
| **AI app calls** | The in-process principal header path (D-134) has no cookie and is untouched: no `Set-Cookie` there |
| **Sessions already open** when this ships | Keep their old `expires_at` (≤ 12 h) until their next touch moves it to 48 h. Nobody is signed out by the release |
| **Back office: noticing the end** | `App.tsx` wraps the `api` it passes down: when a response is **`401` with `error: 'unauthenticated'`** it clears `me` and the notices, and the sign-in screen shows *"Your session ended. Sign in again."* Keyed on the error code, not the status alone: `wrong_password` (password screen) and `login_failed` (sign-in) are also 401 and must stay on their screens. The AI connect page (D-133) is outside the signed-in app and keeps its own handling |
| **After signing in again** | The person returns to the screen they were on (the address is kept) when the session had ended; a normal sign-in still opens their first screen (D-114, D-118) |
| **Messages** | New key `login.sessionEnded` (rule 10) |

## Tests written first

- **Integration** (`apps/api/src/auth.int.test.ts`, `sessions`, clock injected):
  - still valid after 47 h without a request; `401` after 48 h + 1 min without one (replaces *end after 2 hours idle*);
  - **used every few hours for 6 days, still valid; past 7 days, `401` even when used all the time** (replaces *end after 12 hours even when used all the time*);
  - a request after the touch interval answers with `Set-Cookie: erp_session=…; Max-Age=172800` (less near the cap), same value, HttpOnly, Secure, SameSite=Strict, Path=/api; a request inside the interval sends no cookie;
  - the login's cookie has `Max-Age=172800`;
  - unchanged and still passing: logout, password change, deactivation end the session at once; the cookie can't be moved to another tenant.
- **Component** (`App.test.tsx`): signed in on a screen, the next call answers `401 {error:'unauthenticated'}` → the sign-in screen with the session-ended message; signing in again returns to that screen. A `401 {error:'wrong_password'}` on the password screen stays there.
- **e2e** (`e2e/`): signed in, the session revoked in the database, the next click lands on the sign-in screen with the message.

## Verify

`pnpm check`, `pnpm test:integration` against PostgreSQL 17, `pnpm e2e`, output shown in the PR.

## Order

1. Failing tests, committed.
2. `session.ts`, the lookup and touch in `routes.ts`, the cookie on login and on touch.
3. The `api` wrapper in `App.tsx`, the message, returning to the screen.
4. Decision-log entry **D-155** amending D-081's session limits; `docs/03-DATA-MODEL.md` (sessions line: `expires_at` slides, 48 h idle); the platform README's status.

## Risks

- **Longer exposure on a shared shop PC:** someone walking up to a PC left signed in now has up to 48 hours instead of 2, within the 7 days. The person signs out, or the owner relies on Windows' screen lock. Said in D-155.
- **Unsaved work on a form** is lost when the session has ended; the message at least says why. Keeping a draft is out of scope.

## Out of scope

- The POS: devices use their own 15-minute key-based tokens (D-082), unchanged.
- AI connections (D-133): their own lifetimes, unchanged.
- "Sign out everywhere" and a list of one's sessions.
