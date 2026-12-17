// Fetches a vote's zero-knowledge proof back from the blockchain and checks it again.
//   node scripts/get-proof.js <transaction hash from the voter's receipt>
//   node scripts/get-proof.js            (no hash: the latest vote)
const path = require('path');
const { Web3 } = require('web3');
const { verifyProof } = require('@semaphore-protocol/core');
const ROOT = path.join(__dirname, '..');
const NV = require(path.join(ROOT, 'build/contracts/NamVoting.json'));
const VER = require(path.join(ROOT, 'build/contracts/SemaphoreVerifier.json'));
const hash = (x) => BigInt(Web3.utils.soliditySha3({ t: 'uint256', v: x })) >> 8n;

(async () => {
  const w = new Web3(process.env.GANACHE_RPC || 'http://127.0.0.1:7545');
  const net = String(await w.eth.net.getId());
  const voting = new w.eth.Contract(NV.abi, NV.networks[net].address);
  let txHash = process.argv[2];
  if (!txHash) {
    const ev = await voting.getPastEvents('VoteCast', { fromBlock: 0 });
    if (!ev.length) throw new Error('No votes on this contract yet.');
    txHash = ev[ev.length - 1].transactionHash;
  }
  const tx = await w.eth.getTransaction(txHash);
  if (!tx || String(tx.to).toLowerCase() !== voting.options.address.toLowerCase())
    throw new Error('That transaction is not a call to this NamVoting contract.');
  const castAbi = NV.abi.find((f) => f.name === 'castVote');
  if (tx.input.slice(0, 10) !== w.eth.abi.encodeFunctionSignature(castAbi)) throw new Error('That transaction is not a vote.');
  const p = w.eth.abi.decodeParameters(castAbi.inputs, tx.input.slice(10))[0];
  const proof = { merkleTreeDepth: Number(p.merkleTreeDepth), merkleTreeRoot: String(p.merkleTreeRoot), nullifier: String(p.nullifier),
    message: String(p.message), scope: String(p.scope), points: p.points.map(String) };

  console.log('Vote transaction :', txHash, '(block ' + tx.blockNumber + ')');
  console.log('Sent by          :', tx.from, '(the relayer, not the voter)');
  console.log('\nTHE PROOF, as stored on the blockchain');
  console.log(JSON.stringify(proof, null, 2));

  // 1. The same maths check the contract did, by calling SemaphoreVerifier directly
  // (all arguments are fixed-size, so the call data is just 13 numbers of 32 bytes in order)
  const pts = proof.points;
  const words = [...pts, proof.merkleTreeRoot, proof.nullifier, hash(proof.message), hash(proof.scope), proof.merkleTreeDepth]
    .map((x) => BigInt(x).toString(16).padStart(64, '0')).join('');
  const sel = w.eth.abi.encodeFunctionSignature('verifyProof(uint256[2],uint256[2][2],uint256[2],uint256[4],uint256)');
  const ret = await w.eth.call({ to: VER.networks[net].address, data: sel + words });
  const onChain = BigInt(ret) === 1n;
  // 2. An independent check off the blockchain, with Semaphore's own JavaScript verifier
  const offChain = await verifyProof(proof);
  // 3. Is the root the real voter list's root, and was this nullifier spent?
  const sem = new w.eth.Contract(require(path.join(ROOT, 'build/contracts/Semaphore.json')).abi, await voting.methods.semaphore().call());
  const root = String(await sem.methods.getMerkleTreeRoot(await voting.methods.groupId().call()).call());

  console.log('\nCHECKS');
  console.log('Verifier contract says the proof is valid :', onChain);
  console.log('Semaphore JS (off-chain) says it is valid  :', offChain);
  console.log('Root is the election\'s voter list root    :', root === proof.merkleTreeRoot);
  console.log('Election ID (scope) matches this contract  :', proof.scope === String(await voting.methods.electionId().call()));
  console.log('Nullifier marked as used (vote counted)    :', await voting.methods.nullifierUsed(proof.nullifier).call());
  console.log('Candidate number voted for                 :', proof.message);
  process.exit(0);
})().catch((e) => { console.error(e.message || e); process.exit(1); });
