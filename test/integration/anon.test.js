// ANON-1 to ANON-5 against a real Ganache, through lib/chain: a voter key
// joins the group, the browser module makes a proof, the relayer sends it, and
// the audit shows the vote with its nullifier and no voter address.
//
// Needs Ganache UI on GANACHE_RPC and `npm run migrate` (for Semaphore).
// Deploys its own NamVoting, and uses fresh funded accounts as registrar and
// relayer, so it needs no keys in .env and leaves the migrated election alone.
var fs = require('fs');
var os = require('os');
var path = require('path');
var expect = require('chai').expect;

require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });
if (!globalThis.crypto) globalThis.crypto = require('crypto').webcrypto;

var RPC = process.env.GANACHE_RPC || 'http://127.0.0.1:7545';
var ROOT = path.join(__dirname, '..', '..');
var ASSETS = path.join(ROOT, 'src', 'assets', 'semaphore');
var ARTIFACTS = { wasm: path.join(ASSETS, 'semaphore-10.wasm'), zkey: path.join(ASSETS, 'semaphore-10.zkey') };

async function ganacheUp() {
  try {
    var res = await fetch(RPC, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'net_version', params: [] }),
      signal: AbortSignal.timeout(3000)
    });
    return res.ok;
  } catch (err) {
    return false;
  }
}

describe('ANON lib/chain against Ganache', function () {
  this.timeout(120000);
  var Web3 = require('web3').Web3;
  var web3;
  var admin;
  var voting;
  var chain;
  var relayer;
  var tmpArtifact;
  var VotingKey = require('../../lib/browser/voting-key');
  var keys = [VotingKey.create(), VotingKey.create()];

  async function funded() {
    var acct = web3.eth.accounts.create();
    await web3.eth.sendTransaction({ from: admin, to: acct.address, value: web3.utils.toWei('1', 'ether') });
    return acct;
  }

  before(async function () {
    if (!(await ganacheUp())) {
      console.log('    (skipped: Ganache is not reachable on ' + RPC + ')');
      return this.skip();
    }
    web3 = new Web3(RPC);
    admin = (await web3.eth.getAccounts())[0];
    var net = String(await web3.eth.net.getId());
    var NV = JSON.parse(fs.readFileSync(path.join(ROOT, 'build', 'contracts', 'NamVoting.json'), 'utf8'));
    var SEM = JSON.parse(fs.readFileSync(path.join(ROOT, 'build', 'contracts', 'Semaphore.json'), 'utf8'));
    if (!SEM.networks[net]) {
      console.log('    (skipped: Semaphore is not migrated on this chain)');
      return this.skip();
    }
    voting = await new web3.eth.Contract(NV.abi).deploy({ data: NV.bytecode, arguments: [SEM.networks[net].address] })
      .send({ from: admin, gas: 3000000 });
    var registrar = await funded();
    relayer = await funded();
    await voting.methods.grantRole(await voting.methods.REGISTRAR_ROLE().call(), registrar.address).send({ from: admin });

    tmpArtifact = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'namvoting-')), 'NamVoting.json');
    var networks = {};
    networks[net] = { address: voting.options.address };
    fs.writeFileSync(tmpArtifact, JSON.stringify({ abi: NV.abi, networks: networks }));
    chain = require('../../lib/chain').create({
      rpcUrl: RPC, artifactFile: tmpArtifact, registrarKey: registrar.privateKey, relayerKey: relayer.privateKey
    });

    var m = voting.methods;
    await m.addContestant('Alice', 'A', 40, 'MSc').send({ from: admin, gas: 300000 });
    await m.addContestant('Bob', 'B', 50, 'PhD').send({ from: admin, gas: 300000 });
  });

  after(function () {
    if (tmpArtifact) fs.rmSync(path.dirname(tmpArtifact), { recursive: true, force: true });
  });

  it('addVoter adds each commitment; adding one twice is reported, not thrown', async function () {
    for (var i = 0; i < keys.length; i++) {
      expect((await chain.addVoter(keys[i].commitment)).txHash).to.match(/^0x[0-9a-f]{64}$/);
    }
    expect(await chain.addVoter(keys[0].commitment)).to.deep.equal({ txHash: null, alreadyAdded: true });
  });

  it('group() lists the members in order, with the election id', async function () {
    var g = await chain.group();
    expect(g.members).to.deep.equal(keys.map(function (k) { return k.commitment; }));
    expect(g.electionId).to.equal(BigInt(voting.options.address).toString());
    expect(g.phase).to.equal(0);
  });

  it('a member\'s proof is relayed; the vote tx comes from the relayer; a replay is refused', async function () {
    await voting.methods.changeState(1).send({ from: admin });
    var g = await chain.group();
    var proof = await VotingKey.prove(keys[1].identity, g.members, 2, g.electionId, ARTIFACTS);
    var r = await chain.castVote(proof);
    expect(r.nullifier).to.equal(proof.nullifier);
    var tx = await web3.eth.getTransaction(r.txHash);
    expect(tx.from.toLowerCase()).to.equal(relayer.address.toLowerCase());

    var again = await chain.castVote(proof).catch(function (e) { return e; });
    expect(again.name).to.equal('VoteRejectedError');
    expect(again.reason).to.equal('already-voted');
  });

  it('a key outside the group is refused before anything is sent', async function () {
    var outsider = VotingKey.create();
    var g = await chain.group();
    var proof = await VotingKey.prove(outsider.identity, g.members.concat([outsider.commitment]), 1, g.electionId, ARTIFACTS);
    var before = await web3.eth.getTransactionCount(relayer.address);
    var err = await chain.castVote(proof).catch(function (e) { return e; });
    expect(err.reason).to.equal('not-a-voter');
    expect(await web3.eth.getTransactionCount(relayer.address)).to.equal(before);
  });

  it('the audit shows the vote and its nullifier (as a full string), and no address', async function () {
    var audit = await chain.audit();
    var votes = audit.events.filter(function (e) { return e.event === 'VoteCast'; });
    expect(votes).to.have.length(1);
    expect(votes[0].args.contestantId).to.equal(2);
    expect(votes[0].args.nullifier).to.be.a('string').and.to.match(/^[0-9]{20,}$/);
    expect(JSON.stringify(votes[0].args)).not.to.match(/0x[0-9a-fA-F]{40}/);
    expect(audit.events.filter(function (e) { return e.event === 'VoterAdded'; })).to.have.length(2);
  });
});
