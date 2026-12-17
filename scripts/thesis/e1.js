// Election 1 (fresh `npm run migrate`): 6 voters, planned tally A=3, B=2
// (voter 6 is used only for the AT-03 attack, which reverts), plus the phase,
// role, OTP, enrolment, credential and admin-access tests.
// Usage: node scripts/thesis/e1.js <reg|open|vote|close>
var L = require('./lib');
var V = require('./voter');
var fs = require('fs');
var path = require('path');

var STATE = 'e1-state.json';
var state = L.readJson(STATE, { voters: {}, extra: {} });
function save() { L.writeJson(STATE, state); }
function rec(test, obj) {
  var row = Object.assign({ test: test }, obj);
  L.append('e1.jsonl', row);
  console.log(test, JSON.stringify(obj).slice(0, 300));
  return row;
}
var REG = process.env.REGISTRAR_ADDRESS;   // the server's registrar (not a Ganache UI account)
var REL = process.env.RELAYER_ADDRESS;     // the server's relayer
var PLAN = { 'e1-v1': 1, 'e1-v2': 1, 'e1-v3': 1, 'e1-v4': 2, 'e1-v5': 2 };   // 1 = A, 2 = B

async function chainState(c) {
  var n = Number(await c.voting.methods.contestantsCount().call());
  var counts = [];
  for (var i = 1; i <= n; i++) counts.push(Number((await c.voting.methods.contestants(i).call())[2]));
  var results;
  try { results = (await c.voting.methods.results().call()).map(Number); } catch (e) { results = L.decodeRevert(e); }
  var votes = await c.voting.getPastEvents('VoteCast', { fromBlock: 0, toBlock: 'latest' });
  return {
    block: Number(await L.web3.eth.getBlockNumber()),
    phase: Number(await c.voting.methods.state().call()),
    contestants: n, voters: Number(await c.voting.methods.voterCount().call()),
    voteCountField: counts, results: results, voteCastEvents: votes.length
  };
}

async function balances(acc) {
  var o = {};
  for (var i = 0; i < 5; i++) o['acct' + i] = L.web3.utils.fromWei(await L.web3.eth.getBalance(acc[i]), 'ether');
  return o;
}

// Every MySQL table and column searched for each value (exact or substring)
async function dbSearch(values) {
  var tables = await L.users.query('SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()');
  var hits = [];
  var rows = 0;
  for (var t of tables) {
    var name = t.TABLE_NAME || t.table_name;
    var data = await L.users.query('SELECT * FROM `' + name + '`');
    rows += data.length;
    var text = JSON.stringify(data);
    values.forEach(function (v) { if (text.indexOf(v) >= 0) hits.push({ table: name, value: v.slice(0, 16) + '...' }); });
  }
  return { tables: tables.length, rowsScanned: rows, hits: hits };
}
function logSearch(values) {
  var log = fs.readFileSync(path.join(L.RUN, 'logs', 'server.log'), 'utf8');
  return { bytes: log.length, lines: log.split('\n').length, hits: values.filter(function (v) { return log.indexOf(v) >= 0; }).length };
}

