# NamVoting

A blockchain e-voting prototype: a Solidity contract on a local Ganache chain,
an Express server (inside lite-server) with EJS and static pages, MySQL for voter
records, MetaMask for signing, and email OTPs through Nodemailer.

The upgrade plan is in [REQUIREMENTS.md](REQUIREMENTS.md), the decisions that
change it are in [docs/decisions.md](docs/decisions.md), and progress is in
[CHANGELOG.md](CHANGELOG.md).

## Project layout

| Path | What it holds |
|---|---|
| `contracts/`, `migrations/` | Solidity contracts and Truffle deploy scripts |
| `server.js`, `bs-config.js`, `database.js` | Express app, lite-server config, MySQL pool |
| `routes/`, `middleware/`, `lib/` | Express routes, auth/CSRF/limit middleware, shared server code (`lib/browser/` is bundled for the browser) |
| `src/` | Static pages, `src/views/*.ejs` templates, CSS, browser JS and Semaphore assets |
| `db/` | SQL baseline and numbered migrations (`blockchainvoting.sql` at the root is the original import) |
| `scripts/` | DB, admin and mail helpers, `get-proof.js`, and the `e2e/` and `thesis/` test-run scripts |
| `test/` | `api/` (mocha), `contracts/` (truffle), `integration/` |
| `docs/` | Decisions, plans, [tools list](docs/TOOLS.txt), [security reports](docs/security/), UI screenshots |
| `evidence/` | Captures, test-run logs, screenshots and reports |

## Requirements (Windows)

