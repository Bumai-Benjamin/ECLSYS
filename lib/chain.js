// INT-2: the server's view of the NamVoting contract (web3 4). The server signs
// registrations with the registrar key (REGISTRAR_ROLE, granted by the
// migration) and relays anonymous votes with the relayer key (ANON-3). Every method rejects with ChainUnavailableError when Ganache is
// unreachable or the contract isn't deployed on the chain it is running now.
var Web3 = require('web3').Web3;
var contractConfig = require('../config/contract');

var ChainUnavailableError = contractConfig.ChainUnavailableError;
var PHASES = 3;
var SEMAPHORE_ARTIFACT = require('path').join(__dirname, '..', 'build', 'contracts', 'Semaphore.json');

// ANON-3: why the contract refused a vote, in words the voter can act on.
// 400 for every case: the proof, not the server, was at fault.
class VoteRejectedError extends Error {
  constructor(reason, message) {
    super(message);
    this.name = 'VoteRejectedError';
    this.reason = reason;
    this.status = 400;
  }
}

var VOTE_REVERTS = [
  ['Semaphore__YouAreUsingTheSameNullifierTwice()', 'already-voted', 'This voting key has already voted in this election.'],
  ['Semaphore__MerkleTreeRootIsNotPartOfTheGroup()', 'not-a-voter', 'This voting key is not on the list of verified voters.'],
  ['Semaphore__MerkleTreeRootIsExpired()', 'not-a-voter', 'This voting key is not on the list of verified voters.'],
  ['Semaphore__InvalidProof()', 'invalid-proof', 'The vote could not be verified. Please try again.'],
  ['Semaphore__MerkleTreeDepthIsNotSupported()', 'invalid-proof', 'The vote could not be verified. Please try again.'],
  ['WrongElection(uint256)', 'wrong-election', 'This vote was made for a different election. Reload the page and try again.'],
  ['InvalidContestant(uint256)', 'invalid-contestant', 'That candidate is not on the ballot.'],
  ['WrongPhase(uint8,uint8)', 'not-voting', 'Voting is not open.']
];

// web3 returns uint values as BigInt; the pages and JSON need plain values.
// Values too big for a JS number (nullifiers, commitments) become strings.
function plain(value) {
  if (typeof value === 'bigint') {
    return value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : value.toString();
  }
  return value;
}

function eventArgs(returnValues) {
  var args = {};
  Object.keys(returnValues || {}).forEach(function (key) {
    // web3 repeats every argument under its index ('0', '1', ...) and adds __length__
    if (/^\d+$/.test(key) || key === '__length__') return;
    args[key] = plain(returnValues[key]);
  });
  return args;
}

// Wraps an async function so calls run one at a time, in order. A failed call
// doesn't stop the ones queued behind it.
function serial(fn) {
  var tail = Promise.resolve();
  return function () {
    var args = arguments;
    var run = tail.then(function () { return fn.apply(null, args); });
    tail = run.catch(function () {});
    return run;
  };
}

// The revert data in a web3 error, wherever web3 put it
function errorText(err) {
  return JSON.stringify(err, function (k, v) { return typeof v === 'bigint' ? String(v) : v; }) + ' ' + String(err && err.message);
}