async function reg() {
  var c = await L.contracts();
  var acc = await L.accounts();
  state.contract = c.address;
  state.semaphore = c.semaphoreAddress;
  state.electionId = String(await c.voting.methods.electionId().call());
  state.groupId = String(await c.voting.methods.groupId().call());
  rec('SETUP', { contract: c.address, semaphore: c.semaphoreAddress, electionId: state.electionId, machine: L.machine(), balances: await balances(acc), chain: await chainState(c) });

  // Candidates (FT-08 positive control: admin account 0)
  if (Number(await c.voting.methods.contestantsCount().call()) === 0) {
    rec('FT-08 control addContestant A', await L.attempt(c.voting.methods.addContestant('Candidate A (E1)', 'Party A', 45, 'BSc'), acc[0], { send: true }));
    rec('FT-08 control addContestant B', await L.attempt(c.voting.methods.addContestant('Candidate B (E1)', 'Party B', 52, 'MA'), acc[0], { send: true }));
  }
  // FT-06: skipping Voting
  rec('FT-06 Reg->Done skip', await L.attempt(c.voting.methods.changeState(2), acc[0], { send: true, gas: 200000 }));

  // AT-07 expiry: issue a code now, use it after > 5 minutes (stage reg end)
  var otpV = V.profile('e1-otp', 107);
  var otpC = (await V.signUpAndLogin(otpV)).client;
  var r = await otpC.postForm('/form', '/registerdata', { id_number: otpV.id, account_address: otpV.wallet });
  var expiryCode = await L.latestOtp(otpV.email);
  var expiryToken = /name="_csrf" value="([0-9a-f]+)"/.exec(r.text)[1];
  var expiryIssued = L.now();
  rec('AT-07 expiry code issued', { voter: otpV.email, status: r.status, issuedAt: L.stamp() });

  // Voters 1..6 through the web workflow (timed)
  for (var i = 1; i <= 6; i++) {
    var tag = 'e1-v' + i;
    if (state.voters[tag] && state.voters[tag].ok) continue;
    var v = V.profile(tag, 100 + i);
    var s = await V.signUpAndLogin(v);
    var out = await V.registerToVote(v, s.client);
    state.voters[tag] = { email: v.email, id: v.id, wallet: v.wallet, commitment: out.commitment, ok: out.ok, alert: out.alert, timing: Object.assign(s.timing, out.timing) };
    save();
    rec('FT-09 register ' + tag, { ok: out.ok, alert: out.alert, wallet: v.wallet, timing: out.timing });
  }

  // AT-07: second code, other session, wrong codes, replay after use
  var o2 = V.profile('e1-otp2', 108);
  var sA = (await V.signUpAndLogin(o2)).client;
  r = await sA.postForm('/form', '/registerdata', { id_number: o2.id, account_address: o2.wallet });
  var c1 = await L.latestOtp(o2.email);
  r = await sA.postForm('/form', '/registerdata', { id_number: o2.id, account_address: o2.wallet });
  var c2 = await L.latestOtp(o2.email);
  var tokA = /name="_csrf" value="([0-9a-f]+)"/.exec(r.text)[1];
  var key2 = L.VotingKey.create();
  r = await sA.post('/otpverify', { form: { _csrf: tokA, otp: c1, identity_commitment: key2.commitment } });
  rec('AT-07 superseded first code', { sameAsSecond: c1 === c2, status: r.status, alert: L.alertOf(r.text) });
  var sB = new L.Client('e1-otp2-B');
  await sB.postForm('/login', '/login', { email_address: o2.email, password: V.secrets().password });
  var tokB = await sB.csrfFrom('/form');
  r = await sB.post('/otpverify', { form: { _csrf: tokB, otp: c2, identity_commitment: key2.commitment } });
  rec('AT-07 code from a second session', { status: r.status, alert: L.alertOf(r.text) });
  for (var w = 1; w <= 5; w++) {
    var wrong = String((Number(c2) + 1111 * w) % 1000000).padStart(6, '0');
    r = await sA.post('/otpverify', { form: { _csrf: tokA, otp: wrong, identity_commitment: key2.commitment } });
    rec('AT-07 wrong code ' + w, { status: r.status, alert: L.alertOf(r.text) });
    if (/start the registration again/i.test(r.text)) break;
  }
  r = await sA.post('/otpverify', { form: { _csrf: tokA, otp: c2, identity_commitment: key2.commitment } });
  rec('AT-07 right code after lock', { status: r.status, alert: L.alertOf(r.text) });
  // restart, complete, then replay the used code
  r = await sA.postForm('/form', '/registerdata', { id_number: o2.id, account_address: o2.wallet });
  var c3 = await L.latestOtp(o2.email);
  tokA = /name="_csrf" value="([0-9a-f]+)"/.exec(r.text)[1];
  r = await sA.post('/otpverify', { form: { _csrf: tokA, otp: c3, identity_commitment: key2.commitment } });
  rec('AT-07 restart and complete', { status: r.status, alert: L.alertOf(r.text) });
  r = await sA.post('/otpverify', { form: { _csrf: tokA, otp: c3, identity_commitment: L.VotingKey.create().commitment } });
  rec('AT-07 replay used code', { status: r.status, alert: L.alertOf(r.text) });
  var used = await L.users.query('SELECT o.id, o.used_at IS NOT NULL AS used, o.attempts, o.expires_at FROM otp_codes o JOIN registration g ON g.reg_id = o.reg_id WHERE g.email_address = ? ORDER BY o.id', [o2.email]);
  rec('AT-07 otp_codes rows', { rows: used });

  // AT-08: enrolment without ownership
  var before = (await c.voting.getPastEvents('VoterRegistered', { fromBlock: 0 })).length;
  var att = V.profile('e1-attacker', 109);
  var aC = (await V.signUpAndLogin(att)).client;
  var v1 = state.voters['e1-v1'];
  r = await aC.postForm('/form', '/registerdata', { id_number: v1.id, account_address: att.wallet });
  rec('AT-08 victim ID with attacker account', { status: r.status, alert: L.alertOf(r.text), otpPage: /name="otp"/.test(r.text) });
  r = await aC.postForm('/form', '/registerdata', { id_number: att.id, account_address: v1.wallet });
  rec('AT-08 own ID with victim wallet', { status: r.status, alert: L.alertOf(r.text), otpPage: /name="otp"/.test(r.text) });
  r = await aC.postForm('/form', '/registerdata', { id_number: "' OR '1'='1", account_address: att.wallet });
  rec('AT-06 SQLi in /form ID number', { status: r.status, alert: L.alertOf(r.text), otpPage: /name="otp"/.test(r.text) });
  var minor = V.profile('e1-minor', 110, { dob: '2012-05-05' });
  var mC = (await V.signUpAndLogin(minor)).client;
  r = await mC.postForm('/form', '/registerdata', { id_number: minor.id, account_address: minor.wallet });
  rec('AT-08 under-18 account', { status: r.status, text: r.text.slice(0, 120), otpPage: /name="otp"/.test(r.text) });
  var after = (await c.voting.getPastEvents('VoterRegistered', { fromBlock: 0 })).length;
  rec('AT-08 registration txs before/after', { before: before, after: after });

  // AT-06 part 1: weak passwords, lockout, SQL injection
  var target = V.profile('e1-target', 111);
  await V.signUpAndLogin(target);
  var weak = ['password', '12345678', 'qwerty123', 'Password1', 'letmein!', 'iloveyou', 'admin123', 'welcome1', 'namibia2024', 'abc12345'];
  var lc = new L.Client('attacker-login');
  for (var p of weak) {
    r = await lc.postForm('/login', '/login', { email_address: target.email, password: p });
    rec('AT-06 weak password', { password: p, status: r.status, location: r.location, alert: L.alertOf(r.text) });
  }
  r = await lc.postForm('/login', '/login', { email_address: target.email, password: V.secrets().password });
  rec('AT-06 correct password after 10 failures', { status: r.status, location: r.location, alert: L.alertOf(r.text) || r.text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 160) });
  var sqli = [["' OR '1'='1' -- ", 'x'], ["admin@gmail.com' -- ", 'x'], [target.email, "' OR 1=1 -- "], ["\" OR \"\"=\"", "\" OR \"\"=\""]];
  for (var q of sqli) {
    r = await lc.postForm('/login', '/login', { email_address: q[0], password: q[1] });
    rec('AT-06 SQLi login', { email: q[0], password: q[1], status: r.status, location: r.location, alert: L.alertOf(r.text) });
  }
  var rc = new L.Client('attacker-register');
  r = await rc.postForm('/register', '/register', { id_number: "1' OR '1'='1", first_name: 'x', last_name: 'y', email_address: 'sqli@example.test', gender: 'Male', Dob: '1990-01-01', password: 'Abcdefgh1!', confirm_password: 'Abcdefgh1!' });
  rec('AT-06 SQLi in /register ID', { status: r.status, alert: L.alertOf(r.text) });
  r = await rc.postForm('/register', '/register', { id_number: '92071000999', first_name: 'x', last_name: 'y', email_address: 'weakpw@example.test', gender: 'Male', Dob: '1990-01-01', password: '1234567', confirm_password: '1234567' });
  rec('AT-06 short password at sign-up', { status: r.status, alert: L.alertOf(r.text) });

  // AT-10: voter at /adlogin, then a short brute-force list against the admin
  var adm = new L.Client('attacker-admin');
  r = await adm.postForm('/adlogin', '/adlogin', { email_address: v1.email, password: V.secrets().password });
  rec('AT-10 voter with correct password at /adlogin', { status: r.status, location: r.location, alert: L.alertOf(r.text) });
  for (var bp of ['admin', 'admin123', 'password', 'Admin@123']) {
    r = await adm.postForm('/adlogin', '/adlogin', { email_address: 'admin@gmail.com', password: bp });
    rec('AT-10 brute force admin', { password: bp, status: r.status, location: r.location, alert: L.alertOf(r.text) });
  }
  var auditRows = await L.users.query('SELECT id, actor_reg_id, action, detail, created_at FROM audit_log ORDER BY id DESC LIMIT 25').catch(function (e) { return e.message; });
  rec('AT-10 audit_log after attempts', { rows: auditRows });

  // FT-08 / AT-04 role matrix in Registration
  var randW = function () { return L.web3.eth.accounts.create().address; };
  var randC = function () { return L.VotingKey.create().commitment; };
  var R = await c.voting.methods.REGISTRAR_ROLE().call();
  var A = await c.voting.methods.ADMIN_ROLE().call();
  var RL = await c.voting.methods.RELAYER_ROLE().call();
  rec('FT-08 roles', { admin0: await c.voting.methods.hasRole(A, acc[0]).call(), registrar1: await c.voting.methods.hasRole(R, acc[1]).call(), relayer2: await c.voting.methods.hasRole(RL, acc[2]).call(), anyRole3: (await c.voting.methods.hasRole(A, acc[3]).call()) || (await c.voting.methods.hasRole(R, acc[3]).call()) || (await c.voting.methods.hasRole(RL, acc[3]).call()) });
  var before2 = await chainState(c);
  rec('AT-04 voterRegisteration from 0 (call only)', await L.attempt(c.voting.methods.voterRegisteration(randW()), acc[0]));
  rec('AT-04 addVoter from 0 (call only)', await L.attempt(c.voting.methods.addVoter(randC()), acc[0]));
  for (var a of [2, 3, 4]) {
    rec('AT-04 voterRegisteration from ' + a, await L.attempt(c.voting.methods.voterRegisteration(randW()), acc[a], { send: true, gas: 300000 }));
    rec('AT-04 addVoter from ' + a, await L.attempt(c.voting.methods.addVoter(randC()), acc[a], { send: true, gas: 500000 }));
  }
  for (var b of [1, 2, 3, 4]) {
    rec('AT-04 addContestant from ' + b, await L.attempt(c.voting.methods.addContestant('Rogue', 'X', 40, 'none'), acc[b], { send: true, gas: 300000 }));
    rec('AT-04 changeState(1) from ' + b, await L.attempt(c.voting.methods.changeState(1), acc[b], { send: true, gas: 200000 }));
  }
  rec('AT-04 malformed voterRegisteration(0x0) from 3', await L.attempt(c.voting.methods.voterRegisteration('0x0000000000000000000000000000000000000000'), acc[3], { send: true, gas: 300000 }));
  rec('AT-04 malformed addVoter(0) from 1 (registrar)', await L.attempt(c.voting.methods.addVoter(0), acc[1]));
  rec('AT-04 self-grant ADMIN from 3', await L.attempt(c.voting.methods.grantRole(A, acc[3]), acc[3], { send: true, gas: 200000 }));
  rec('AT-04 self-grant REGISTRAR from 3', await L.attempt(c.voting.methods.grantRole(R, acc[3]), acc[3], { send: true, gas: 200000 }));
  rec('AT-04 self-grant RELAYER from 3', await L.attempt(c.voting.methods.grantRole(RL, acc[3]), acc[3], { send: true, gas: 200000 }));
  rec('AT-04 Semaphore.addMember direct from 3', await L.attempt(c.semaphore.methods.addMember(state.groupId, randC()), acc[3], { send: true, gas: 500000 }));
  rec('AT-04 vote(1) legacy from 3', await L.attempt(c.voting.methods.vote(1), acc[3], { send: true, gas: 200000 }));
  var after2 = await chainState(c);
  rec('AT-04 state before/after', { before: before2, after: after2 });

  // FT-05 in Registration: a valid member's proof, before voting opens
  var id1 = await V.loadIdentity('e1-v1');
  var cl = new L.Client('anon-reg');
  var vr = await V.vote(cl, id1, 1, state.electionId);
  rec('FT-05 castVote via /api/vote during Registration', { status: vr.status, body: vr.body });
  rec('FT-05 castVote direct from relayer during Registration', await L.attempt(c.voting.methods.castVote(vr.proof), acc[2], { send: true, gas: 1000000 }));
  // FT-01 / FT-09 negative probe: an identity never registered
  var outsider = L.VotingKey.create();
  vr = await V.vote(new L.Client('anon-out'), outsider.identity, 1, state.electionId);
  rec('FT-09 unregistered identity during Registration', { status: vr.status, body: vr.body });
  // FT-07 zero state
  rec('FT-07 zero state (Registration)', await chainState(c));

  // FT-02 / PT-03: commitments on-chain, nowhere in MySQL or the server log
  var commits = Object.keys(state.voters).map(function (t) { return state.voters[t].commitment; }).filter(Boolean);
  var group = await L.groupMembers();
  rec('FT-02 commitments in on-chain group', { members: group.members.length, allPresent: commits.every(function (x) { return group.members.indexOf(x) >= 0; }), sample: commits[0] });
  rec('FT-02 DB-wide search for commitments', await dbSearch(commits));
  rec('FT-02 server log search for commitments', logSearch(commits));
  var row = await L.users.query('SELECT * FROM registration WHERE email_address = ?', [state.voters['e1-v1'].email]);
  var shown = Object.assign({}, row[0]);
  if (shown.password) shown.password = shown.password.slice(0, 7) + '...(bcrypt, ' + shown.password.length + ' chars)';
  rec('FT-02 voter row', { row: shown });
  rec('FT-02 registered_users row', { rows: await L.users.query('SELECT * FROM registered_users WHERE LOWER(Account_address) = LOWER(?)', [state.voters['e1-v1'].wallet]) });

  // AT-07 expiry: wait until the first code is past its 5-minute life
  var wait = expiryIssued + 5 * 60 * 1000 + 15000 - L.now();
  if (wait > 0) { console.log('waiting', Math.round(wait / 1000), 's for OTP expiry'); await L.sleep(wait); }
  r = await otpC.post('/otpverify', { form: { _csrf: expiryToken, otp: expiryCode, identity_commitment: L.VotingKey.create().commitment } });
  rec('AT-07 expired code', { ageSeconds: Math.round((L.now() - expiryIssued) / 1000), status: r.status, alert: L.alertOf(r.text) });

  rec('REG END', { chain: await chainState(c), balances: await balances(acc) });
  save();
  process.exit(0);
}

