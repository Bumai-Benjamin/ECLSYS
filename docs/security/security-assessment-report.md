# ECLSYS / NamVoting — Security Assessment Report

> **Status: Completed authorized assessment (local/test environment).** Active testing was performed against a local instance with the operator's approval. Findings are evidence-based; where a property was confirmed only by source review (not end-to-end exploitation), this is stated explicitly.

## Executive summary

ECLSYS (NamVoting) is an Express + MySQL + EJS web application fronting a Truffle/Ganache blockchain voting contract, with email-OTP voter registration. A full-surface assessment was run with Burp Suite (MCP) for HTTP testing and Wireshark/tshark for loopback capture, covering every user-facing use case: account registration, voter and admin login, session handling, OTP wallet registration, authorization, injection, business logic, transport/headers, and dependencies.

**The application layer is strongly engineered.** No authentication bypass, SQL injection, cross-site scripting, CSRF, path traversal, template exposure, or broken access control was found. Parameterized queries, bcrypt with timing-equalised user-enumeration defence, synchronizer-token CSRF, session regeneration on login, per-IP + per-account rate limiting, exhaustive output escaping, a robust path-canonicalization guard, and a sound voting contract — one-way phases, double-vote prevention, vote privacy, now **verified on-chain (28/28 checks)** — all held up under active testing.

**The real gaps are at the configuration, deployment, and dependency layers**, not in application logic: network services bound to all interfaces (including the MySQL port), a dev-server route that serves `node_modules` over HTTP, and a dependency tree with many known CVEs. These are typical of a prototype and are straightforward to remediate before any shared or production deployment.

**No confirmed Critical or High application vulnerabilities.** Highest-rated findings are **Medium** (network exposure and dependency hygiene).

## Scope, methodology, tools, dates, limitations

- **Authorized target:** local ECLSYS instance, `http://localhost:3000` (lite-server mounting the Express app). Supporting local services: Ganache RPC `127.0.0.1:7545`, MySQL `127.0.0.1:3306`.
- **Authorization:** operator approved active testing and the creation of voter/admin accounts. Local/test, disposable environment.
- **Out of scope:** external hosts, other machines, production. Confirmed via capture that **all traffic stayed on `127.0.0.1`**.
- **Date:** 2026-11-29 (local UTC+02:00).
- **Tools:** Burp Suite MCP (burp-mcp 1.3.0) for scoped HTTP requests; Wireshark/tshark 4.6.10 on the Npcap loopback adapter (filter `tcp port 3000 or 7545 or 2525`); `curl` for scripted auth/CSRF/OTP flows; `npm audit`; source review of routes, middleware, libs, templates, client JS, and the Solidity contract.
- **Safety controls during testing:** OTP mail was redirected to a **local loopback SMTP sink** (`127.0.0.1:2525`) so **no real email left the machine**; all OTP codes were read from the sink. Burp scope was restricted to `http://localhost:3000` and verified (the LAN address `192.168.121.1:3000` tested out-of-scope).
- **Limitations:**
  - **On-chain write path could not complete end-to-end.** The `.env` `REGISTRAR_PRIVATE_KEY` belongs to the standard Truffle mnemonic (`0xFFcf…409f0`), but the running Ganache workspace uses a different mnemonic (accounts `0x6e93…`, `0xddea…`). On-chain voter registration fails with *"sender account not recognized"*. Consequently **wallet-reuse** and **double-registration** DB guards, and **on-chain vote integrity**, were assessed by **source review** plus the parts of the flow that do run (OTP acceptance, atomic rollback), not by full exploitation.
  - Vote casting and phase changes are **client-side (MetaMask)**; they were assessed from the contract source, not driven through a wallet.
  - `npm audit` reflects advisory data at test time; exploitability was reasoned per-package, not individually weaponised.

## Use-case coverage matrix

