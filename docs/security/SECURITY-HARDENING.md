# Security hardening — ECLSYS / NamVoting

Follow-up to `security-assessment-report.md`. Items marked **[applied]** were changed
in the repo during the assessment follow-up; items marked **[action needed]** are
system-level changes you should make yourself (they affect your machine or deployment,
not just this project).

## [partially applied] F-3 — `/node_modules` over HTTP
- **[applied]** The explicit `/node_modules` route was removed from `bs-config.js`,
  and `middleware/auth.js` (`protectStatic`) now returns 404 for any `/node_modules`
  request. This closes the exposure **whenever the Express app is served directly**
  (e.g. in production behind a reverse proxy using `server.js`) — the path that matters.
- **[limitation]** `lite-server`/BrowserSync serves `/node_modules` as a **built-in**
  that mounts ahead of middleware and cannot be disabled via `bs-config` (verified:
  overriding the route still served the real files). So while you run the app via
  `npm run dev` (lite-server), `/node_modules/*` remains reachable.
- **[action needed]** Do not expose the lite-server dev server on any reachable
  interface (see F-1). For anything beyond a single dev machine, serve the Express
  app directly / behind a reverse proxy (not lite-server); the app guard then applies
  and `node_modules` is never served. No page references `/node_modules` (web3 is
  vendored in `src/js`), so removing it breaks nothing.

## [applied] F-4 — session cookie `Secure` flag documented
`.env.example` now includes `COOKIE_SECURE`. **Set `COOKIE_SECURE=true` in your real
`.env` whenever the app is served over HTTPS** (the code already honours it in
`lib/session.js`). Leave `false` only for local plain-HTTP development.

## [applied] F-2 — dependency patch (safe range)
`npm audit fix` was run (non-breaking, semver-compatible upgrades). Re-run
`npm audit` to see what remains. Some advisories need **major** upgrades or a library
swap and were **not** auto-applied because they can break behaviour:
- **`mysql` → `mysql2`.** The `mysql` package is unmaintained. `mysql2` is a
  mostly drop-in replacement (`require('mysql2')`, same pool API) and is actively
  patched. Migrate `database.js`, `lib/session.js` store, and scripts, then test.
- Anything still flagged after `npm audit fix` may need `npm audit fix --force`
  (review each major bump — e.g. `web3`, `ejs`) and a full `npm test` run.
Add `npm audit --omit=dev` to CI so regressions are caught.

## [action needed] F-1 — bind network services to loopback
These are host/system changes; make them yourself.

**MySQL (most important).** It currently listens on `0.0.0.0:3306` (reachable from
the LAN). In XAMPP, edit `mysql\bin\my.ini`, under `[mysqld]` add/alter:
```
bind-address=127.0.0.1
```
Then restart MySQL in the XAMPP Control Panel. (Only do this if nothing else on your
network needs to reach this MySQL — it affects every database on this server, not just
ECLSYS.)

**Dev server (lite-server / BrowserSync).** BrowserSync listens on all interfaces and
has no clean bind-address option, so:
- Do not run `npm run dev` on an untrusted/shared network.
- For anything beyond a single developer's machine, do not expose lite-server. Run the
  app behind a reverse proxy (nginx/Caddy) that terminates TLS and binds the app to
  `127.0.0.1`; the Express app in `server.js` is mountable for this.
- Keep the host firewall closed to inbound 3000/3001/3306 except from where you need it.

## [action needed] F-5 / I-1 — TLS in front of the app
Serve the app over HTTPS in any non-local deployment (reverse proxy with a certificate).
Then: set `COOKIE_SECURE=true`, and keep HSTS (already emitted) — it only takes effect
over HTTPS, which is the intended behaviour.

## [action needed] I-5 — registrar key / Ganache alignment
On-chain voter registration fails ("sender account not recognized" / "Nothing was
saved") because `.env` `REGISTRAR_PRIVATE_KEY` is from a different mnemonic than your
running Ganache workspace. Fix one of:
- Set `REGISTRAR_PRIVATE_KEY` (and `RELAYER_PRIVATE_KEY`) to private keys of **your
  Ganache workspace's** accounts (copy them from the Ganache UI), then `npm run migrate`
  so the migration grants `REGISTRAR_ROLE`/`RELAYER_ROLE` to the matching addresses; or
- Set `REGISTRAR_ADDRESS`/`RELAYER_ADDRESS` to the addresses that own those keys before
  migrating.
After this, re-test the full OTP → on-chain registration path.

## [action needed] I-4 — stale build artifacts
`build/contracts/` held artifacts for a different (Semaphore) contract than
`contracts/NamVoting.sol`. `npm run migrate` regenerates them from source. Consider
git-ignoring `build/` (regenerate on deploy) so source and artifacts can't drift.

## Nice-to-have
- **I-3:** add a catch-all 404/error handler so every response carries the full CSP
  (the Express default 404 emits only `default-src 'self'`).
- **I-2:** if registration-time account enumeration matters, return a uniform
  "check your email to continue" response instead of "an account already exists".
