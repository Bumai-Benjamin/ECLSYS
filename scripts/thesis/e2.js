// Election 2 (second fresh `npm run migrate`): 20 simulated voters, three
// candidates, planned tally A=0, B=13, C=7 (FT-07 second run), with per-step
// timings for LIM-01 / LIM-02.
// Usage: node scripts/thesis/e2.js <reg|vote|close>
var L = require('./lib');
var V = require('./voter');

var N = 20;
var STATE = 'e2-state.json';
var state = L.readJson(STATE, { voters: {} });
function save() { L.writeJson(STATE, state); }
function rec(test, obj) {
  L.append('e2.jsonl', Object.assign({ test: test }, obj));
  console.log(test, JSON.stringify(obj).slice(0, 300));
}
function planFor(i) { return i <= 13 ? 2 : 3; }   // B for 1..13, C for 14..20, nobody for A

async function chainState(c) {
  var n = Number(await c.voting.methods.contestantsCount().call());
  var counts = [];
  for (var i = 1; i <= n; i++) counts.push(Number((await c.voting.methods.contestants(i).call())[2]));
  var results;
  try { results = (await c.voting.methods.results().call()).map(Number); } catch (e) { results = L.decodeRevert(e); }
  return { block: Number(await L.web3.eth.getBlockNumber()), phase: Number(await c.voting.methods.state().call()),
    contestants: n, voters: Number(await c.voting.methods.voterCount().call()), voteCountField: counts, results: results,
    voteCastEvents: (await c.voting.getPastEvents('VoteCast', { fromBlock: 0 })).length };
}

function stats(xs) {
  xs = xs.filter(function (x) { return typeof x === 'number'; }).sort(function (a, b) { return a - b; });
  if (!xs.length) return null;
  var sum = xs.reduce(function (a, b) { return a + b; }, 0);
  var med = xs.length % 2 ? xs[(xs.length - 1) / 2] : (xs[xs.length / 2 - 1] + xs[xs.length / 2]) / 2;
  return { n: xs.length, mean: Math.round(sum / xs.length), median: Math.round(med), min: xs[0], max: xs[xs.length - 1] };
}

async function reg() {
  var c = await L.contracts();
  var acc = await L.accounts();
  state.contract = c.address;
  state.electionId = String(await c.voting.methods.electionId().call());
  rec('SETUP', { contract: c.address, electionId: state.electionId, machine: L.machine(), chain: await chainState(c) });
  if (Number(await c.voting.methods.contestantsCount().call()) === 0) {
    for (var name of ['Candidate A (E2)', 'Candidate B (E2)', 'Candidate C (E2)']) {
      rec('addContestant ' + name, await L.attempt(c.voting.methods.addContestant(name, 'Party', 40, 'BSc'), acc[0], { send: true }));
    }
  }
  rec('FT-07 run 2 zero state (Registration)', await chainState(c));
  var wave0 = L.now();
  for (var i = 1; i <= N; i++) {
    var tag = 'e2b-v' + String(i).padStart(2, '0');
    if (state.voters[tag] && state.voters[tag].ok) continue;
    var v = V.profile(tag, 300 + i);
    var s = await V.signUpAndLogin(v);
    var out = await V.registerToVote(v, s.client);
    state.voters[tag] = { ok: out.ok, alert: out.alert, wallet: v.wallet, plan: planFor(i), account: s.timing, timing: out.timing };
    save();
    rec('LIM-02 register ' + tag, { ok: out.ok, account: s.timing, timing: out.timing });
  }
  state.regWaveMs = L.now() - wave0;
  var T = Object.keys(state.voters).map(function (k) { return state.voters[k].timing; });
  var A = Object.keys(state.voters).map(function (k) { return state.voters[k].account; });
  state.regStats = {
    waveSeconds: Math.round(state.regWaveMs / 1000),
    registeredPerMinute: +(N / (state.regWaveMs / 60000)).toFixed(2),
    accountCreateAndLoginMs: stats(A.map(function (a) { return a.accountMs; })),
    signupPostMs: stats(A.map(function (a) { return a.register.ms; })),
    loginPostMs: stats(A.map(function (a) { return a.login.ms; })),
    formPageMs: stats(T.map(function (t) { return t.formMs; })),
    keyCreateMs: stats(T.map(function (t) { return t.keyCreateMs; })),
    keyLockMs: stats(T.map(function (t) { return t.keyLockMs; })),
    registerdataMs: stats(T.map(function (t) { return t.registerdataMs; })),
    otpReadMs_scriptedHumanStep: stats(T.map(function (t) { return t.otpReadMs; })),
    otpverifyMs_includesTwoTxs: stats(T.map(function (t) { return t.otpverifyMs; })),
    registrationTotalMs_includesRateLimitWaits: stats(T.map(function (t) { return t.totalMs; }))
  };
  rec('LIM-02 registration statistics', state.regStats);
  // gas per registration (two registrar transactions per voter)
  var regs = await c.voting.getPastEvents('VoterRegistered', { fromBlock: 0 });
  var adds = await c.voting.getPastEvents('VoterAdded', { fromBlock: 0 });
  var g1 = [], g2 = [];
  for (var e of regs) g1.push(Number((await L.web3.eth.getTransactionReceipt(e.transactionHash)).gasUsed));
  for (e of adds) g2.push(Number((await L.web3.eth.getTransactionReceipt(e.transactionHash)).gasUsed));
  state.regGas = { voterRegisteration: stats(g1), addVoter: stats(g2) };
  rec('LIM-02 gas per registration tx', state.regGas);
  rec('REG END', await chainState(c));
  save();
  process.exit(0);
}

