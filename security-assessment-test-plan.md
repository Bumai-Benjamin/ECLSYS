# ECLSYS / NamVoting — Security Assessment Test Plan

> **Status: AWAITING APPROVAL.** No capture or active testing has begun. This plan is for your review and explicit sign-off. Nothing in Phases 0–8 runs until you approve.

## 1. Confirmed target & scope

| Item | Value |
|------|-------|
| **Primary target** | `http://localhost:3000` (NamVoting web app — lite-server mounts the Express app on port 3000) |
| **Blockchain RPC** | `http://127.0.0.1:7545` (Ganache) |
| **Datastore** | MySQL (XAMPP) on `127.0.0.1:3306` — session store + user/registration/audit/otp tables |
| **Mail** | SMTP for OTP delivery — **routed to a local/in-memory sink during testing (no real email egress)** |
| **Burp MCP** | `http://127.0.0.1:4444/` (burp-mcp 1.3.0), Burp proxy listener `127.0.0.1:8080` |
| **Capture** | Wireshark/tshark on Npcap loopback, filter `tcp port 3000 or tcp port 7545` |
| **Authorized roles** | Create **voter**, **admin** accounts; add **candidates** (candidate = data an admin registers, not a login role) |
| **Out of scope** | External hosts, other machines, production, any traffic beyond the loopback ports above |

**Environment:** local/disposable. DB and chain can be reset (`npm run db:reset-test`, `truffle migrate --reset`), so destructive-but-recoverable tests are safe.

## 2. Application model (from source recon)

- **Stack:** Express 4 + EJS + MySQL + `web3`/Truffle/Ganache; `helmet` CSP, `express-session` (MySQL store), `bcryptjs`, peppered HMAC OTP, `express-rate-limit`.
- **Auth:** session cookie `namvoting.sid` (httpOnly, sameSite=strict, secure gated on `COOKIE_SECURE`); `requireLogin` = `session.loggedinUser`, `requireAdmin` = `session.role==='admin'`; session **regenerated** at login (SEC-5).
- **Endpoints:**

| Method | Path | Guard | Notes |
|--------|------|-------|-------|
| GET/POST | `/register` | public | account signup; "already exists" message |
| GET/POST | `/login` | public | voter login; per-IP + account lockout |
| GET/POST | `/adlogin` | public | admin login (`adminOnly`); per-IP + lockout |
| GET | `/form` | requireLogin | voter wallet-registration form |
| POST | `/registerdata` | requireLogin | binds wallet↔ID↔session email; issues OTP |
| POST | `/otpverify` | requireLogin | verifies OTP; on-chain register then DB write |
| GET | `/dashboard`,`/userInfo`,`/voting` | requireLogin | voter pages |
| GET | `/addCandidate`,`/changePhase`,`/candidateDetails`,`/table_view` | requireAdmin | admin pages |
| GET | `/me` | public | session summary (no PII); `Cache-Control: no-store` |
| GET | `/results.json`,`/audit`,`/result` | public | totals only after phase `done` |
| GET | `/logout`,`/hello` | public | — |

