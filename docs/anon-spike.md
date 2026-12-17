# ANON-0: Semaphore on Ganache spike

Run on 2026-12-06 against Ganache UI on `127.0.0.1:7545` (network 5777).

## Result

**Works.** The Semaphore contracts compile with Truffle 5.11.5, solc 0.8.24 and
`evmVersion: "paris"`, deploy on Ganache with its default block gas limit
(6,721,975; the 30,000,000 the plan allowed for was not needed), and verify a
proof generated in Node. ANON-1 to ANON-5 go ahead; the ANON-6 fallback is not
needed.

Checked in the spike: a group of 3 identities added through `NamVoting.addVoter`;
a proof for contestant 2 accepted by `castVote`; the same proof sent again
rejected (nullifier reused); a proof from an identity outside the group rejected.

## Versions

| Package | Version |
|---|---|
| `@semaphore-protocol/contracts` | 4.14.5 |
| `@semaphore-protocol/core` (identity, group, proof) | 4.14.5 |
| `@zk-kit/lean-imt.sol` | 2.0.1 |
| `poseidon-solidity` | 0.0.5 |
| `snarkjs` | 0.7.5 |
| Circuit files (`semaphore-10.wasm`, `.zkey`) | 4.13.0 |
| Truffle / solc / Node | 5.11.5 / 0.8.24 / 18.20.4 |

## Gas

| Step | Gas |
|---|---|
| Deploy `PoseidonT3` (library) | 3,692,316 |
| Deploy `SemaphoreVerifier` | 3,720,276 |
| Deploy `Semaphore` | 1,840,088 |
| Deploy `NamVoting` (creates the group) | 1,566,340 |
| `addVoter` (1st, 2nd, 3rd member) | 104,796 / 166,306 / 154,469 |
| `castVote` (proof at depth 10) | 316,796 |

## Timings

Proof generation in Node 18 at depth 10: 3.9 s for the first proof (loads the
circuit), 2.7 s after that. The circuit files are 1.8 MB (wasm) and 2.4 MB (zkey).

## Problems hit

- `snarkjs` leaves worker threads running after a proof, so a Node script
  doesn't exit by itself; end it with `process.exit()`.
- `@semaphore-protocol/proof` downloads the circuit files from
  snark-artifacts.pse.dev on first use. The app serves its own copy instead
  (D-004), so voting doesn't depend on that site or tell it who is voting.
- No PUSH0 problems: all contracts target `paris`.

## Recommendation

Build ANON-1 to ANON-5 on Semaphore 4.14.5, with every proof at depth 10.