| # | Use case | Endpoints | Tested | Result |
|---|----------|-----------|--------|--------|
| 1 | Account registration | `POST /register` | Validation, dup-detection, SQLi, stored-XSS name | **Secure.** Server-side validation; param SQL; name escaped everywhere. Enumeration note (I-2). |
| 2 | Voter login | `POST /login` | Enumeration, SQLi, CSRF, rate limit, fixation | **Secure.** Enum-resistant (identical msg+timing); 429 at 6th/min; session regenerated. |
| 3 | Admin login | `POST /adlogin` | Role separation (SEC-1), SQLi, rate limit | **Secure.** Voter creds rejected with same message; param SQL. |
| 4 | Session management | cookie, `/logout`, `/me` | Cookie flags, logout invalidation, cache-control | **Secure.** HttpOnly+SameSite=Strict; server-side destroy; `/me` no-store. `Secure` flag pending prod (F-5). |
| 5 | Voter wallet registration + OTP | `/form`,`/registerdata`,`/otpverify` | Session binding, underage, invalid wallet, OTP TTL/attempts/single-use, mail confinement | **Secure.** Own-ID only; <18 blocked; invalid wallet rejected; OTP to own email only; correct code accepted, wrong rejected; atomic chain-first rollback. |
| 6 | View own status | `/me`,`/userInfo`,`/dashboard` | AuthN required, data minimisation | **Secure.** `/me` exposes no PII beyond first name/role/wallet flag; pages gated. |
| 7 | Cast vote | `/voting` + contract | **On-chain lifecycle exercised** (web3): double-vote, unregistered, invalid contestant, privacy | **Verified on-chain (28/28).** `AlreadyVoted`/`NotRegistered`/`InvalidContestant` all enforced; `VoteCast` carries only `contestantId`, `voters()` exposes no choice. Browser/MetaMask UI path not driven. |
| 8 | Admin: add candidate | `/addCandidate` + contract | AuthZ; output escaping; **on-chain add + role gating** | **Secure + verified on-chain.** Admin-gated (non-admin `addContestant` reverts); candidate strings escaped (SEC-8); no add after `reg` phase. |
| 9 | Admin: change phase | `/changePhase` + contract | AuthZ; **one-way phase exercised on-chain** | **Secure + verified on-chain.** Non-admin `changeState` reverts; backward/skip transitions revert (`InvalidPhaseChange`). |
| 10 | Admin: view candidates | `/candidateDetails` | AuthZ | **Secure.** 403 for voters, redirect unauth. |
| 11 | Admin: view registered voters | `/table_view` | AuthZ; on-chain reconciliation | **Secure.** Admin-only; shows DB↔chain status (Yes / Missing on blockchain). |
| 12 | Public: results | `/result`,`/results.json` | Pre-close disclosure, 503 handling | **Secure.** `candidates:null` while phase≠done (SC-5); 503 discloses nothing when chain down. |
| 13 | Public: audit the count | `/audit` | Disclosure, recount integrity | **Secure.** Totals null until done; recount from on-chain events. |
| 14 | Static assets / templates | `express.static`, `protectStatic` | Path traversal, template exposure, `node_modules` | **Mostly secure.** Canonicalization battery fully blocked; `.ejs`/`/views` 404. `node_modules` served (F-4). |

## Findings (by severity)

### F-1 (Medium) — MySQL and dev services bound to all interfaces (`0.0.0.0`)

- **Evidence:** `netstat` shows `3000` (app), `3001` (BrowserSync UI), and **`3306` (MySQL)** listening on `0.0.0.0`; only `7545` (Ganache) is loopback. Burp confirmed the app answers on the LAN address `192.168.121.1:3000`. (`evidence/listener-bindings.txt`)
- **Impact:** On any shared/untrusted network, the login/admin surface and the MySQL port are reachable by other hosts. MySQL still requires credentials, but exposing the port enlarges the attack surface (auth brute-force, version-specific exploits). The BrowserSync UI (3001) can trigger reloads/inspect the dev session.
- **Remediation:** Bind the dev server to `127.0.0.1`; bind MySQL to `127.0.0.1` (XAMPP `bind-address=127.0.0.1` / `skip-networking`) unless remote DB access is required; restrict with host firewall. Do not expose lite-server/BrowserSync beyond loopback.

### F-2 (Medium) — Outdated dependencies with known CVEs

