// ANON-4 test helpers: Semaphore identities and proofs for NamVoting.castVote.
// Proofs use the app's own circuit files at depth 10 (D-004), so tests need no
// network. Each proof takes ~3 s, so tests make only the ones they need.
const path = require('path');
const { Identity, Group, generateProof } = require('@semaphore-protocol/core');

const ASSETS = path.join(__dirname, '..', '..', 'src', 'assets', 'semaphore');
const ARTIFACTS = {
  wasm: path.join(ASSETS, 'semaphore-10.wasm'),
  zkey: path.join(ASSETS, 'semaphore-10.zkey')
};
const DEPTH = 10;

function identities(n) {
  return Array.from({ length: n }, () => new Identity());
}

// A proof that `identity`, one of `members`, votes for `contestantId` in the
// election `scope`. Returned in the shape castVote takes.
async function proofFor(identity, members, contestantId, scope) {
  const group = new Group(members.map((m) => m.commitment));
  const p = await generateProof(identity, group, BigInt(contestantId), BigInt(scope), DEPTH, ARTIFACTS);
  return toArg(p);
}

function toArg(p) {
  return {
    merkleTreeDepth: String(p.merkleTreeDepth),
    merkleTreeRoot: String(p.merkleTreeRoot),
    nullifier: String(p.nullifier),
    message: String(p.message),
    scope: String(p.scope),
    points: p.points.map(String)
  };
}

module.exports = { identities, proofFor, toArg, Identity, ARTIFACTS, DEPTH };