async function vote() {
  var c = await L.contracts();
  var acc = await L.accounts();
  rec('FT-07 run 2 phase change Reg->Voting', await L.attempt(c.voting.methods.changeState(1), acc[0], { send: true }));
  rec('FT-07 run 2 zero state (Voting)', await chainState(c));
  var relayer0 = BigInt(await L.web3.eth.getBalance(acc[2]));
  var tags = Object.keys(state.voters).sort();
  var wave0 = L.now();
  // first half one after another, second half all at once (burst)
  async function one(tag) {
    var cl = new L.Client(tag);
    await cl.postForm('/login', '/login', { email_address: tag + '@example.test', password: V.secrets().password });
    var id = await V.loadIdentity(tag);
    var t0 = L.now();
    var r = await V.vote(cl, id, state.voters[tag].plan, state.electionId);
    var total = L.now() - t0;
    state.voters[tag].vote = { status: r.status, body: r.body, timing: Object.assign(r.timing, { totalMs: total }), sentAt: r.sentAt };
    rec('LIM-01 vote ' + tag, state.voters[tag].vote);
  }
  var seqStart = L.now();
  for (var i = 0; i < 10; i++) await one(tags[i]);
  var seqMs = L.now() - seqStart;
  var burstStart = L.now();
  await Promise.all(tags.slice(10).map(one));
  var burstMs = L.now() - burstStart;
  var relayer1 = BigInt(await L.web3.eth.getBalance(acc[2]));
  var VT = tags.map(function (t) { return state.voters[t].vote.timing; });
  var gas = [];
  for (var t of tags) { var h = state.voters[t].vote.body.txHash; if (h) gas.push(Number((await L.web3.eth.getTransactionReceipt(h)).gasUsed)); }
  state.voteStats = {
    sequential10Seconds: +(seqMs / 1000).toFixed(1), sequentialVotesPerMinute: +(10 / (seqMs / 60000)).toFixed(2),
    burst10Seconds: +(burstMs / 1000).toFixed(1), burstVotesPerMinute: +(10 / (burstMs / 60000)).toFixed(2),
    waveSeconds: +((L.now() - wave0) / 1000).toFixed(1),
    groupFetchMs: stats(VT.map(function (x) { return x.groupMs; })),
    proofMs_node: stats(VT.map(function (x) { return x.proofMs; })),
    proofMs_node_sequentialOnly: stats(VT.slice(0, 10).map(function (x) { return x.proofMs; })),
    relayToReceiptMs: stats(VT.map(function (x) { return x.relayMs; })),
    relayToReceiptMs_sequentialOnly: stats(VT.slice(0, 10).map(function (x) { return x.relayMs; })),
    voteTotalMs: stats(VT.map(function (x) { return x.totalMs; })),
    castVoteGas: stats(gas),
    relayerEthSpent: L.web3.utils.fromWei(String(relayer0 - relayer1), 'ether'),
    accepted: tags.filter(function (t) { return state.voters[t].vote.status === 200; }).length
  };
  rec('LIM-01 voting statistics', state.voteStats);
  save();
  process.exit(0);
}

async function close() {
  var c = await L.contracts();
  var acc = await L.accounts();
  rec('FT-07 run 2 before close', await chainState(c));
  rec('FT-07 run 2 Voting->Done', await L.attempt(c.voting.methods.changeState(2), acc[0], { send: true }));
  var fin = await chainState(c);
  var ev = await c.voting.getPastEvents('VoteCast', { fromBlock: 0 });
  var count = {};
  ev.forEach(function (e) { var k = String(e.returnValues.contestantId); count[k] = (count[k] || 0) + 1; });
  var plan = {};
  Object.keys(state.voters).forEach(function (t) { plan[state.voters[t].plan] = (plan[state.voters[t].plan] || 0) + 1; });
  var res = JSON.parse((await new L.Client('pub').get('/results.json')).text);
  rec('FT-07 run 2 results', { planned: { A: 0, B: plan[2] || 0, C: plan[3] || 0 }, results: fin.results, eventRecount: count, resultsJson: res, chain: fin });
  save();
  process.exit(0);
}

({ reg: reg, vote: vote, close: close })[process.argv[2]]().catch(function (e) { console.error(e); process.exit(1); });