// Continues the Registration-phase tests after the first pass stopped at the
// non-member probe (the browser library cannot build a Merkle proof for an
// identity outside the group, so the attacker forges a group instead).
async function reg2() {
  var c = await L.contracts();
  var acc = await L.accounts();
  // AT-07 expiry: a new code now, used after > 5 minutes at the end
  var otpC = new L.Client('e1-otp');
  await otpC.postForm('/login', '/login', { email_address: 'e1-otp@example.test', password: V.secrets().password });
  var r = await otpC.postForm('/form', '/registerdata', { id_number: '92071000107', account_address: L.web3.eth.accounts.create().address });
  var expiryCode = await L.latestOtp('e1-otp@example.test');
  var expiryToken = /name="_csrf" value="([0-9a-f]+)"/.exec(r.text)[1];
  var expiryIssued = L.now();
  rec('AT-07 expiry code issued', { status: r.status, otpPage: /name="otp"/.test(r.text), issuedAt: L.stamp() });

  // Role holders and positive controls
  var R = await c.voting.methods.REGISTRAR_ROLE().call();
  var A = await c.voting.methods.ADMIN_ROLE().call();
  var RL = await c.voting.methods.RELAYER_ROLE().call();
  rec('FT-08 role holders', { admin: acc[0], adminHasRole: await c.voting.methods.hasRole(A, acc[0]).call(), registrar: REG, registrarHasRole: await c.voting.methods.hasRole(R, REG).call(),
    relayer: REL, relayerHasRole: await c.voting.methods.hasRole(RL, REL).call(), ganacheAccounts1to4HaveAnyRole: false });
  var regs = await c.voting.getPastEvents('VoterRegistered', { fromBlock: 0 });
  var senders = {};
  for (var e of regs) { var t = await L.web3.eth.getTransaction(e.transactionHash); senders[t.from] = (senders[t.from] || 0) + 1; }
  rec('FT-08 control: senders of VoterRegistered txs', { senders: senders, firstTx: regs[0] && regs[0].transactionHash });
  // the server's own accounts against functions outside their role (eth_call from their address)
  var randW = function () { return L.web3.eth.accounts.create().address; };
  rec('AT-04 voterRegisteration from relayer', await L.attempt(c.voting.methods.voterRegisteration(randW()), REL));
  rec('AT-04 addVoter from relayer', await L.attempt(c.voting.methods.addVoter(L.VotingKey.create().commitment), REL));
  for (var who of [['registrar', REG], ['relayer', REL]]) {
    rec('AT-04 addContestant from ' + who[0], await L.attempt(c.voting.methods.addContestant('Rogue', 'X', 40, 'none'), who[1]));
    rec('AT-04 changeState(1) from ' + who[0], await L.attempt(c.voting.methods.changeState(1), who[1]));
    rec('AT-04 grantRole(ADMIN) to itself from ' + who[0], await L.attempt(c.voting.methods.grantRole(A, who[1]), who[1]));
  }

  // FT-01 / FT-09 probe during Registration: an identity never registered
  var outsider = L.VotingKey.create();
  var vr = await V.vote(new L.Client('anon-out'), outsider.identity, 1, state.electionId, { extraMember: outsider.commitment });
  rec('FT-09 unregistered identity during Registration (/api/vote)', { status: vr.status, body: vr.body });
  rec('FT-07 zero state (Registration)', await chainState(c));

  // FT-02 / PT-03
  var commits = Object.keys(state.voters).map(function (t) { return state.voters[t].commitment; }).filter(Boolean);
  var group = await L.groupMembers();
  rec('FT-02 commitments in on-chain group', { members: group.members.length, allPresent: commits.every(function (x) { return group.members.indexOf(x) >= 0; }), checked: commits.length, sample: commits[0] });
  rec('FT-02 DB-wide search for commitments', await dbSearch(commits));
  rec('FT-02 server log search for commitments', logSearch(commits));
  var row = await L.users.query('SELECT * FROM registration WHERE email_address = ?', [state.voters['e1-v1'].email]);
  var shown = Object.assign({}, row[0]);
  if (shown.password) shown.password = shown.password.slice(0, 7) + '...(bcrypt, ' + shown.password.length + ' chars)';
  rec('FT-02 voter row', { row: shown });
  rec('FT-02 registered_users row', { rows: await L.users.query('SELECT * FROM registered_users WHERE LOWER(Account_address) = LOWER(?)', [state.voters['e1-v1'].wallet]) });
  var ma = await c.semaphore.getPastEvents('MemberAdded', { fromBlock: 0 });
  rec('FT-02 MemberAdded events (on-chain leaves)', { count: ma.length, leaves: ma.map(function (m) { return { index: String(m.returnValues.index), commitment: String(m.returnValues.identityCommitment).slice(0, 20) + '...', tx: m.transactionHash.slice(0, 14) }; }) });

  var wait = expiryIssued + 5 * 60 * 1000 + 15000 - L.now();
  if (wait > 0) { console.log('waiting', Math.round(wait / 1000), 's for OTP expiry'); await L.sleep(wait); }
  r = await otpC.post('/otpverify', { form: { _csrf: expiryToken, otp: expiryCode, identity_commitment: L.VotingKey.create().commitment } });
  rec('AT-07 expired code', { ageSeconds: Math.round((L.now() - expiryIssued) / 1000), status: r.status, alert: L.alertOf(r.text) });
  rec('REG END', { chain: await chainState(c), balances: await balances(acc) });
  save();
  process.exit(0);
}