function create(options) {
  options = options || {};
  var rpcUrl = options.rpcUrl || process.env.GANACHE_RPC || 'http://127.0.0.1:7545';
  var registrarKey = options.registrarKey !== undefined ? options.registrarKey : process.env.REGISTRAR_PRIVATE_KEY;
  var relayerKey = options.relayerKey !== undefined ? options.relayerKey : process.env.RELAYER_PRIVATE_KEY;
  var artifactFile = options.artifactFile;
  var semaphoreArtifactFile = options.semaphoreArtifactFile || SEMAPHORE_ARTIFACT;
  var web3 = new Web3(rpcUrl);
  var alreadyRegisteredSelector = web3.utils.sha3('AlreadyRegistered(address)').slice(0, 10);
  var leafExistsSelector = web3.utils.sha3('LeafAlreadyExists()').slice(0, 10);
  var voteReverts = VOTE_REVERTS.map(function (r) {
    return { selector: web3.utils.sha3(r[0]).slice(0, 10).toLowerCase(), reason: r[1], message: r[2] };
  });

  // Ganache may have been restarted with a fresh chain since the last call,
  // and a stale address would fail in confusing ways, so the deployment is
  // checked again after recheckMs. Calls in between share one check (and one
  // read of the build file), so the voter table costs one check per page, not
  // one per row. A failed check is never reused.
  var recheckMs = options.recheckMs !== undefined ? options.recheckMs : 2000;
  var checked = null;
  var checkedAt = 0;
  function connect() {
    if (!checked || Date.now() - checkedAt > recheckMs) {
      var attempt = checkDeployment();
      checked = attempt;
      checkedAt = Date.now();
      attempt.then(function () { checkedAt = Date.now(); }, function () {
        if (checked === attempt) checked = null;
      });
    }
    return checked;
  }

  async function checkDeployment() {
    var artifact = contractConfig.loadArtifact(artifactFile);
    var networkId;
    var code;
    try {
      networkId = await web3.eth.net.getId();
    } catch (err) {
      throw new ChainUnavailableError(err);
    }
    var address = contractConfig.addressFor(artifact, plain(networkId));
    try {
      code = await web3.eth.getCode(address);
    } catch (err) {
      throw new ChainUnavailableError(err);
    }
    // The artifact remembers an address on a chain that has since been reset
    if (!code || code === '0x') throw new ChainUnavailableError();
    return { address: address, contract: new web3.eth.Contract(artifact.abi, address) };
  }

  function accountFor(privateKey, name) {
    if (!privateKey) {
      var err = new Error(name + ' is not set in .env');
      err.status = 503;
      throw err;
    }
    var key = String(privateKey).startsWith('0x') ? String(privateKey) : '0x' + privateKey;
    var account = web3.eth.accounts.privateKeyToAccount(key);
    if (!web3.eth.accounts.wallet.get(account.address)) web3.eth.accounts.wallet.add(account);
    return account;
  }

  function registrarAccount() { return accountFor(registrarKey, 'REGISTRAR_PRIVATE_KEY'); }
  function relayerAccount() { return accountFor(relayerKey, 'RELAYER_PRIVATE_KEY'); }

  // The Semaphore contract NamVoting uses, for the voter group's members
  async function semaphoreContract(c) {
    var artifact = contractConfig.loadArtifact(semaphoreArtifactFile);
    var address = await c.contract.methods.semaphore().call();
    return new web3.eth.Contract(artifact.abi, address);
  }

  async function isRegistered(address) {
    var c = await connect();
    var voter = await c.contract.methods.voters(address).call();
    return Boolean(voter.isRegistered);
  }

  // One at a time per account: web3 picks the nonce from the latest block, so
  // two sends racing each other could get the same nonce and one would be
  // rejected. Registrations and group additions share the registrar account.
  var asRegistrar = serial(function (task) { return task(); });
  var asRelayer = serial(function (task) { return task(); });
  function registerVoter(address) { return asRegistrar(function () { return registerVoterNow(address); }); }
  function addVoter(commitment) { return asRegistrar(function () { return addVoterNow(commitment); }); }
  function castVote(proof) { return asRelayer(function () { return castVoteNow(proof); }); }

  async function registerVoterNow(address) {
    var c = await connect();
    var from = registrarAccount().address;
    var voter = await c.contract.methods.voters(address).call();
    if (voter.isRegistered) return { txHash: null, alreadyRegistered: true };
    try {
      // web3 4.0.3: contract.send() ignores the local wallet ("sender account not
      // recognized"), but eth.sendTransaction() signs with it.
      var receipt = await web3.eth.sendTransaction({
        from: from,
        to: c.address,
        data: c.contract.methods.voterRegisteration(address).encodeABI(),
        gas: 200000
      });
      return { txHash: receipt.transactionHash };
    } catch (err) {
      // A registration that raced ours (e.g. the admin's recovery form)
      if (JSON.stringify(err, function (k, v) { return typeof v === 'bigint' ? String(v) : v; })
        .indexOf(alreadyRegisteredSelector) !== -1) {
        return { txHash: null, alreadyRegistered: true };
      }
      throw err;
    }
  }

  // ANON-1: adds an identity commitment to the voter group. The commitment is
  // not stored or logged here.
  async function addVoterNow(commitment) {
    var c = await connect();
    var from = registrarAccount().address;
    try {
      var receipt = await web3.eth.sendTransaction({
        from: from,
        to: c.address,
        data: c.contract.methods.addVoter(String(commitment)).encodeABI(),
        gas: 500000
      });
      return { txHash: receipt.transactionHash };
    } catch (err) {
      if (errorText(err).toLowerCase().indexOf(leafExistsSelector.toLowerCase()) !== -1) {
        return { txHash: null, alreadyAdded: true };
      }
      throw err;
    }
  }

  // ANON-2: what the browser needs to make a proof: the election (scope), the
  // phase, and every member of the voter group in the order they were added.
  async function group() {
    var c = await connect();
    var m = c.contract.methods;
    var groupId = String(await m.groupId().call());
    var sem = await semaphoreContract(c);
    var members = [];
    var single = await sem.getPastEvents('MemberAdded', { filter: { groupId: groupId }, fromBlock: 0, toBlock: 'latest' });
    single.forEach(function (e) {
      members.push({ index: Number(e.returnValues.index), commitment: String(e.returnValues.identityCommitment) });
    });
    var many = await sem.getPastEvents('MembersAdded', { filter: { groupId: groupId }, fromBlock: 0, toBlock: 'latest' });
    many.forEach(function (e) {
      var start = Number(e.returnValues.startIndex);
      e.returnValues.identityCommitments.forEach(function (cm, i) {
        members.push({ index: start + i, commitment: String(cm) });
      });
    });
    members.sort(function (a, b) { return a.index - b.index; });
    return {
      electionId: String(await m.electionId().call()),
      groupId: groupId,
      phase: plain(await m.state().call()),
      root: String(await sem.methods.getMerkleTreeRoot(groupId).call()),
      members: members.map(function (x) { return x.commitment; })
    };
  }

  // ANON-3: sends a voter's proof from the relayer account, so no voter
  // address is in the vote transaction. It is tried with eth_call first, so a
  // proof the contract would refuse costs no gas and gets a clear reason.
  async function castVoteNow(proof) {
    var c = await connect();
    var from = relayerAccount().address;
    var data = c.contract.methods.castVote(proof).encodeABI();
    try {
      await web3.eth.call({ from: from, to: c.address, data: data, gas: 1000000 });
    } catch (err) {
      throw rejection(err);
    }
    var receipt;
    try {
      receipt = await web3.eth.sendTransaction({ from: from, to: c.address, data: data, gas: 1000000 });
    } catch (err) {
      var r = rejection(err);
      if (r instanceof VoteRejectedError) throw r;
      throw err;
    }
    return {
      txHash: receipt.transactionHash,
      blockNumber: plain(receipt.blockNumber),
      status: plain(receipt.status),
      nullifier: String(proof.nullifier)
    };
  }

  function rejection(err) {
    var text = errorText(err).toLowerCase();
    for (var i = 0; i < voteReverts.length; i++) {
      if (text.indexOf(voteReverts[i].selector) !== -1) {
        return new VoteRejectedError(voteReverts[i].reason, voteReverts[i].message);
      }
    }
    return err;
  }

  async function audit() {
    var c = await connect();
    var m = c.contract.methods;
    var phase = plain(await m.state().call());
    var count = plain(await m.contestantsCount().call());
    var contestants = [];
    for (var id = 1; id <= count; id++) {
      var row = await m.contestants(id).call();
      contestants.push({ id: id, name: row.name, party: row.party });
    }
    var results = phase === PHASES - 1 ? (await m.results().call()).map(plain) : null;
    var events = (await c.contract.getPastEvents('allEvents', { fromBlock: 0, toBlock: 'latest' }))
      .map(function (e) {
        return { event: e.event, blockNumber: plain(e.blockNumber), args: eventArgs(e.returnValues) };
      });
    // All of them: the audit page's re-count must see every VoteCast. The page
    // trims what it displays.
    return { contractAddress: c.address, phase: phase, events: events, results: results, contestants: contestants };
  }

  return {
    registerVoter: registerVoter,
    isRegistered: isRegistered,
    addVoter: addVoter,
    group: group,
    castVote: castVote,
    audit: audit
  };
}

module.exports = {
  create: create,
  serial: serial,
  ChainUnavailableError: ChainUnavailableError,
  VoteRejectedError: VoteRejectedError
};
