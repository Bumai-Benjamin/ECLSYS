// ANON-2 / ANON-3: anonymous voting through the server's relayer.
//
// GET  /api/csrf   a CSRF token for the POST below
// GET  /api/group  what the browser needs to make a proof (public: everything
//                  in it is already public on the chain)
// POST /api/vote   { proof } -> the relayer sends castVote(proof)
//
// No login is needed to vote: the zero-knowledge proof is what shows the
// sender is a verified voter, and asking for a login would tie the vote to an
// account on the server. Nothing here logs the proof, the nullifier, the
// session or the IP address (ANON-3); errors are logged by kind only.
var express = require('express');
var router = express.Router();
var ChainUnavailableError = require('../config/contract').ChainUnavailableError;
var VoteRejectedError = require('../lib/chain').VoteRejectedError;

var UINT = /^[0-9]{1,78}$/;
var MAX_UINT = (1n << 256n) - 1n;

function isUint(v) {
  return typeof v === 'string' && UINT.test(v) && BigInt(v) <= MAX_UINT;
}

// The proof's shape only; the contract checks the maths. Returns the proof
// with exactly the fields castVote takes, or null.
function cleanProof(p) {
  if (!p || typeof p !== 'object') return null;
  var fields = ['merkleTreeDepth', 'merkleTreeRoot', 'nullifier', 'message', 'scope'];
  for (var i = 0; i < fields.length; i++) {
    if (!isUint(p[fields[i]])) return null;
  }
  if (!Array.isArray(p.points) || p.points.length !== 8 || !p.points.every(isUint)) return null;
  var depth = Number(p.merkleTreeDepth);
  if (depth < 1 || depth > 32) return null;
  return {
    merkleTreeDepth: p.merkleTreeDepth,
    merkleTreeRoot: p.merkleTreeRoot,
    nullifier: p.nullifier,
    message: p.message,
    scope: p.scope,
    points: p.points.slice()
  };
}

function unavailable(res, err) {
  return res.status(503).json({ error: 'chain-unavailable', message: err.message });
}

// SEC-9: static pages (voting.html) have no form to carry a token, so they
// fetch one. Same-origin only: another site can't read this response.
router.get('/api/csrf', function (req, res) {
  res.set('Cache-Control', 'no-store');
  res.json({ token: res.locals.csrfToken() });
});

router.get('/api/group', async function (req, res, next) {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await req.app.locals.chain.group());
  } catch (err) {
    if (err instanceof ChainUnavailableError) return unavailable(res, err);
    next(err);
  }
});

router.post('/api/vote', async function (req, res) {
  var proof = cleanProof(req.body && req.body.proof);
  if (!proof) {
    return res.status(400).json({ error: 'bad-proof', message: 'The vote could not be read. Please try again.' });
  }
  try {
    var r = await req.app.locals.chain.castVote(proof);
    res.json({ txHash: r.txHash, blockNumber: r.blockNumber, status: r.status, nullifier: r.nullifier });
  } catch (err) {
    if (err instanceof VoteRejectedError) {
      return res.status(400).json({ error: err.reason, message: err.message });
    }
    if (err instanceof ChainUnavailableError) return unavailable(res, err);
    // Not errors.handler: its log line has the request path next to the
    // error, and the error from web3 can quote the proof.
    console.error('[vote] relaying a vote failed: ' + (err && err.name || 'Error'));
    res.status(err && err.status === 503 ? 503 : 500)
      .json({ error: 'relay-failed', message: 'Your vote could not be sent. Please try again in a moment.' });
  }
});

module.exports = router;
module.exports.cleanProof = cleanProof;