- **Evidence:** `npm audit --omit=dev` → **29 advisories: 4 critical, 13 high, 7 moderate, 5 low** (`evidence/npm-audit-prod.json`). Installed: `ejs 3.1.6`, `elliptic 6.5.4`, `express 4.17.1`, `body-parser 1.19.0`, `nodemailer 6.6.0`, `mysql 2.18.1`, `express-session 1.17.1`, `express-mysql-session 3.0.3`.
- **Impact (assessed, not uniform):** Most high-severity items are DoS/ReDoS (`ansi-regex`, `brace-expansion`, `body-parser`, `express` redirect handling). The `ejs` critical (CVE-2022-29078-class RCE) requires attacker-controlled render *option keys*; this app renders fixed local objects (e.g. `{alertMsg}`), so the RCE path is **not reachable as written** — but the version is still vulnerable and must not be relied on. `elliptic`/`@ethersproject/signing-key` are signature-malleability issues in the web3 stack. Realistic current risk is **Medium** (hygiene + DoS exposure), with upside risk if render inputs ever become user-keyed.
- **Remediation:** `npm audit fix` / upgrade: `ejs ≥ 3.1.10`, `express ≥ 4.21`, `body-parser ≥ 1.20.3`, `nodemailer ≥ 6.9.9`, migrate `mysql`→`mysql2`, update web3/elliptic. Add `npm audit` to CI.

### F-3 (Low) — `node_modules` served over HTTP by the dev server

- **Evidence:** `GET /node_modules/express/package.json` → **200**; `GET /node_modules/mysql/package.json` → **200**. From `bs-config.js` `routes: { "/node_modules": "node_modules" }`.
- **Impact:** Anyone who can reach the server can enumerate the full dependency tree and exact versions (fingerprinting for targeted exploits), and read any file under `node_modules`. Combined with F-1 (LAN exposure) and F-2 (known CVEs), this hands an attacker a precise target list.
- **Remediation (partly applied):** `protectStatic` now 404s `/node_modules` — effective whenever the Express app is served directly (the production path). **Caveat:** lite-server/BrowserSync serves `/node_modules` as a built-in that `bs-config` cannot disable (verified), so under `npm run dev` it remains reachable; do not expose the dev server on a reachable interface, and serve the app directly / behind a reverse proxy for anything beyond local dev. See `SECURITY-HARDENING.md`.

### F-4 (Low) — Session cookie `Secure` flag not set

- **Evidence:** `Set-Cookie: namvoting.sid=…; Path=/; HttpOnly; SameSite=Strict` — no `Secure`. Gated on `COOKIE_SECURE` (`lib/session.js`), which is unset.
- **Impact:** Correct for local HTTP, but if deployed over HTTPS without `COOKIE_SECURE=true`, the session cookie could be sent over HTTP and intercepted.
- **Remediation:** Set `COOKIE_SECURE=true` in every TLS deployment; serve exclusively over HTTPS.

### F-5 (Low / Informational) — Transport is cleartext HTTP

- **Evidence:** Wireshark `security_audit` → 1 medium: unencrypted HTTP to `localhost:3000`, `127.0.0.1:7545`. Passwords, session cookies, and OTP codes traverse plain HTTP (on loopback here).
- **Impact:** None on loopback; on any real network this exposes credentials and sessions.
- **Remediation:** Terminate TLS in front of the app in all non-local deployments; pair with `Secure` cookies (F-4) and HSTS served only over HTTPS (I-1).

### F-6 (Low) — Admin logins via `/login` are not audited

- **Evidence:** `routes/admin_login.js` records `audit.record(reg_id, 'admin_login')` on success, but `routes/login-route.js` (the general `/login`) records nothing. An admin account also authenticates through `/login` (it is not restricted to voters) and receives a full admin session (`role=admin`), yet no audit row is written. Confirmed in the `audit_log`: admin logins performed via `/login` during testing produced **zero** rows, while a pre-existing admin using `/adlogin` produced `admin_login` entries.
- **Impact:** The audit trail for privileged access is incomplete — an administrator can obtain an admin session via `/login` with no record, undermining accountability and incident investigation.
- **Remediation:** Record a login audit event whenever the resolved `role === 'admin'`, regardless of endpoint — ideally in `sessions.startSession` or a shared post-login step so the endpoint choice can't bypass it.