- **Static protection:** `protectStatic` canonicalizes the path (decode, `\`→`/`, strip `::$DATA`, trailing dots/spaces, resolve `..`, lowercase) and gates admin/voter `.html` files, hides `/views/` and `*.ejs`.
- **Contract (`NamVoting.sol`):** OpenZeppelin AccessControl (ADMIN/REGISTRAR/RELAYER); phases `reg→voting→done` one-way; `vote()` enforces registered + not-voted + valid contestant; tallies hidden until `done`; no voter↔choice linkage (privacy SC-3/4).

## 3. Prioritized test plan

Priority: **P1** = highest value for a voting system (authz, integrity, auth), **P2** = standard web, **P3** = config/hygiene.

### Phase 0 — Prep & baseline *(needs approval to run)*
- Start app with mail → **memory/local sink**; seed admin (`npm run seed:admin`); create a voter account and a second voter (for cross-account authz tests).
- Confirm MySQL + Ganache up; migrate contract.
- **Set Burp scope to exactly `http://localhost:3000`** (advanced scope, host+port); verify `scope_check` rejects everything else.
- **Start Wireshark baseline capture** (loopback, `tcp port 3000 or tcp port 7545`); record file/interface/filter/start-time.
- Passively browse the app through Burp to seed the site map. **Objective:** clean baseline + scoped proxy. **Evidence:** site map export, baseline pcap.

### Phase 1 — Unauthenticated surface (P2)
- Enumerate endpoints; inspect security headers, CSP, cookie attributes, cache-control on `/me`/`/results.json`; error-page behavior; `/hello`; source-map/asset exposure under `/src/assets`.
- **Methods:** Burp passive + manual. **Evidence:** header captures, response pairs.

### Phase 2 — Authentication & session (P1)
- Login enumeration resistance (voter + admin; timing with DUMMY_HASH); per-IP limit (5/min) and account lockout (10/15min) behavior; session fixation (confirm id changes at login); cookie flags; logout invalidation server-side (session destroyed in store); OTP correctness (TTL 5m, 5 attempts, single-use, atomic counter, no reuse across purpose/account); password policy (len/72-byte cap); legacy-MD5 login path *(only if a legacy account is seedable — informational)*.
- **Evidence:** request/response pairs, lockout timing, session-store rows.

### Phase 3 — Authorization / access control (P1)
- Voter session → every admin endpoint (`/addCandidate`,`/changePhase`,`/candidateDetails`,`/table_view`) and admin static `.html` → expect 403/redirect.
- Unauthenticated → all protected pages.
- **`protectStatic` canonicalization bypass** (the key custom control): URL-encoded (`%2e`,`%2f`,`%5c`), double-encode, backslash paths, trailing dot/space, `::$DATA`, mixed case, `..` traversal toward `/views/*.ejs` and admin html.
- **Session-binding bypass on `/registerdata`:** attempt to attach a wallet to another user's `id_number`/email (should be blocked by `id_number AND email=session.email`).
- **Evidence:** per-vector response codes, any served protected content.

### Phase 4 — Input validation & injection (P2)
- SQLi probes on `email_address`, `password`, `id_number`, `account_address` (expect negative — parameterized — but confirm, incl. error-based/time-based).
- XSS: store script in registration fields (`first_name`, etc.), then view where rendered (`/table_view` adminVoterReg, `/audit`, `/userInfo`) → confirm EJS auto-escaping; check any `<%- %>` unescaped sinks.
- Path traversal (overlaps Phase 3), oversized inputs, header/parameter pollution, JSON vs urlencoded body handling.
- **Evidence:** payloads + rendered output, DB rows.

### Phase 5 — Business logic / election integrity (P1)
- Double registration; wallet reuse across accounts; age < 18 bypass; CSRF token reuse/cross-session; OTP race / concurrent `/registerdata`+`/otpverify`; **double voting** and **vote-before-registration** (contract-level); **phase bypass/replay** (`changeState` ordering, admin-only); **results disclosure before `done`** via `/results.json`/`/audit`/contract getters; audit recount integrity; **vote privacy** — confirm no voter↔choice linkage in DB, chain events, or captured traffic.
- **Evidence:** on-chain tx/receipts, audit page recount, pcap of vote flow.

### Phase 6 — Transport / config / dependencies (P2–P3)
- CSP effectiveness; HSTS-over-HTTP (prior O-2); CORS; cookie `secure` under `COOKIE_SECURE`; dev-server LAN exposure (prior O-3 — `External: 192.168.x:3000`, BrowserSync 3001); **Ganache 7545 bind** (loopback vs all-interfaces) and whether RPC is reachable/anonymous; MySQL 3306 exposure; secrets hygiene (`.env` not served, no keys in source maps); `npm audit` dependency review (note `md5`, `mysql@2.18`, `nodemailer@latest`).
- **Evidence:** bind/listener inspection, `npm audit` output, header captures.

### Phase 7 — Correlated capture analysis (runs throughout)
- Use Wireshark/PCAP Lens to correlate Burp activity with packets: HTTP flows, retries, 5xx, TCP resets, latency; **flag any outbound/non-loopback destination** (esp. SMTP egress or external CDN) and **halt** that activity. Confirm no vote↔voter correlation leaks on the wire.

### Phase 8 — Validation & reporting
- Classify **confirmed / likely / informational**; no finding without request/response or pcap evidence.
- Raw evidence → `evidence/` (descriptive names, secrets avoided); write up in `security-assessment-report.md` (exec summary, scope/method/tools/dates/limits, findings by severity, repro + remediation, capture observations, false-positives, next steps).

## 4. Guardrails & defaults (recommended)

- **Active scanner:** constrain to in-scope host; run both unauthenticated and authenticated (voter + admin session) passes; **throttle** request rate/concurrency; cap crawl depth/links; **exclude `/logout` and state-changing admin actions** from automated active scan (test those manually) so the scanner can't trash the election state or log itself out.
- **Mail:** memory/local sink only — **no real OTP emails sent**. This is a hard stop; any SMTP egress halts testing.
- **Burp Collaborator / OOB (SSRF):** **off by default** — it makes outbound DNS/HTTP. I'll only use it with your explicit OK, and flag it as the one intentional external interaction.
- **Capture:** loopback ports 3000/7545 only; **not** 3306/SMTP, to avoid recording DB/mail credentials.
- **Stop conditions:** any out-of-scope or outbound traffic, server instability/crash, or real email egress → stop the activity and report.

## 5. What I need from you

**Approve this plan to begin Phase 0** (account setup, scoped Burp, baseline capture), or tell me what to adjust (scope, scanner aggressiveness, Collaborator, mail handling). I'll proceed phase-by-phase and pause for your go-ahead before each active scan.