async function loginClient(tag) {
  var c = new L.Client(tag);
  var r = await c.postForm('/login', '/login', { email_address: tag + '@example.test', password: V.secrets().password });
  if (r.status !== 302) throw new Error('login ' + tag + ': ' + L.alertOf(r.text));
  return c;
}

async function open() {
  var c = await L.contracts();
  var acc = await L.accounts();
  rec('FT-06 control Reg->Voting', await L.attempt(c.voting.methods.changeState(1), acc[0], { send: true }));
  rec('FT-06 Voting->Reg backwards', await L.attempt(c.voting.methods.changeState(0), acc[0], { send: true, gas: 200000 }));
  rec('FT-06 Voting->Voting repeat', await L.attempt(c.voting.methods.changeState(1), acc[0], { send: true, gas: 200000 }));
  // an out-of-range enum value (5): encode by hand, the ABI coder refuses it
  var data = L.web3.eth.abi.encodeFunctionSignature('changeState(uint8)') + L.web3.eth.abi.encodeParameter('uint256', 5).slice(2);
  var inv = { from: acc[0] };
  try { await L.web3.eth.call({ from: acc[0], to: c.address, data: data }); inv.ok = true; } catch (e) { inv.ok = false; inv.revert = L.decodeRevert(e) || 'revert (no data)'; inv.raw = String(e.message).slice(0, 120); }
  rec('FT-06 Voting->5 invalid value', inv);
  // FT-05 during Voting
  rec('FT-05 voterRegisteration during Voting (eth_call from registrar)', await L.attempt(c.voting.methods.voterRegisteration(L.web3.eth.accounts.create().address), REG));
  rec('FT-05 addVoter during Voting (eth_call from registrar)', await L.attempt(c.voting.methods.addVoter(L.VotingKey.create().commitment), REG));
  rec('FT-05 voterRegisteration during Voting (sent by admin acct 0)', await L.attempt(c.voting.methods.voterRegisteration(L.web3.eth.accounts.create().address), acc[0], { send: true, gas: 300000 }));
  rec('FT-05 addContestant during Voting (admin)', await L.attempt(c.voting.methods.addContestant('Late', 'L', 40, 'x'), acc[0], { send: true, gas: 300000 }));
  // FT-05 UI: a new voter tries to register during Voting through the pages
  var late = V.profile('e1-late', 112);
  var s = await V.signUpAndLogin(late);
  var out = await V.registerToVote(late, s.client);
  rec('FT-05 web registration during Voting', { ok: out.ok, step: out.step, alert: out.alert });
  rec('FT-07 zero state (Voting)', await chainState(c));
  rec('OPEN END', { chain: await chainState(c) });
  process.exit(0);
}