### Informational observations

- **I-1 — HSTS over HTTP:** `Strict-Transport-Security` is emitted on plain-HTTP responses; browsers ignore it. Ensure production serves it on HTTPS only. (Prior O-2.)
- **I-2 — Registration enumeration:** `POST /register` returns "An account with this email address or ID number already exists," which allows checking whether an email/ID is registered. This is largely inherent to signup UX (login is enumeration-resistant). Consider a uniform "check your email to continue" response if enumeration is a concern.
- **I-3 — Minimal CSP on Express default 404/error:** unmatched routes return `Content-Security-Policy: default-src 'self'` only, versus the full policy elsewhere. The path is HTML-escaped (no reflected XSS), so low impact; consider a catch-all handler so every response carries the full policy.
- **I-4 — Build artifact drift:** `build/contracts/NamVoting.json` contained bytecode/ABI for a different (Semaphore/nullifier) contract than `contracts/NamVoting.sol`; a direct redeploy of the stale artifact failed on constructor arity. `npm run migrate` (recompiling from source) resolves it. Keep `build/` out of version control or regenerate on deploy.
- **I-5 — Registrar key / Ganache mnemonic mismatch:** see Limitations. On-chain registration cannot succeed until `REGISTRAR_PRIVATE_KEY` (and the granted `REGISTRAR_ROLE`) match an account of the running Ganache. This is a setup issue but will present to users as registrations failing with "Nothing was saved."

## Controls verified effective (no gap found)

