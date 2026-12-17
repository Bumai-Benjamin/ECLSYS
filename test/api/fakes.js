// In-memory stand-in for lib/chain (INT-2), so API tests don't need Ganache.
// fakeChain({ unavailable: true }) fails every call like a stopped Ganache;
// any other key replaces the method of that name.
var crypto = require('crypto');
var ChainUnavailableError = require('../../config/contract').ChainUnavailableError;
var VoteRejectedError = require('../../lib/chain').VoteRejectedError;

function fakeChain(overrides) {
  overrides = overrides || {};
  var registered = {};
  var state = {
    contractAddress: '0x' + 'f'.repeat(40),
    phase: 0,
    events: [],
    results: null,
    contestants: []
  };
  var calls = { registerVoter: [], isRegistered: [], addVoter: [], castVote: [], audit: 0 };
  var members = [];
  var nullifiers = {};

  function guard() {
    if (overrides.unavailable) return Promise.reject(new ChainUnavailableError());
    return null;
  }

  var chain = {
    calls: calls,
    state: state,

    registerVoter: function (address) {
      calls.registerVoter.push(address);
      if (overrides.registerVoter) return overrides.registerVoter(address);
      var down = guard();
      if (down) return down;
      var key = String(address).toLowerCase();
      if (registered[key]) return Promise.resolve({ txHash: null, alreadyRegistered: true });
      registered[key] = true;
      state.events.push({ event: 'VoterRegistered', blockNumber: state.events.length + 1, args: { voter: address } });
      return Promise.resolve({ txHash: '0x' + crypto.randomBytes(32).toString('hex') });
    },

    isRegistered: function (address) {
      calls.isRegistered.push(address);
      if (overrides.isRegistered) return overrides.isRegistered(address);
      return guard() || Promise.resolve(Boolean(registered[String(address).toLowerCase()]));
    },

    // ANON-1
    addVoter: function (commitment) {
      calls.addVoter.push(commitment);
      if (overrides.addVoter) return overrides.addVoter(commitment);
      var down = guard();
      if (down) return down;
      if (members.indexOf(String(commitment)) !== -1) return Promise.resolve({ txHash: null, alreadyAdded: true });
      members.push(String(commitment));
      state.events.push({ event: 'VoterAdded', blockNumber: state.events.length + 1, args: { groupId: 0 } });
      return Promise.resolve({ txHash: '0x' + crypto.randomBytes(32).toString('hex') });
    },

    // ANON-2
    group: function () {
      if (overrides.group) return overrides.group();
      return guard() || Promise.resolve({
        electionId: String(BigInt(state.contractAddress)),
        groupId: '0',
        phase: state.phase,
        root: '0',
        members: members.slice()
      });
    },

    // ANON-3: accepts any well-formed proof once per nullifier
    castVote: function (proof) {
      calls.castVote.push(proof);
      if (overrides.castVote) return overrides.castVote(proof);
      var down = guard();
      if (down) return down;
      if (nullifiers[proof.nullifier]) {
        return Promise.reject(new VoteRejectedError('already-voted', 'This voting key has already voted in this election.'));
      }
      nullifiers[proof.nullifier] = true;
      state.events.push({ event: 'VoteCast', blockNumber: state.events.length + 1,
        args: { contestantId: Number(proof.message), nullifier: proof.nullifier } });
      return Promise.resolve({ txHash: '0x' + crypto.randomBytes(32).toString('hex'), blockNumber: state.events.length, status: 1, nullifier: proof.nullifier });
    },

    audit: function () {
      calls.audit += 1;
      if (overrides.audit) return overrides.audit();
      return guard() || Promise.resolve(JSON.parse(JSON.stringify(state)));
    }
  };
  return chain;
}

module.exports = { fakeChain: fakeChain };