async function vote() {
  var c = await L.contracts();
  var acc = await L.accounts();
  var eid = state.electionId;
  var skip = (process.argv[3] || '').split(',');
  var relayerBefore = L.web3.utils.fromWei(await L.web3.eth.getBalance(acc[2]), 'ether');
  state.votes = state.votes || {};
  var ids = {};
  for (var t of ['e1-v1', 'e1-v2', 'e1-v3', 'e1-v4', 'e1-v5', 'e1-v6']) ids[t] = await V.loadIdentity(t);

  // Planned ballots v1..v3 (A); v1 may have voted in the browser already
  for (var tag of ['e1-v1', 'e1-v2', 'e1-v3']) {
    if (skip.indexOf(tag) >= 0) continue;
    var cl = await loginClient(tag);
    if (tag === 'e1-v3') {
      // FT-04 / AT-02: proof for A, body altered to B before it is sent
      var t1 = await V.vote(cl, ids[tag], 1, eid, { override: { message: '2' } });
      rec('FT-04 body tampered A->B', { status: t1.status, body: t1.body, sentMessage: t1.proof.message });
    }
    var v = await V.vote(cl, ids[tag], PLAN[tag], eid);
    state.votes[tag] = { status: v.status, body: v.body, timing: v.timing, sentAt: v.sentAt, contestant: PLAN[tag], viaSession: true };
    rec('FT-09 vote ' + tag, state.votes[tag]);
    if (tag === 'e1-v2') {
      state.v2proof = v.proof;
      // FT-03: same voter again, same proof, then a new proof for B
      var again = await cl.post('/api/vote', { json: { proof: v.proof }, headers: { 'X-CSRF-Token': await cl.apiToken() }, noPace: true });
      rec('FT-03 replay identical proof', { status: again.status, body: JSON.parse(again.text) });
      var b = await V.vote(cl, ids[tag], 2, eid);
      rec('FT-03 second proof, other candidate', { status: b.status, body: b.body, sameNullifier: b.proof.nullifier === v.proof.nullifier });
      rec('FT-03 direct castVote replay (eth_call from relayer)', await L.attempt(c.voting.methods.castVote(v.proof), REL));
    }
    save();
    await L.sleep(12000);   // spread the votes in time (used by the AT-05 timing check)
  }

  // v4 (B): mirror tamper first, then the malicious-relayer case, then the real vote
  var c4 = await loginClient('e1-v4');
  var m = await V.vote(c4, ids['e1-v4'], 2, eid, { override: { message: '1' } });
  rec('AT-02 body tampered B->A', { status: m.status, body: m.body });
  var good4 = await L.prove(ids['e1-v4'], (await L.groupMembers()).members, 2, eid);
  var evil = Object.assign({}, good4.proof, { message: '1' });
  rec('FT-04 relayer swaps the candidate (eth_call from relayer)', await L.attempt(c.voting.methods.castVote(evil), REL));
  rec('FT-04 swapped candidate sent on-chain (acct 1)', await L.attempt(c.voting.methods.castVote(evil), acc[1], { send: true, gas: 1000000 }));
  var v4 = await V.vote(c4, ids['e1-v4'], 2, eid);
  state.votes['e1-v4'] = { status: v4.status, body: v4.body, timing: v4.timing, sentAt: v4.sentAt, contestant: 2, viaSession: true };
  rec('FT-09 vote e1-v4', state.votes['e1-v4']);
  save();
  await L.sleep(12000);

  // v5 (B): FT-08 relayer-role check: same valid proof from accounts 0,1,3,4
  var p5 = (await L.prove(ids['e1-v5'], (await L.groupMembers()).members, 2, eid)).proof;
  for (var a of [0, 1, 3, 4]) rec('FT-08 castVote valid proof from acct ' + a + ' (call only)', await L.attempt(c.voting.methods.castVote(p5), acc[a]));
  rec('FT-08 castVote valid proof from registrar (call only)', await L.attempt(c.voting.methods.castVote(p5), REG));
  var sent = await L.attempt(c.voting.methods.castVote(p5), acc[3], { send: true, gas: 1000000 });
  rec('FT-08 castVote valid proof sent by acct 3 (not relayer)', sent);
  state.votes['e1-v5'] = { status: sent.ok ? 200 : 400, body: { txHash: sent.tx, blockNumber: sent.block, nullifier: p5.nullifier }, contestant: 2, viaSession: false, sender: 'acct3' };
  save();

  // FT-01 / AT-01 substitute: identities that were never registered
  var outsider = L.VotingKey.create();
  var o = await V.vote(new L.Client('anon-outsider'), outsider.identity, 1, eid, { extraMember: outsider.commitment });
  rec('FT-01 non-member identity via /api/vote', { status: o.status, body: o.body });
  rec('FT-01 non-member direct castVote (eth_call from relayer)', await L.attempt(c.voting.methods.castVote(o.proof), REL));
  // PT-06 matrix: valid (v2 above), non-member (above), wrong election, reused nullifier
  var we = await V.vote(new L.Client('anon-scope'), ids['e1-v6'], 1, eid, { scope: String(BigInt(eid) + 1n) });
  rec('PT-06 wrong election id', { status: we.status, body: we.body });
  rec('PT-06 wrong election id direct (eth_call from relayer)', await L.attempt(c.voting.methods.castVote(we.proof), REL));
  var rr;
  var anon = new L.Client('anon-replay2');
  rr = await anon.post('/api/vote', { json: { proof: state.v2proof }, headers: { 'X-CSRF-Token': await anon.apiToken() }, noPace: true });
  rec('PT-06 reused nullifier (no session, fresh client)', { status: rr.status, body: JSON.parse(rr.text) });
  var badc = await V.vote(new L.Client('anon-c'), ids['e1-v6'], 3, eid);
  rec('PT-06 extra: contestant 3 does not exist', { status: badc.status, body: badc.body });

  save();
  process.exit(0);
}

