# Changelog

Requirement IDs refer to [REQUIREMENTS.md](REQUIREMENTS.md). Decisions are in
[docs/decisions.md](docs/decisions.md).

## Anonymous voting with Semaphore groups (2026-12-06)

ANON-0 to ANON-5. Decision D-004; spike result in `docs/anon-spike.md`.

- **ANON-4** `NamVoting` takes the Semaphore address and creates its own voter
  group, of which it is the only admin. New: `addVoter(commitment)`
  (registrar, Registration only), `castVote(proof)`, `semaphore`, `groupId`,
  `electionId`, `voterCount()`. A proof must come from a key in the group, for
  this election (`scope`), for a real candidate; its nullifier allows one vote
  per key. `vote(id)` now always reverts `AnonymousVotingOnly()`.
  `VoteCast` carries the nullifier. `npm run migrate` also deploys
  `PoseidonT3`, `SemaphoreVerifier` and `Semaphore`.
- **ANON-1** After the OTP the browser creates the voter's key, locks it with a
  passphrase (PBKDF2 + AES-GCM) and offers a backup download. Only the
  commitment is sent; the server adds it on-chain and stores it nowhere.
- **ANON-2 / ANON-3** `/voting` makes the proof in the browser (depth 10,
  circuit files served from `/assets/semaphore/`) and posts it to the new
  `POST /api/vote`, which needs no login. The relayer (`RELAYER_PRIVATE_KEY`)
  dry-runs it, then sends it. Also new: `GET /api/group`, `GET /api/csrf`. The
  CSP allows `'wasm-unsafe-eval'` and `blob:` workers for the proof.
- **ANON-5** The receipt shows the transaction and nullifier; `/audit` lists
  nullifiers and highlights the voter's own vote in their browser.
- New dependencies: `@semaphore-protocol/contracts@4.14.5`, `esbuild@0.24.2`
  (dev). New script: `npm run build:anon`.

## Admin Dashboard and signed-in audit page (2026-11-29)

- The admin **Candidates** page is now called **Dashboard** (menu, title,
  heading). Its address is still `/candidateDetails`.
- **INT-4** `/audit` needs an account: signed-out visitors are sent to
  `/login`. **Audit** moved from the signed-out menu to the voter and admin
  menus, and the home and results pages show their audit links only to
  signed-in people. Election results stay public.

## UI audit fixes (2026-11-07)

Fixes from a UI audit of every page. 331 API tests pass; screenshots in
`docs/ui-screenshots/` now include a `-dark` set.

- Form inputs fit their columns (`box-sizing: border-box`); they overlapped
  on the two-column Create account and Add candidate forms.
- Table headers no longer break one letter per line.
- Results work without MetaMask: the new public `GET /results.json` reads the
  totals from the contract (none before voting closes). Public pages no
  longer show MetaMask warnings.
- Results name the winner (or a tie) and the number of votes cast, mark the
  winning row, and draw an empty bar track for 0%. The voter dashboard shows
  the same summary once voting closes.
- Audit page: events in plain words ("Vote cast for …") with the raw event
  under "Technical details"; full contract and wallet addresses; code text
  no longer pink (it failed contrast).
- A closed election is shown in neutral colours, not red. The Election phase
  page links to Results and no longer repeats the phase.
- Voters list numbers rows from 1 and says "Missing on blockchain".
- `/vote_area` redirects to `/voting`; the old page is gone.
- Dark colour scheme and reduced-motion support; the home image is an 800px
  WebP (50 KB, was a 149 KB PNG); skip links on the sign-in pages; 44px brand
  link; `autocomplete="sex"` on Gender.

## UI refresh (2026-11-06)

Done: **UI-1 to UI-9** (spec `docs/superpowers/specs/2026-11-05-ui-ux-refresh-design.md`).
299 API tests, 26 contract tests and 3 integration tests pass. Screenshots of
every page at 1280px and 375px are in `docs/ui-screenshots/`.

- **UI-1** `GET /me`: who is signed in, with no personal data.
- **UI-2** Step tracker: Account, Verify wallet, Vote, Results, with the reason
  a step is not open yet.
- **UI-3** MetaMask status messages and the Add candidate checks.
- **UI-4** Results sorted with share bars, ballot cards, shortened hashes, and
  the Open voting / Close voting flow.
- **UI-5** Coral stylesheet (`src/css/app.css`), one shared nav
  (`src/js/shell.js`), and all 17 pages rewritten: labels on every field, one
  heading, skip link, no inline styles, WCAG 2.1 AA contrast. `/voting` no
  longer shows the old demo's admin forms to voters.
- **UI-6** MetaMask status panel (install, connect, switch to the election
  network, wrong account, not an admin), and one transaction at a time.
- **UI-7** Connect-wallet button on `/form`, ballot with a confirmation dialog,
  progress lines and a receipt, "You have voted", and a results page that
  waits for voting to close.
- **UI-8** Admin: phase timeline with a typed OPEN / CLOSE confirmation,
  candidate checks before MetaMask opens, voter table badges, recovery tools
  folded away.