- **Authentication:** login enumeration-resistant (identical message + ~0.35s timing via `DUMMY_HASH`); bcrypt cost 12; legacy-MD5 upgrade-on-login.
- **Session:** id **regenerated** at login (anti-fixation); logout **destroys** the server-side session (old cookie → `loggedIn:false`); `HttpOnly; SameSite=Strict`; 30-min rolling idle; MySQL-backed.
- **CSRF:** synchronizer token on every POST/PUT/PATCH/DELETE; missing/invalid → 403 (timing-safe compare).
- **Rate limiting:** per-IP 5/min on `/login`,`/adlogin`,`/register`,`/registerdata`,`/otpverify` (429 observed at the 6th `/login`); per-account lockout 10/15min.
- **Authorization:** admin endpoints → 403 for voters, 302→`/adlogin` unauth; voter pages → 302→`/login` unauth; **`protectStatic` canonicalization blocked the entire bypass battery** (case folding, trailing dot/space, `%2e`, `./`, `../`, `%2e%2e`, `::$DATA`, trailing slash, null byte); `.ejs`/`/views/` all 404.
- **Injection:** parameterized SQL — boolean and time-based payloads on `/login`,`/adlogin` returned "wrong" with flat timing; no XSS — EJS auto-escaping, `templates.js` `escapeHtml` on all candidate fields (SEC-8), `shell.js` uses `esc()`/`textContent` and never renders `firstName` as HTML.
- **OTP:** HMAC-SHA256 peppered, 5-min TTL, 5 attempts, single-use, atomic attempt counter; code delivered only to the account owner's own email.
- **Business logic:** session-binding (can't register a wallet to another ID), underage block, invalid-wallet rejection, results hidden until `done`, audit recount from on-chain events.
- **Contract (`NamVoting.sol`):** OpenZeppelin AccessControl; one-way phases; `vote()` enforces registered + not-voted + valid contestant; tallies hidden until `done`; no voter↔choice linkage (vote privacy).
- **Headers:** strong CSP (`default-src 'self'`, `script-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`, `base-uri/form-action 'self'`), COOP/CORP same-origin, `Referrer-Policy: no-referrer`, `nosniff`, `X-XSS-Protection: 0`; no `Server`/`X-Powered-By` leak; TRACE/TRACK disabled.

## On-chain business-logic testing (extended coverage)

A fresh `NamVoting` instance was deployed to the local Ganache and the full election lifecycle was driven directly via web3 (bypassing the registrar-key mismatch, I-5, and MetaMask). **28 / 28 checks passed:**

- **Access control:** non-admin `addContestant`, `voterRegisteration`, and `changeState` all revert.
- **Phase enforcement:** `vote()` reverts in `reg`; `results()` reverts before `done`; `addContestant`/`voterRegisteration` revert after `reg`.
- **One-way phases:** skipping (`reg`→`done`) and reversing (`voting`→`reg`) revert (`InvalidPhaseChange`).
- **Registration:** double-registration reverts (`AlreadyRegistered`).
- **Voting integrity:** unregistered → `NotRegistered`; contestant id `0`/`99` → `InvalidContestant`; a second vote by the same account → `AlreadyVoted`; vote after `done` → `WrongPhase`.
- **Vote privacy:** `VoteCast` exposes only `contestantId` (no voter field); the `voters` mapping exposes only `isRegistered`/`hasVoted`, never the choice — no voter↔vote linkage on-chain.
- **Results non-disclosure:** `contestants().voteCount` is `0` during `reg` and `voting`; the true tally (`[1,1]`) is returned only after `done`.

This upgrades use cases 7–9 from source-review to **verified on-chain**. Caveats: the exact custom-error names were not decoded from revert data (but each prohibited action was constructed so its intended guard is the only possible revert cause), and the **browser/MetaMask UI path** plus the **app's server-mediated chain write** (blocked by I-5) were still not exercised end-to-end.

## Capture-analysis observations

- **File:** `evidence/captures/pentest-main-20261129-033033.pcapng` (loopback; `tcp port 3000 or 7545 or 2525`); summary in `evidence/capture-summary.txt`.
- **Scope integrity:** a single IPv4 conversation, `127.0.0.1 ↔ 127.0.0.1`. **No external hosts, no egress.** `netstat` showed no external established sockets on app ports. Mail stayed on the loopback sink.
- **Status distribution (321 req/resp):** 200×251, 302×28 (auth redirects), 404×23, 403×9 (authz/CSRF enforcement), 429×6 (rate limiting), 503×3 (fail-closed chain), 400×1 — the control behaviours are visible on the wire.
- **Only wire finding:** cleartext HTTP (F-5). No DNS/TLS anomalies, retransmission storms, or unexpected destinations.

## False-positive / unverified

- `npm audit` critical count (F-2) overstates practical risk: the `ejs` RCE path is not reachable given fixed render locals; several highs are DoS/ReDoS. Numbers are reported as-is; impact is reasoned per package.
- Wallet-reuse and double-registration DB guards, and on-chain vote integrity, are **source-verified** but not exploited end-to-end (chain write blocked by I-5). No evidence suggests they are weak; they are simply not demonstrated here.
- `503` on results/audit during parts of testing reflects chain unavailability, not an application flaw.

## Environment changes made during testing (to reset)

- **Test accounts** created in MySQL: `pvoterA@test.local`, `pvoterB@test.local`, `admin1@test.local` (admin), `minor@test.local`, `xsstest@test.local`. Reset with `npm run db:reset-test` or delete these rows.
- **`truffle`** installed locally with `--no-save` (not added to `package.json`).
- **Contract redeployed** via `npm run migrate` (regenerated `build/contracts/NamVoting.json`); on local Ganache the server's registrar address was granted `REGISTRAR_ROLE` and funded (local chain only).
- **Running processes** started for testing: the app (mail → loopback sink), the SMTP sink, and the (now-stopped) capture. Restart the app normally when finished.

## Recommended next steps

1. **Bind services to loopback** (app, BrowserSync, MySQL) and firewall the host (F-1).
2. **Patch dependencies** and add `npm audit` to CI (F-2).
3. **Remove the `/node_modules` HTTP route**; serve only required client assets (F-3).
4. For any shared/production deploy: **enforce HTTPS**, set `COOKIE_SECURE=true`, and serve HSTS over HTTPS only (F-4, F-5, I-1).
5. **Fix the registrar-key / Ganache alignment** and remove stale `build/` artifacts so voter registration completes (I-4, I-5).
6. Re-run this assessment after the above, and complete the on-chain voting path (double-vote, vote privacy, phase transitions) end-to-end once the registrar alignment is fixed.