| Tool | Version | Notes |
|---|---|---|
| Node.js | 18 LTS | Truffle supports Node 14–18. Install through [nvm-windows](https://github.com/coreybutler/nvm-windows): `nvm install 18` then `nvm use 18` |
| Truffle | 5.11.x | `npm install -g truffle@5.11.5` |
| Ganache UI | 2.7.1 | RPC on `127.0.0.1:7545` |
| XAMPP | any recent | Only MySQL/MariaDB is used |
| MetaMask | latest | Browser extension |
| Git | any | |

The full list of tools, packages, ports and `.env` settings is in
[docs/TOOLS.txt](docs/TOOLS.txt).

Redis is **not** used. Sessions, OTPs and other short-lived state live in MySQL
(see [D-001](docs/decisions.md)).

> **Security:** install MetaMask **only** from <https://metamask.io>. Fake
> MetaMask extensions are a known way to steal keys.

## 1. Get the code and install packages

```powershell
git clone <repo-url> namvoting
cd namvoting
npm install
```

## 2. Database (XAMPP)

1. Start **MySQL** in the XAMPP Control Panel.
2. Start **Apache** too, then open phpMyAdmin (<http://localhost/phpmyadmin>;
   it is not served while Apache is stopped, even if MySQL is running on port
   3306). Create a database called
   `blockchainvoting`, open it, and use **Import** to load `blockchainvoting.sql`.
3. Apply the schema migrations in `db/migrations/` (safe to run again; it only
   applies new files):

```powershell
npm run db:migrate
```

## 3. Configuration (`.env`)

```powershell
Copy-Item .env.example .env
```

Then edit `.env`:

- `SESSION_SECRET` and `OTP_PEPPER`: long random strings. Generate each with
  `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
- `SMTP_*` and `MAIL_FROM`: the account that sends OTP emails. For Gmail, turn on
  2-step verification and create an **app password**; never use the real account
  password.
- `DB_ADMIN_USER` / `DB_ADMIN_PASS`: an account that can create users and change
  the schema. On a stock XAMPP install that is `root` with an empty password.
- `DB_USER` / `DB_PASS`: the app's own MySQL user, `namvoting_app`, with a long
  random password you choose. Then create it:

```powershell
npm run db:create-user
```

The app user may only SELECT, INSERT and UPDATE in `blockchainvoting`, and
DELETE from `sessions` (SEC-12). Migrations and the test database use the admin
account. Run `db:create-user` again after changing `DB_PASS`.

- `REGISTRAR_PRIVATE_KEY` / `RELAYER_PRIVATE_KEY`: the Ganache keys the server
  signs with. The registrar puts voters and their voting keys on-chain; the
  relayer sends every vote, so voters' wallets never appear in a vote. Each key
  must belong to the account the migration gave that role: `REGISTRAR_ADDRESS`
  and `RELAYER_ADDRESS`, or Ganache accounts[1] and [2] when those are empty.
  In Ganache UI, press the key icon next to an account to copy its private key.

`.env` is ignored by git. Never commit it.

## 4. Ganache

1. Open Ganache UI and create (or open) a workspace.
2. In **Settings → Server**, check: hostname `127.0.0.1`, port `7545`,
   network ID `5777`. Ganache UI uses chain ID `1337`.
3. Deploy the contract:

```powershell
npm run migrate
```

This deploys the Poseidon hash library, the Semaphore verifier, Semaphore (the
anonymous voter group) and NamVoting, and writes their files in
`build/contracts/`; the pages load `NamVoting.json` to find the contract. Run it again whenever you restart Ganache with a fresh chain or change
the contract.

## 5. MetaMask

1. **Add the network:** MetaMask → network menu → *Add network* → *Add a network
   manually*:
   - Network name: `Ganache`
   - RPC URL: `http://127.0.0.1:7545`
   - Chain ID: `1337`
   - Currency symbol: `ETH`
2. **Import accounts:** in Ganache, click the key icon next to an account, copy
   its private key, then in MetaMask choose *Import account* and paste it.
   - The **first** Ganache account deployed the contract and is the admin; use it
     on the admin pages.
   - Import one or more other accounts to act as voters.
3. After restarting Ganache, MetaMask may show nonce errors. Fix them with
   *Settings → Advanced → Clear activity tab data* for each imported account.

Only ever import Ganache test keys into this MetaMask network. Never use a
wallet that holds real funds.

## 6. Run

```powershell
npm run dev
```

The app runs on <http://localhost:3000>. If something else is already using port
3000, lite-server moves to the next free port (3001, 3002, …) and prints which one.

Main pages: `/register` (sign up), `/login`, `/form` (voter registration with
email OTP), `/userInfo`, `/voting`, `/result`; admin: `/adlogin`,
`/addCandidate`, `/changePhase`, `/candidateDetails`, `/table_view`.

## Using the app

**Voters** follow the steps shown on their dashboard:

1. **Account:** create an account at `/register` and sign in at `/login`.
2. **Verify wallet** (during Registration): on Voter registration, enter your
   ID number, press **Use my MetaMask wallet**, then type the code we email you
   and choose a passphrase. Your browser creates your **voting key**, locked with
   that passphrase; only its public part (the commitment) is sent, and the
   server adds it to the election's anonymous voter group. **Download the
   backup** it offers: nobody can recover a lost key.
3. **Vote** (once voting is open): choose a candidate, enter your passphrase
   (and choose the backup file if this browser doesn't have your key), press
   **Review my vote**, then **Cast vote**. Your browser makes a zero-knowledge
   proof that you are in the voter group (a few seconds) and the server's
   relayer sends it; MetaMask doesn't sign the vote. Keep the receipt number:
   the audit page highlights your vote in the same browser.
4. **Results** appear when voting closes; anyone signed in can re-count on
   **Audit** (`/audit`).

**Election staff** sign in at `/adlogin` and use, in order: **Add candidate**,
**Dashboard** (the candidate list), **Voters**, and **Election phase** (Open
voting, then Close voting; each needs the word OPEN or CLOSE typed to confirm,
and can't be undone). **Audit** is in their menu too.

The **Voters** page (`/table_view`) has two tables. **Registered wallets** lists
the wallets in the database and checks each one against the contract. **All
users** lists every account on the system (name, email, ID number, role,
registered or not, wallet address), including people who have not registered to
vote. It never shows password hashes. Both tables show personal data, so only
admins can open the page.

**MetaMask messages** appear in the panel at the top of each page: install
MetaMask, connect, switch to the election network (a button adds Ganache, chain
1337, for you), or switch to the account you registered. Contract errors such as
"Voting is closed." show in the same place.

## Tests

```powershell
npm run test:api         # mocha + supertest; needs MySQL, not Ganache
npm run test:contracts   # truffle test against Ganache on 7545
```

`truffle test` deploys fresh copies of the contracts to the running Ganache
workspace each time. It doesn't change `build/contracts`.

## npm scripts

| Script | What it does |
|---|---|
| `npm run dev` / `npm start` | Start the web server (lite-server + Express) |
| `npm run migrate` | `truffle migrate --reset` to Ganache |
| `npm run build:anon` | Rebuild `src/js/semaphore.bundle.js` (voting key and proofs) from `lib/browser/voting-key.js` |
| `npm run test:contracts` | Contract tests |
| `npm run db:migrate` | Apply `db/migrations/*.sql` in order |
| `npm run db:create-user` | Create or update the least-privilege app user from `.env` |
| `npm run test:api` | API tests against `blockchainvoting_test` (rebuilt each run; needs working `DB_ADMIN_*` credentials) |
| `npm run test:integration` | Integration tests in `test/integration` |
| `npm run coverage` | Contract coverage (`truffle run coverage`) |
| `npm run db:reset-test` | Rebuild the `blockchainvoting_test` database |
| `npm run seed:admin` | Create the admin account |
| `npm run mail:test -- you@example.com` | Check the OTP email settings and send one test email (no code) |
| `npm run proof -- [tx hash]` | Re-check a vote's zero-knowledge proof from the chain (see below) |

## Proof script (`scripts/get-proof.js`)

`scripts/get-proof.js` fetches a vote's zero-knowledge proof from the chain and
re-checks it (`node scripts/get-proof.js [transaction hash]`): with the
Semaphore verifier on-chain, with Semaphore's JavaScript verifier, and against
the election's voter group and ID. With no hash it takes the latest vote. It
only reads from the chain.

**How anonymous voting works** (ANON-1 to ANON-5, `docs/anon-spike.md`,
decision D-004): NamVoting creates a Semaphore group when it is deployed and is
its only admin. After the email OTP the server adds the voter's identity
commitment to it (`addVoter`), during Registration only. `castVote(proof)`
accepts a proof that the sender holds a key in the group (scope = the election
ID, message = the candidate); its nullifier stops the same key voting twice. A
key that is not in the group can't vote, and the address-based `vote()`
always reverts.

## Troubleshooting

- **`CONNECTION ERROR: Couldn't connect to node`** from Truffle: Ganache isn't
  running on `127.0.0.1:7545`, or `GANACHE_RPC` in `.env` points somewhere else.
  (An earlier version of this error came from Ganache closing idle connections;
  `truffle-config.js` now opens a fresh connection for every request.)
- **`Missing required settings in .env`** on start: copy `.env.example` to `.env`
  and fill it in.
- **`ER_ACCESS_DENIED_ERROR` / `ECONNREFUSED` for MySQL:** start MySQL in XAMPP and
  check the `DB_*` values.
- **`Resetting blockchainvoting_test failed: Access denied for user ...admin`** when
  running `npm run test:api`: the `DB_ADMIN_USER` / `DB_ADMIN_PASS` values in
  `.env` don't match a MySQL account that can create databases. Fix them (on stock
  XAMPP: `root` with an empty password) or recreate the account.
- **`http://localhost/phpmyadmin` does not load:** Apache is not running. Start it
  in the XAMPP Control Panel (if port 80 is taken, change Apache's port and use it
  in the URL).
- **The app does not answer on port 3000 right after a restart:** lite-server takes
  about 10 seconds to start listening; wait and reload.