- **UI-9** A transaction that was mined but reverted is now reported ("The
  blockchain rejected the transaction. Nothing was changed.") instead of
  showing success; the bundled truffle-contract doesn't treat it as an error.
  Stacked tables on phones show their column names.

## Phase 3: Integration (2026-11-05)

Done: **INT-1 to INT-4**. 202 API tests pass (`npm run test:api`); the
contract is faked in API tests. `npm run test:integration` checks
`lib/chain.js` against Ganache and skips itself when Ganache is not running.

- **INT-2** `config/contract.js` and `lib/chain.js`: the server reads the
  contract address from the Truffle build and checks the contract is really on
  the running chain before every call. Ganache stopped, reset or not migrated
  gives "The blockchain is not available. Ask an administrator to run npm run
  migrate." instead of a crash.
- **INT-1** After the email code, the server registers the wallet on-chain
  (registrar key, `REGISTRAR_PRIVATE_KEY`) and then in the DB. A chain failure
  saves nothing and tells the voter; a DB failure after the chain succeeded is
  recorded as `chain_db_mismatch`. The admin form is now a recovery tool.
- **INT-3** The admin voter table has an "On blockchain" column (Yes,
  No ⚠ mismatch, Unknown) and lists recorded mismatches.
- **INT-4** Public `/audit` page: contract events, a re-count of votes, and a
  check against the contract totals once voting is done.

## Phase 2: Contract v2 (2026-11-03)

Done: **SC-1 to SC-8**, plus the frontend changes they need (D15, D16).
26 contract tests (`npm run test:contracts`); 100% line coverage of
`NamVoting.sol` (`npm run coverage`, D-002).

- **SC-1** OpenZeppelin 5.0.2 `AccessControl` with `ADMIN_ROLE`, `REGISTRAR_ROLE`
  and `RELAYER_ROLE`; the migration grants the registrar and relayer roles.
- **SC-2** Same function names as v1; `changeState` moves one step forward only.
- **SC-3** No storage links a voter to a choice (`Voter` has no `vote` field).
- **SC-4** Events `ContestantAdded`, `VoterRegistered`, `PhaseChanged`,
  `VoteCast(contestantId)` with no voter address.
- **SC-5** Vote counts hidden from `contestants()` until the phase is done;
  `results()` reverts before then.
- **SC-6** Custom errors: `WrongPhase`, `NotRegistered`, `AlreadyVoted`,
  `InvalidContestant`, `InvalidPhaseChange`, `AlreadyRegistered`.
- **SC-7** `voterRegisterationBatch(address[])`.
- **SC-8** Tests for every function, role, phase change and revert.
- **Frontend** `app.js` uses `eth_requestAccounts`, checks for chain ID 1337, sends
  every transaction from the connected account, reads the phase from the chain,
  and shows readable messages for reverts and cancelled MetaMask requests.
- Solidity 0.8.24 with `evmVersion: "paris"` (Ganache UI 2.7.1 has no `PUSH0`).
- SEC-9 decision recorded: a fresh CSRF token at login (D-003).

## Phase 1: Security fixes (2026-11-03)

Done: **SEC-1 to SEC-12**, with API tests for each (`npm run test:api`, 157
tests). SEC-13 is not applicable (no Redis, D-001).

- **SEC-1** `role` column; `/adlogin` admits only `role='admin'`; `npm run seed:admin`.
- **SEC-2** `requireLogin` / `requireAdmin` guards on the voter and admin pages
  and on the raw `.html` files.
- **SEC-3** bcrypt (cost 12); MD5 hashes upgraded at login; `confirm_password` dropped.
- **SEC-4** Per-request OTP: HMAC with `OTP_PEPPER`, 5-minute expiry, 5 attempts,
  single use; pending registration kept in the session (fixes D4, D7).
- **SEC-5** Sessions in MySQL; `httpOnly`, `sameSite=strict`, 30-minute idle
  timeout; new session at login, destroyed at logout.
- **SEC-6** Unique email and ID number; `Is_registered` and duplicate checks
  fixed; server-side validation.
- **SEC-7** Central error handler with a friendly page; secrets redacted from
  logs; if the OTP email can't be sent the voter is told and the code is retired.
- **SEC-8** Contract data escaped in the frontend; no inline event handlers
  (forms use `data-action`).
- **SEC-9** CSRF tokens on every POST form. The token is renewed with the session
  at login.
- **SEC-10** 5 POSTs per minute per IP on each form route; account lockout after
  10 failed logins in 15 minutes. Counters are in memory (D-001).
- **SEC-11** helmet and a CSP with `script-src 'self'`; jQuery served locally
  (3.2.1); remote and inline scripts removed.
- **SEC-12** `namvoting_app` MySQL user with SELECT/INSERT/UPDATE (and DELETE on
  `sessions`) through `npm run db:create-user`; `audit_log` table; admin logins audited.

## Phase 0: Housekeeping (2026-10-31)

Done: **HK-1, HK-2, HK-3, HK-4, HK-5, HK-6** (HK-6 closed as not applicable, see D-001).

- **HK-1** Git repository and `.gitignore` (`node_modules/`, `.env`, `build/`,
  `*.zip`, `ganache-db/`). The hard-coded Gmail credentials were removed before
  the first commit, so they aren't in the history.
- **HK-2** `dotenv` and `.env.example`; DB, session and SMTP settings come from
  `.env`; the server refuses to start without the required settings.
  *The Gmail app password that used to be in `routes/main.js` must still be
  revoked by its owner.*
- **HK-3** Package renamed to `namvoting`; broken `tsc` start script removed;
  scripts `dev`, `start`, `migrate`, `test:contracts`, `db:migrate`
  (`scripts/db-migrate.js`). `truffle-config.js` uses a fresh-connection provider
  so `truffle test` no longer fails against Ganache UI. `seed:admin` and
  `test:api` arrive with SEC-1 and the first API tests.
- **HK-4** Removed `routes/user.js`, `routes/first_page.js`,
  `src/views/first_page.ejs` and the unused `express()` apps inside route files.
- **HK-5** `README.md` with Windows setup (Node 18 through nvm-windows, XAMPP,
  Ganache, MetaMask, `.env`).
- **HK-6** Redis dropped (D-001): sessions and OTPs will live in MySQL; rate
  limits in memory. `REDIS_URL` removed.