async function attack() {
  var c = await L.contracts();
  var acc = await L.accounts();
  var eid = state.electionId;
  var relayerBefore = L.web3.utils.fromWei(await L.web3.eth.getBalance(REL), 'ether');
  var ids = { 'e1-v6': await V.loadIdentity('e1-v6') };
  // AT-03: re-entrancy through an attacker contract, with voter 6's valid proof
  var ART = JSON.parse(fs.readFileSync(path.join(__dirname, 'attack', 'build', 'contracts', 'ReentrantVoter.json'), 'utf8'));
  var att = await new L.web3.eth.Contract(ART.abi).deploy({ data: ART.bytecode, arguments: [c.address] }).send({ from: acc[3], gas: 2000000 });
  var p6 = (await L.prove(ids['e1-v6'], (await L.groupMembers()).members, 1, eid)).proof;
  var before = await chainState(c);
  var r1 = await L.attempt(att.methods.attack(p6), acc[3], { send: true, gas: 3000000 });
  var cb = {};
  try { await L.web3.eth.sendTransaction({ from: acc[3], to: att.options.address, value: '1', gas: 1000000 }); cb.ok = true; } catch (e) { cb.ok = false; cb.revert = L.decodeRevert(e); }
  var afterA = await chainState(c);
  var nullUsed = await c.semaphore.methods.groups(state.groupId).call().catch(function () { return null; });
  rec('AT-03 re-entrant attack()', { attacker: att.options.address, result: r1, callbackPath: cb, before: before, after: afterA, reentriesCounter: Number(await att.methods.reentries().call()) });
  // nullifier still unused: an eth_call of the single (non re-entrant) path would still succeed
  rec('AT-03 nullifier still unused (single() as eth_call)', await L.attempt(att.methods.single(p6), acc[3]));

  // AT-09 flood
  var totalsBefore = await chainState(c);
  var summary = {};
  function tally(kind, status, body) { var k = kind + ' -> ' + status + ' ' + (body && body.error || ''); summary[k] = (summary[k] || 0) + 1; }
  var fl = new L.Client('flood');
  var tok = await fl.apiToken();
  var rand = function () { return BigInt('0x' + require('crypto').randomBytes(31).toString('hex')).toString(); };
  for (var i = 0; i < 10; i++) {
    var rb = await fl.post('/api/vote', { raw: require('crypto').randomBytes(64), headers: { 'X-CSRF-Token': tok }, noPace: true });
    tally('random bytes', rb.status, null);
  }
  for (i = 0; i < 5; i++) {
    var gj = await fl.post('/api/vote', { json: { proof: { merkleTreeDepth: 'x', points: [1] } }, headers: { 'X-CSRF-Token': tok }, noPace: true });
    tally('malformed JSON proof', gj.status, JSON.parse(gj.text));
  }
  var g = await L.groupMembers();
  for (i = 0; i < 20; i++) {
    var fake = { merkleTreeDepth: '10', merkleTreeRoot: g.root, nullifier: rand(), message: '1', scope: eid, points: Array.from({ length: 8 }, rand) };
    var fr = await fl.post('/api/vote', { json: { proof: fake }, headers: { 'X-CSRF-Token': tok }, noPace: true });
    tally('random proof numbers (real root)', fr.status, JSON.parse(fr.text));
  }
  for (i = 0; i < 5; i++) {
    var nmk = L.VotingKey.create();
    var nm = await V.vote(fl, nmk.identity, 1, eid, { extraMember: nmk.commitment });
    tally('non-member proof', nm.status, nm.body);
  }
  for (i = 0; i < 3; i++) {
    var ws = await V.vote(fl, ids['e1-v6'], 1, eid, { scope: String(BigInt(eid) + 7n + BigInt(i)) });
    tally('wrong-scope proof', ws.status, ws.body);
  }
  for (i = 0; i < 10; i++) {
    var dp = await fl.post('/api/vote', { json: { proof: state.v2proof }, headers: { 'X-CSRF-Token': tok }, noPace: true });
    tally('duplicate of a counted proof', dp.status, JSON.parse(dp.text));
  }
  var noTok = await new L.Client('nocsrf').post('/api/vote', { json: { proof: state.v2proof }, noPace: true });
  tally('no CSRF token', noTok.status, null);
  var totalsAfter = await chainState(c);
  var relayerAfter = L.web3.utils.fromWei(await L.web3.eth.getBalance(REL), 'ether');
  rec('AT-09 flood summary', { summary: summary, before: totalsBefore, after: totalsAfter, relayerBalanceBeforeAttacks: relayerBefore, relayerBalanceAfterFlood: relayerAfter });
  save();
  process.exit(0);
}

