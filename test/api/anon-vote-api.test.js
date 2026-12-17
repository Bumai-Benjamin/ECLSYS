// ANON-2 / ANON-3: GET /api/group and POST /api/vote (the relayer route), on
// the fake chain. The contract's own checks (proof maths, nullifiers, the
// group) are in test/contracts/NamVoting.js.
var expect = require('chai').expect;
var h = require('./helpers');
var fakes = require('./fakes');
var cleanProof = require('../../routes/vote-api').cleanProof;
var ChainUnavailableError = require('../../config/contract').ChainUnavailableError;

function proof(overrides) {
  return Object.assign({
    merkleTreeDepth: '10',
    merkleTreeRoot: '123',
    nullifier: h.newCommitment(),
    message: '1',
    scope: '456',
    points: ['1', '2', '3', '4', '5', '6', '7', '8']
  }, overrides);
}

async function token(a) {
  return (await a.get('/api/csrf')).body.token;
}

async function postVote(a, body) {
  return a.post('/api/vote').set('X-CSRF-Token', await token(a)).send(body);
}

describe('ANON-2/3 vote API', function () {
  it('GET /api/group needs no login and lists the group', async function () {
    var chain = fakes.fakeChain();
    await chain.addVoter('11');
    await chain.addVoter('22');
    var res = await h.agent({ chain: chain }).get('/api/group');
    expect(res.status).to.equal(200);
    expect(res.body.members).to.deep.equal(['11', '22']);
    expect(res.body).to.have.keys('electionId', 'groupId', 'phase', 'root', 'members');
    expect(res.headers['cache-control']).to.contain('no-store');
  });

  it('GET /api/group is 503 when the chain is down', async function () {
    var res = await h.agent({ chain: fakes.fakeChain({ unavailable: true }) }).get('/api/group');
    expect(res.status).to.equal(503);
    expect(res.body.error).to.equal('chain-unavailable');
  });

  it('POST /api/vote without a CSRF token is refused', async function () {
    var chain = fakes.fakeChain();
    var res = await h.agent({ chain: chain }).post('/api/vote').send({ proof: proof() });
    expect(res.status).to.equal(403);
    expect(chain.calls.castVote).to.have.length(0);
  });

  it('a well-formed proof is relayed without a login, and the receipt comes back', async function () {
    var chain = fakes.fakeChain();
    var p = proof({ message: '2' });
    var res = await postVote(h.agent({ chain: chain }), { proof: p });
    expect(res.status).to.equal(200);
    expect(res.body.nullifier).to.equal(p.nullifier);
    expect(res.body.txHash).to.match(/^0x[0-9a-f]{64}$/);
    expect(chain.calls.castVote).to.deep.equal([p]);
  });

  it('only the proof fields reach the chain', async function () {
    var chain = fakes.fakeChain();
    await postVote(h.agent({ chain: chain }), { proof: proof({ voter: '0xabc', extra: 1 }) });
    expect(Object.keys(chain.calls.castVote[0]).sort())
      .to.deep.equal(['merkleTreeDepth', 'merkleTreeRoot', 'message', 'nullifier', 'points', 'scope']);
  });

  it('the same nullifier twice: 400 already-voted', async function () {
    var a = h.agent({ chain: fakes.fakeChain() });
    var p = proof();
    expect((await postVote(a, { proof: p })).status).to.equal(200);
    var res = await postVote(a, { proof: p });
    expect(res.status).to.equal(400);
    expect(res.body.error).to.equal('already-voted');
  });

  it('a malformed proof is refused before the chain is called', async function () {
    var chain = fakes.fakeChain();
    var a = h.agent({ chain: chain });
    var bad = [
      null,
      proof({ points: ['1', '2'] }),
      proof({ nullifier: '-1' }),
      proof({ scope: 12 }),
      proof({ message: '0x10' }),
      proof({ merkleTreeDepth: '33' }),
      proof({ merkleTreeRoot: '1'.repeat(79) })
    ];
    for (var i = 0; i < bad.length; i++) {
      var res = await postVote(a, { proof: bad[i] });
      expect(res.status, 'case ' + i).to.equal(400);
      expect(res.body.error).to.equal('bad-proof');
    }
    expect(chain.calls.castVote).to.have.length(0);
  });

  it('chain down: 503 with the plain message', async function () {
    var res = await postVote(h.agent({ chain: fakes.fakeChain({ castVote: function () { return Promise.reject(new ChainUnavailableError()); } }) }), { proof: proof() });
    expect(res.status).to.equal(503);
    expect(res.body.message).to.contain('blockchain is not available');
  });

  it('an unexpected error logs only its kind, never the proof', async function () {
    var p = proof();
    var logged = [];
    var original = console.error;
    console.error = function () { logged.push([].join.call(arguments, ' ')); };
    var res;
    try {
      res = await postVote(h.agent({ chain: fakes.fakeChain({ castVote: function () { return Promise.reject(new Error('boom ' + p.nullifier)); } }) }), { proof: p });
    } finally {
      console.error = original;
    }
    expect(res.status).to.equal(500);
    expect(res.body.error).to.equal('relay-failed');
    expect(logged.join('\n')).not.to.contain(p.nullifier);
  });
});

describe('ANON-3 cleanProof', function () {
  it('keeps exactly the six fields', function () {
    var p = proof({ junk: 'x' });
    expect(cleanProof(p)).to.deep.equal({
      merkleTreeDepth: p.merkleTreeDepth, merkleTreeRoot: p.merkleTreeRoot, nullifier: p.nullifier,
      message: p.message, scope: p.scope, points: p.points
    });
  });

  it('refuses values above 2^256 - 1', function () {
    expect(cleanProof(proof({ nullifier: (1n << 256n).toString() }))).to.equal(null);
    expect(cleanProof(proof({ nullifier: ((1n << 256n) - 1n).toString() }))).not.to.equal(null);
  });
});
