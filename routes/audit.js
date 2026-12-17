// INT-4: audit page, for signed-in accounts (voters and admins). Everything on
// it comes from the contract (events, phase, totals); nothing comes from the
// database, so no voter personal data can appear here.
var express = require('express');
var router = express.Router();
var auth = require('../middleware/auth');
var ChainUnavailableError = require('../config/contract').ChainUnavailableError;
var AuditEvents = require('../lib/audit-events');

var PHASE_NAMES = AuditEvents.PHASES;
var DONE = 2;
var MAX_EVENTS = 500;

// VoteCast events per contestant id
function recount(events) {
  var counts = {};
  events.forEach(function (e) {
    if (e.event !== 'VoteCast') return;
    var id = Number(e.args.contestantId);
    counts[id] = (counts[id] || 0) + 1;
  });
  return counts;
}

// Every contestant's re-count equals results()[id - 1], and no votes were
// counted for an id the contract doesn't know.
function recountMatches(counts, results) {
  var ids = Object.keys(counts).map(Number);
  if (ids.some(function (id) { return id < 1 || id > results.length; })) return false;
  return results.every(function (total, i) { return (counts[i + 1] || 0) === Number(total); });
}

router.get('/audit', auth.requireLogin, async function (req, res, next) {
  var data;
  try {
    data = await req.app.locals.chain.audit();
  } catch (err) {
    if (err instanceof ChainUnavailableError) {
      return res.status(503).render('audit.ejs', { unavailable: err.message });
    }
    return next(err);
  }

  var counts = recount(data.events);
  var names = {};
  data.contestants.forEach(function (c) { names[c.id] = c.name; });
  var done = data.phase === DONE && Array.isArray(data.results);
  var rows = data.contestants.map(function (c, i) {
    return { id: c.id, name: c.name, recount: counts[c.id] || 0, total: done ? Number(data.results[i]) : null };
  });
  var events = data.events.slice(-MAX_EVENTS).reverse().map(function (e) {
    return Object.assign({ text: AuditEvents.describe(e, names).text }, e);
  });
  // E2E run 2, D-5: while voting is open the page shows no running count and
  // no vote's choice. Each vote keeps only its nullifier, so a voter can still
  // find their own (ANON-5). The chain itself stays public.
  if (!done) {
    events = events.map(function (e) {
      if (e.event !== 'VoteCast') return e;
      var args = e.args && e.args.nullifier ? { nullifier: e.args.nullifier } : {};
      return Object.assign({}, e, { text: 'Vote cast', args: args });
    });
  }

  res.render('audit.ejs', {
    unavailable: null,
    contractAddress: data.contractAddress,
    phaseName: PHASE_NAMES[data.phase] || String(data.phase),
    done: done,
    matches: done ? recountMatches(counts, data.results) : null,
    rows: done ? rows : [],
    events: events
  });
});

module.exports = router;
