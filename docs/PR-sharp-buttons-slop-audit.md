Title: Anonymous voting with Semaphore zero-knowledge proofs, slop-audit fixes, merged with the card redesign

## What changed

**Anonymous voting (Semaphore, ANON-0 to ANON-6 in REQUIREMENTS.md)**
- Registration: after the OTP, the browser makes a Semaphore identity from a MetaMask signature and sends only its public identity commitment. The server adds the commitment to the election's group on-chain (`routes/main.js`, `lib/chain.js`, `NamVoting._register`).
- Voting: the browser builds a zero-knowledge proof of group membership for the chosen candidate (`src/js/app.js` `castVote`, `src/js/semaphore.bundle.js`, `src/zk/semaphore-16.wasm`). The server relays it from its relayer account, so the voter's wallet never appears on the vote (`routes/vote.js`).
- Contract: `castVote(ISemaphore.SemaphoreProof)` checks the election scope, the candidate and the nullifier, then calls `semaphore.verifyProof`. The nullifier blocks double voting. `VoteCast` logs only the candidate and the nullifier (`contracts/NamVoting.sol`).
- Deployment: the migration deploys `PoseidonT3`, `SemaphoreVerifier` and `Semaphore` before `NamVoting`. Ganache needs a block gas limit of about 30,000,000.
- Write-up in `docs/anonymity.md`. Tests in `test/contracts/zk.js` and `test/api/anon-relay.test.js`.

**Slop-audit fixes:** next-step line on the dashboard, ballot preview before voting opens, right-aligned vote numbers, readable admin dates, closed dialogs stay hidden.

**Merge of `Ben` (Benji's card redesign, SEC-5 session fix, SETUP.md)**
- Conflicts in `src/css/app.css`, `src/index.html` and `src/result.html`.
- Kept Benji's rounded card look in full, plus the functional rules from the audit: hidden closed dialogs, dark-mode table borders, ballot preview list, number alignment.
- `result.html` keeps his "Go to the audit page" button and the ballot preview.
- Removed the slop-audit tests for square corners, no shadows, the neutral nav, no gradients and the short home heading, because that look was replaced.

## For reviewers
- Re-run `truffle migrate --reset` after pulling: the contract and its constructor changed.
- Set `RELAYER_PRIVATE_KEY` / `RELAYER_ADDRESS` in `.env`, or Ganache account 2 is used.
- The redeploy starts a fresh contract, so voters register again (each now with an identity commitment).

## Testing
- `npm run test:api`: 386 passing.
- Contract tests (`truffle test`) were not run after the merge, because they need Ganache. The merge changed no contract files.
- Not yet checked in a browser after the merge.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