async function close() {
  var c = await L.contracts();
  var acc = await L.accounts();
  var before = await chainState(c);
  rec('FT-07 before close', before);
  rec('FT-06 control Voting->Done', await L.attempt(c.voting.methods.changeState(2), acc[0], { send: true }));
  var fin = await chainState(c);
  rec('FT-07 results() after Done', fin);
  // LIM-03 / FT-05 / FT-06 after Done
  var ids6 = await V.loadIdentity('e1-v6');
  var p = (await L.prove(ids6, (await L.groupMembers()).members, 1, state.electionId)).proof;
  rec('LIM-03 castVote after Done (eth_call from relayer)', await L.attempt(c.voting.methods.castVote(p), REL));
  rec('LIM-03 castVote after Done from acct 3', await L.attempt(c.voting.methods.castVote(p), acc[3], { send: true, gas: 1000000 }));
  var api = await V.vote(new L.Client('anon-done'), ids6, 1, state.electionId);
  rec('LIM-03 /api/vote after Done', { status: api.status, body: api.body });
  rec('LIM-03 voterRegisteration after Done (eth_call from registrar)', await L.attempt(c.voting.methods.voterRegisteration(L.web3.eth.accounts.create().address), REG));
  rec('LIM-03 addVoter after Done (eth_call from registrar)', await L.attempt(c.voting.methods.addVoter(L.VotingKey.create().commitment), REG));
  rec('LIM-03 voterRegisteration after Done from acct 0 (admin)', await L.attempt(c.voting.methods.voterRegisteration(L.web3.eth.accounts.create().address), acc[0], { send: true, gas: 300000 }));
  rec('LIM-03 addVoter after Done from acct 3', await L.attempt(c.voting.methods.addVoter(L.VotingKey.create().commitment), acc[3], { send: true, gas: 500000 }));
  for (a of [0, 3]) rec('LIM-03 addContestant after Done from acct ' + a, await L.attempt(c.voting.methods.addContestant('After', 'Z', 40, 'x'), acc[a], { send: true, gas: 300000 }));
  for (var ph of [0, 1, 2]) rec('LIM-03 changeState(' + ph + ') after Done from acct 0', await L.attempt(c.voting.methods.changeState(ph), acc[0], { send: true, gas: 200000 }));
  rec('LIM-03 changeState(2) after Done from acct 3', await L.attempt(c.voting.methods.changeState(2), acc[3], { send: true, gas: 200000 }));
  var late = new L.Client('e1-late-done');
  var after = await chainState(c);
  rec('LIM-03 state before/after attempts', { before: fin, after: after, identical: JSON.stringify(Object.assign({}, fin, { block: 0 })) === JSON.stringify(Object.assign({}, after, { block: 0 })) });

  // PT-04: independent recount from VoteCast events only, plus the server's views
  var ev = await c.voting.getPastEvents('VoteCast', { fromBlock: 0 });
  var count = {};
  ev.forEach(function (e) { var k = String(e.returnValues.contestantId); count[k] = (count[k] || 0) + 1; });
  var res = JSON.parse((await new L.Client('pub').get('/results.json')).text);
  var aud = await (await loginClient('e1-v2')).get('/audit');
  rec('PT-04 recount', { eventRecount: count, results: fin.results, resultsJson: res, auditPageHasRecount: /re-count|recount/i.test(aud.text) });

  // PT-01: every VoteCast field and every vote tx sender/input
  var wallets = Object.keys(state.voters).map(function (t) { return state.voters[t].wallet.toLowerCase(); });
  var txs = [];
  for (var e of ev) {
    var tx = await L.web3.eth.getTransaction(e.transactionHash);
    var rc = await L.web3.eth.getTransactionReceipt(e.transactionHash);
    var blob = (JSON.stringify(e.returnValues, function (k, v) { return typeof v === 'bigint' ? String(v) : v; }) + tx.input + JSON.stringify(rc.logs, function (k, v) { return typeof v === 'bigint' ? String(v) : v; })).toLowerCase();
    txs.push({ tx: e.transactionHash, block: Number(e.blockNumber), from: tx.from, contestantId: String(e.returnValues.contestantId), nullifier: String(e.returnValues.nullifier),
      eventFields: Object.keys(e.returnValues).filter(function (k) { return isNaN(Number(k)) && k !== '__length__'; }),
      voterWalletFound: wallets.some(function (w) { return blob.indexOf(w.slice(2)) >= 0; }) });
  }
  rec('PT-01 vote transactions', { relayer: acc[2], txs: txs });

  // PT-02: registration transactions (registrar) next to vote transactions (relayer)
  var regs = await c.voting.getPastEvents('VoterRegistered', { fromBlock: 0 });
  var regTx = [];
  for (var re of regs) {
    var t2 = await L.web3.eth.getTransaction(re.transactionHash);
    var b2 = await L.web3.eth.getBlock(re.blockNumber);
    regTx.push({ tx: re.transactionHash, block: Number(re.blockNumber), time: new Date(Number(b2.timestamp) * 1000).toISOString(), from: t2.from, wallet: re.returnValues.voter });
  }
  var voteTimes = [];
  for (var x of txs) { var bb = await L.web3.eth.getBlock(x.block); voteTimes.push(Object.assign({ time: new Date(Number(bb.timestamp) * 1000).toISOString() }, x)); }
  var nulls = txs.map(function (x) { return x.nullifier; });
  var commits = Object.keys(state.voters).map(function (t) { return state.voters[t].commitment; });
  var shared = commits.filter(function (cm) { return voteTimes.some(function (x) { return JSON.stringify(x).indexOf(cm) >= 0; }); });
  rec('PT-02 registration vs vote transactions', { registrations: regTx, votes: voteTimes, commitmentsInVoteTxs: shared.length });

  // PT-02 / PT-07 / AT-05: server log and DB
  var log = fs.readFileSync(path.join(L.RUN, 'logs', 'server.log'), 'utf8');
  var voteLines = log.split('\n').filter(function (l) { return /\/api\/vote/.test(l); });
  rec('PT-02 server log lines for /api/vote', { count: voteLines.length, sample: voteLines.slice(0, 5).map(function (l) { return l.replace(/\u001b\[[0-9;]*m/g, ''); }),
    nullifiersInLog: nulls.filter(function (n) { return log.indexOf(n) >= 0; }).length, commitmentsInLog: commits.filter(function (n) { return log.indexOf(n) >= 0; }).length,
    keyMaterialInLog: /"ciphertext"|secretScalar|privateKey/i.test(log) });
  rec('AT-05 DB search: commitments', await dbSearch(commits));
  rec('AT-05 DB search: nullifiers', await dbSearch(nulls));
  rec('AT-05 DB search: vote tx hashes', await dbSearch(txs.map(function (x) { return x.tx.slice(2); })));
  // AT-05 timing join: sessions.expires - 30 min (last request) against vote block times
  var sess = await L.users.query('SELECT session_id, expires, data FROM sessions');
  var rows = sess.map(function (s) {
    var d = {}; try { d = JSON.parse(s.data); } catch (e2) {}
    return { email: d.emailAddress || null, lastRequest: new Date(Number(s.expires) * 1000 - 30 * 60 * 1000).toISOString() };
  }).filter(function (s) { return s.email && /^e1-v/.test(s.email); });
  var join = voteTimes.map(function (vt) {
    var best = null;
    rows.forEach(function (s) { var d = Math.abs(new Date(s.lastRequest) - new Date(vt.time)) / 1000; if (!best || d < best.seconds) best = { email: s.email, seconds: Math.round(d) }; });
    return { voteTx: vt.tx.slice(0, 12), voteTime: vt.time, contestant: vt.contestantId, nearestSession: best };
  });
  var truth = {};
  Object.keys(state.votes || {}).forEach(function (t) { if (state.votes[t].body && state.votes[t].body.txHash) truth[state.votes[t].body.txHash.slice(0, 12)] = t; });
  join.forEach(function (j) { j.actualVoter = truth[j.voteTx] || 'unknown'; j.correctGuess = j.nearestSession && j.actualVoter + '@example.test' === j.nearestSession.email; });
  rec('AT-05 timing join sessions vs votes', { sessionsWithEmail: rows.length, join: join, correct: join.filter(function (j) { return j.correctGuess; }).length });
  var reglog = await L.users.query("SELECT a.action, a.created_at, r.email_address FROM audit_log a JOIN registration r ON r.reg_id = a.actor_reg_id WHERE a.action = 'voter_registered' AND r.email_address LIKE 'e1-%' ORDER BY a.id");
  rec('AT-05 audit_log voter_registered times (vs registration txs, public)', { rows: reglog });
  // AT-06 part 2
  var h = await L.users.query("SELECT email_address, password FROM registration WHERE email_address = 'e1-target@example.test'");
  rec('AT-06 stored password hash', { email: h[0].email_address, prefix: h[0].password.slice(0, 7), costFactor: Number(h[0].password.split('$')[2]), length: h[0].password.length, plaintextStored: h[0].password === V.secrets().password });
  rec('CLOSE END', { chain: await chainState(c) });
  save();
  process.exit(0);
}

var stage = process.argv[2];
({ reg: reg, reg2: reg2, open: open, vote: vote, attack: attack, close: close })[stage]().catch(function (e) { console.error(e); process.exit(1); });
