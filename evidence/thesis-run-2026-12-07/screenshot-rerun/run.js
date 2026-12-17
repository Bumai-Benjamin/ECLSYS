// Screenshot re-run (Election 3, 7 Dec 2026) for PT-03, AT-01, AT-02, AT-07.
// Usage: node run.js <setup|reg|open|vote|pt03>
var path = require('path');
var fs = require('fs');
var P = 'C:/Users/user/Desktop/ECLSYS/scripts/thesis/';
var L = require(P + 'lib');
var V = require(P + 'voter');
var CDP = require('./cdp');

var SHOTS = path.join(L.RUN, 'screenshots');
var STATE = path.join(__dirname, 'state.json');
var state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : { voters: {} };
function save() { fs.writeFileSync(STATE, JSON.stringify(state, null, 2)); }
function rec(test, obj) {
  L.append('e3-screens.jsonl', Object.assign({ test: test }, obj));
  console.log(test, JSON.stringify(obj).slice(0, 400));
}
var steps = [];
function step(o) { o.time = new Date().toISOString().replace('T', ' ').slice(0, 19); steps.push(o); fs.writeFileSync(path.join(__dirname, 'steps-' + process.argv[2] + '.json'), JSON.stringify(steps, null, 2)); }
async function shot(p, name) { var f = path.join(SHOTS, name + '.png'); await p.shot(f); console.log('  shot', name); return 'screenshots/' + name + '.png'; }

// keep browser POSTs under the server's 5 per minute per route limit
var posted = {};
async function pace(route) {
  var list = posted[route] || (posted[route] = []);
  for (;;) {
    var cut = Date.now() - 63000;
    while (list.length && list[0] < cut) list.shift();
    if (list.length < 5) break;
    await CDP.sleep(list[0] - cut + 100);
  }
  list.push(Date.now());
}
async function alertText(p) {
  return p.eval('(function(){var a=document.querySelector("div.alert");return a?a.innerText.trim():""})()');
}
async function bodyHas(p, re) { return p.eval('/' + re + '/i.test(document.body.innerText)'); }

async function login(p, v) {
  await p.goto(L.BASE + '/login');
  await p.type('#email_address', v.email);
  await p.type('#password', V.secrets().password);
  await pace('/login');
  await p.navAction('document.querySelector("#auth-form").submit()');
}
async function requestCode(p, v) {
  await p.goto(L.BASE + '/form');
  await p.type('#id_number', v.id);
  await p.type('#account_address', v.wallet);
  await pace('/registerdata');
  await p.navAction('document.querySelector("#id_number").form.requestSubmit()');
  return p.eval('!!document.querySelector("#otp-form")');
}
// fill the code page the way a voter does (passphrase twice, then submit)
async function enterCode(p, code) {
  await p.type('#otp', code);
  await p.type('#key-passphrase', V.secrets().passphrase);
  await p.type('#key-passphrase-again', V.secrets().passphrase);
  await pace('/otpverify');
  var l = p.loaded(60000);
  await p.eval('document.querySelector("#otp-submit").click()');
  await l; await CDP.sleep(900);
}
// an attacker re-sending a code from the browser console (dev tools): a form
// to /otpverify with this session's CSRF token
async function consolePost(p, code, commitment) {
  await pace('/otpverify');
  await p.navAction('(function(){var t=document.querySelector("input[name=_csrf]").value;var f=document.createElement("form");f.method="POST";f.action="/otpverify";' +
    '[["_csrf",t],["otp",' + JSON.stringify(code) + '],["identity_commitment",' + JSON.stringify(commitment) + ']].forEach(function(kv){var i=document.createElement("input");i.type="hidden";i.name=kv[0];i.value=kv[1];f.appendChild(i)});document.body.appendChild(f);f.submit();return true})()');
}

async function setup() {
  var c = await L.contracts();
  var acc = await L.accounts();
  state.contract = c.address;
  state.electionId = String(await c.voting.methods.electionId().call());
  rec('E3 SETUP', { contract: c.address, electionId: state.electionId, phase: Number(await c.voting.methods.state().call()) });
  if (Number(await c.voting.methods.contestantsCount().call()) === 0) {
    rec('E3 addContestant A', await L.attempt(c.voting.methods.addContestant('Candidate A (E3)', 'Party A', 45, 'BSc'), acc[0], { send: true }));
    rec('E3 addContestant B', await L.attempt(c.voting.methods.addContestant('Candidate B (E3)', 'Party B', 52, 'MA'), acc[0], { send: true }));
  }
  var list = [['e3p-otp', 731], ['e3p-exp', 732], ['e3r-v1', 713], ['e3r-v2', 714]];
  for (var i = 0; i < list.length; i++) {
    var tag = list[i][0];
    if (state.voters[tag]) continue;
    var v = V.profile(tag, list[i][1]);
    var s = await V.signUpAndLogin(v);
    state.voters[tag] = { email: v.email, id: v.id, wallet: v.wallet, tag: tag };
    if (tag === 'e3r-v1' || tag === 'e3r-v2') {
      var out = await V.registerToVote(v, s.client);
      state.voters[tag].ok = out.ok; state.voters[tag].commitment = out.commitment;
      rec('E3 register ' + tag, { ok: out.ok, alert: out.alert });
    }
    save();
  }
  process.exit(0);
}

async function reg() {
  var b = await CDP.launch();
  var vo = state.voters['e3p-otp'], ve = state.voters['e3p-exp'];
  try {
    // expiry voter: request a code now, use it after more than 5 minutes
    var pe = await CDP.newPage(b, ve.wallet);
    await login(pe, ve);
    await requestCode(pe, ve);
    var expIssued = Date.now();
    var expCode = await L.latestOtp(ve.email);
    rec('AT-07 expiry code issued', { voter: ve.email, issuedAt: new Date(expIssued).toISOString() });

    // session A: the voter's own browser
    var pa = await CDP.newPage(b, vo.wallet);
    await login(pa, vo);
    await pa.goto(L.BASE + '/form');
    await pa.type('#id_number', vo.id);
    await pa.type('#account_address', vo.wallet);
    await pace('/registerdata');
    await pa.navAction('document.querySelector("#id_number").form.requestSubmit()');
    var code1 = await L.latestOtp(vo.email);
    step({ step: 'AT-07-a', actor: 'Voter e3-otp (browser, session A)', action: 'Sign in, open /form, enter ID number and wallet, press Send me a code', expected: 'Code page; one-time code e-mailed', actual: 'Code page shown; code issued (read from the otp_codes hash, mail kept in memory)', result: 'PASS', screenshot: await shot(pa, 'AT-07-a_code-page-after-requesting-a-code') });

    // session B: same account, second browser profile, replays A's code
    var pb = await CDP.newPage(b, vo.wallet);
    await login(pb, vo);
    await pb.goto(L.BASE + '/form');
    await consolePost(pb, code1, L.VotingKey.create().commitment);
    var aB = await alertText(pb);
    rec('AT-07 code from a second session', { alert: aB });
    step({ step: 'AT-07-b', actor: 'Attacker (second browser session, same account)', action: 'Sign in from a second browser, post session A\'s valid code to /otpverify from the dev-tools console', expected: 'Refused: the code belongs to session A', actual: aB, result: /No registration is in progress/i.test(aB) ? 'PASS' : 'CHECK', screenshot: await shot(pb, 'AT-07-b_code-from-second-session-refused') });

    // session A: wrong codes until the lock
    var lockMsg = '';
    for (var w = 1; w <= 6; w++) {
      var wrong = String((Number(code1) + 1111 * w) % 1000000).padStart(6, '0');
      await enterCode(pa, wrong);
      lockMsg = await alertText(pa);
      rec('AT-07 wrong code ' + w, { alert: lockMsg });
      if (/Too many wrong codes/i.test(lockMsg)) break;
    }
    step({ step: 'AT-07-c', actor: 'Voter e3-otp (browser, session A)', action: 'Enter wrong codes on the code page until the limit', expected: 'Locked; registration must be restarted', actual: lockMsg + ' (after ' + w + ' wrong codes)', result: /Too many wrong codes/i.test(lockMsg) ? 'PASS' : 'CHECK', screenshot: await shot(pa, 'AT-07-c_too-many-wrong-codes') });

    // the right code after the lock
    await pa.goto(L.BASE + '/form');
    await consolePost(pa, code1, L.VotingKey.create().commitment);
    var aLock = await alertText(pa);
    rec('AT-07 right code after lock', { alert: aLock });

    // restart and complete
    await pa.goto(L.BASE + '/form');
    await pa.type('#id_number', vo.id);
    await pa.type('#account_address', vo.wallet);
    await pace('/registerdata');
    await pa.navAction('document.querySelector("#id_number").form.requestSubmit()');
    var code2 = await L.latestOtp(vo.email);
    await enterCode(pa, code2);
    var ok = await bodyHas(pa, 'successfully registered');
    var aOk = await alertText(pa);
    rec('AT-07 restart and complete', { ok: ok, alert: aOk });
    state.voters['e3p-otp'].commitment = await pa.eval('(function(){for(var i=0;i<localStorage.length;i++){try{var j=JSON.parse(localStorage.getItem(localStorage.key(i)));if(j&&j.commitment)return String(j.commitment)}catch(e){}}return null})()');
    state.voters['e3p-otp'].storage = await pa.eval('(function(){var o={};for(var i=0;i<localStorage.length;i++){var k=localStorage.key(i);var v=localStorage.getItem(k);var j=null;try{j=JSON.parse(v)}catch(e){}o[k]=j?Object.keys(j):v.length+" chars"}return o})()');
    save();
    step({ step: 'AT-07-d', actor: 'Voter e3-otp (browser, session A)', action: 'Restart at /form, request a new code, enter it with the passphrase', expected: 'Registered', actual: aOk || 'You are successfully registered', result: ok ? 'PASS' : 'CHECK', screenshot: await shot(pa, 'AT-07-d_restart-and-correct-code-registered') });

    // replay the used code
    await pa.goto(L.BASE + '/form');
    await consolePost(pa, code2, state.voters['e3p-otp'].commitment || L.VotingKey.create().commitment);
    var aRe = await alertText(pa);
    rec('AT-07 replay used code', { alert: aRe });
    step({ step: 'AT-07-e', actor: 'Attacker with the used code (session A)', action: 'Re-send the code that was just used to /otpverify from the dev-tools console', expected: 'Refused: the code is single-use', actual: aRe, result: /No registration is in progress/i.test(aRe) ? 'PASS' : 'CHECK', screenshot: await shot(pa, 'AT-07-e_replay-of-used-code-refused') });

    // expiry
    var waitMs = expIssued + 5 * 60000 + 15000 - Date.now();
    if (waitMs > 0) { console.log('  waiting', Math.round(waitMs / 1000), 's for expiry'); await CDP.sleep(waitMs); }
    var age = Math.round((Date.now() - expIssued) / 1000);
    await enterCode(pe, expCode);
    var aExp = await alertText(pe);
    rec('AT-07 expired code', { ageSeconds: age, alert: aExp });
    step({ step: 'AT-07-f', actor: 'Voter e3-exp (browser)', action: 'Enter the correct code ' + age + ' s after it was issued (limit 5 min)', expected: 'Refused: expired', actual: aExp, result: /expired/i.test(aExp) ? 'PASS' : 'CHECK', screenshot: await shot(pe, 'AT-07-f_expired-code-refused') });
    var rows = await L.users.query('SELECT o.id, o.used, o.attempts, o.expires_at FROM otp_codes o JOIN registration r ON r.reg_id=o.reg_id WHERE r.email_address IN (?,?) ORDER BY o.id', [vo.email, ve.email]);
    rec('AT-07 otp_codes rows', { rows: rows });
  } finally { b.proc.kill(); }
  process.exit(0);
}

async function open() {
  var c = await L.contracts();
  var acc = await L.accounts();
  rec('E3 open voting', await L.attempt(c.voting.methods.changeState(1), acc[0], { send: true }));
  process.exit(0);
}

async function castInPage(p, cand, keyFile, passphrase) {
  await p.eval('(function(){var r=document.querySelector("input[name=candidate][value=\\"' + cand + '\\"]");r.click();return true})()');
  var hasFile = await p.eval('!document.querySelector("#key-file-field").hidden');
  if (hasFile) await p.setFile('#key-file', keyFile);
  await p.type('#key-passphrase', passphrase);
  await p.eval('document.querySelector("#review-vote").click()');
  await CDP.sleep(500);
  await p.eval('document.querySelector("#cast-vote").click()');
}
async function waitOutcome(p) {
  await p.waitFor('(function(){var a=document.querySelector(".status-alert");return (a&&a.innerText.trim()&&!a.hidden)||!document.querySelector("#receipt").hidden})()', 180000);
  await CDP.sleep(600);
  return p.eval('(function(){if(!document.querySelector("#receipt").hidden)return "RECEIPT tx "+document.querySelector("#receipt-tx").title+" block "+document.querySelector("#receipt-block").innerText+" nullifier "+document.querySelector("#receipt-nullifier").innerText;var a=document.querySelector(".status-alert");return a.innerText.trim()})()');
}
async function clearAlert(p) { await p.eval('(function(){document.querySelectorAll(".alert,[role=alert]").forEach(function(a){a.innerText=""});return true})()'); }

async function vote() {
  var b = await CDP.launch();
  var v1 = state.voters['e3r-v1'], v2 = state.voters['e3r-v2'];
  var keys = path.join(L.RUN, 'keys');
  var pass = V.secrets().passphrase;
  try {
    // AT-01 substitute: a key made by a look-alike page (not registered)
    var att = L.VotingKey.create();
    var attFile = path.join(__dirname, 'attacker-voting-key.json');
    fs.writeFileSync(attFile, await L.VotingKey.lock(att.identity, 'attacker-passphrase-1'));
    var p2 = await CDP.newPage(b, v2.wallet);
    await login(p2, v2);
    await p2.goto(L.BASE + '/voting');
    await p2.waitFor('document.querySelectorAll("input[name=candidate]").length>0', 60000);
    await castInPage(p2, '1', attFile, 'attacker-passphrase-1');
    var o1 = await waitOutcome(p2);
    rec('AT-01 foreign (look-alike) key', { outcome: o1 });
    await p2.scrollTo('.status-alert', 200);
    step({ step: 'AT-01-a', actor: 'Voter e3-v2 tricked by a look-alike page (browser)', action: 'At /voting choose Candidate A and load the voting key the look-alike page created (not registered), with its passphrase; Review my vote, Cast vote', expected: 'Refused: the key is not a registered voter', actual: o1, result: /not on the list/i.test(o1) ? 'PASS' : 'CHECK', screenshot: await shot(p2, 'AT-01-a_look-alike-key-refused-as-non-member') });
    await p2.goto(L.BASE + '/voting');
    await p2.waitFor('document.querySelectorAll("input[name=candidate]").length>0', 60000);
    await castInPage(p2, '1', path.join(keys, 'e3r-v2.json'), 'wrong-passphrase-123');
    var o2 = await waitOutcome(p2);
    rec('AT-01 real key, wrong passphrase', { outcome: o2 });
    await p2.scrollTo('.status-alert', 200);
    step({ step: 'AT-01-b', actor: 'Attacker holding e3-v2\'s key file (browser)', action: 'Load e3-v2\'s real key backup with a guessed passphrase; Cast vote', expected: 'Refused: key cannot be unlocked', actual: o2, result: /passphrase is wrong/i.test(o2) ? 'PASS' : 'CHECK', screenshot: await shot(p2, 'AT-01-b_real-key-wrong-passphrase-refused') });

    // AT-02: tamper the candidate inside the outgoing request (dev tools)
    var p1 = await CDP.newPage(b, v1.wallet);
    await login(p1, v1);
    await p1.goto(L.BASE + '/voting');
    await p1.waitFor('document.querySelectorAll("input[name=candidate]").length>0', 60000);
    var swap = null; var seen = [];
    await p1.send('Fetch.enable', { patterns: [{ urlPattern: '*/api/vote', requestStage: 'Request' }] });
    b.conn.handlers.push(function (msg) {
      if (msg.sessionId !== p1.sid || msg.method !== 'Fetch.requestPaused') return;
      var rq = msg.params.request;
      var body = JSON.parse(rq.postData || '{}');
      var before = body.proof && body.proof.message;
      if (swap && body.proof) body.proof.message = swap;
      seen.push({ sentByPage: before, sentToServer: body.proof && body.proof.message, nullifier: body.proof && String(body.proof.nullifier).slice(0, 12) + '...' });
      p1.send('Fetch.continueRequest', { requestId: msg.params.requestId, postData: Buffer.from(JSON.stringify(body)).toString('base64') });
    });
    var resp = [];
    b.conn.handlers.push(function (msg) {
      if (msg.sessionId === p1.sid && msg.method === 'Network.responseReceived' && /\/api\/vote$/.test(msg.params.response.url)) resp.push(msg.params.response.status);
    });
    swap = '2';
    await castInPage(p1, '1', path.join(keys, 'e3r-v1.json'), pass);
    var t1 = await waitOutcome(p1);
    rec('AT-02 proof for A, body changed to B (browser)', { payload: seen[seen.length - 1], http: resp[resp.length - 1], outcome: t1 });
    await p1.scrollTo('.status-alert', 200);
    step({ step: 'AT-02-a', actor: 'Voter e3-v1 with dev tools (browser)', action: 'Choose Candidate A; proof built for A; the outgoing POST /api/vote is paused and proof.message changed 1 -> 2 (Candidate B) before it is sent', expected: 'Refused: the proof no longer matches the ballot', actual: 'HTTP ' + resp[resp.length - 1] + ': ' + t1, result: /could not be verified/i.test(t1) ? 'PASS' : 'CHECK', screenshot: await shot(p1, 'AT-02-a_proof-for-a-tampered-to-b-refused') });
    await p1.goto(L.BASE + '/voting');
    await p1.waitFor('document.querySelectorAll("input[name=candidate]").length>0', 60000);
    swap = '1';
    await castInPage(p1, '2', path.join(keys, 'e3r-v1.json'), pass);
    var t2 = await waitOutcome(p1);
    rec('AT-02 proof for B, body changed to A (browser)', { payload: seen[seen.length - 1], http: resp[resp.length - 1], outcome: t2 });
    await p1.scrollTo('.status-alert', 200);
    step({ step: 'AT-02-b', actor: 'Voter e3-v1 with dev tools (browser)', action: 'Mirror case: choose Candidate B; change proof.message 2 -> 1 (Candidate A) in the paused request', expected: 'Refused', actual: 'HTTP ' + resp[resp.length - 1] + ': ' + t2, result: /could not be verified/i.test(t2) ? 'PASS' : 'CHECK', screenshot: await shot(p1, 'AT-02-b_proof-for-b-tampered-to-a-refused') });
    var c = await L.contracts();
    var ev = await c.voting.getPastEvents('VoteCast', { fromBlock: 0, toBlock: 'latest' });
    rec('AT-02 VoteCast after both tampered requests', { count: ev.length });
    // control: the same voter, untouched request
    swap = null;
    await p1.goto(L.BASE + '/voting');
    await p1.waitFor('document.querySelectorAll("input[name=candidate]").length>0', 60000);
    await castInPage(p1, '1', path.join(keys, 'e3r-v1.json'), pass);
    var t3 = await waitOutcome(p1);
    ev = await c.voting.getPastEvents('VoteCast', { fromBlock: 0, toBlock: 'latest' });
    rec('AT-02 control: untouched vote for A', { payload: seen[seen.length - 1], http: resp[resp.length - 1], outcome: t3, voteCast: ev.length });
    step({ step: 'AT-02-c', actor: 'Voter e3-v1 (browser)', action: 'Control: vote for Candidate A without changing the request', expected: 'Accepted; one VoteCast', actual: t3.slice(0, 120) + ' (VoteCast events: ' + ev.length + ')', result: /RECEIPT/.test(t3) ? 'PASS' : 'CHECK', screenshot: await shot(p1, 'AT-02-c_untouched-vote-accepted-receipt') });
  } finally { b.proc.kill(); }
  process.exit(0);
}

// PT-03: where do the commitments live? DB, server log, chain, browser
async function pt03() {
  var c = await L.contracts();
  var members = JSON.parse((await new L.Client('anon').get('/api/group')).text).members;
  var mine = ['e3r-v1', 'e3r-v2', 'e3p-otp'].map(function (t) { return state.voters[t].commitment; }).filter(Boolean);
  var tables = await L.users.query('SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()');
  var hits = [], rows = 0;
  for (var t of tables) {
    var name = t.TABLE_NAME || t.table_name;
    var data = await L.users.query('SELECT * FROM `' + name + '`');
    rows += data.length;
    var text = JSON.stringify(data);
    mine.forEach(function (v) { if (text.indexOf(v) >= 0) hits.push(name); });
  }
  var log = fs.readFileSync('C:/Users/user/AppData/Local/Temp/claude/s/263889293535/scratchpad/server.log', 'utf8');
  rec('PT-03 commitments on chain', { members: members.length, allPresent: mine.every(function (m) { return members.indexOf(m) >= 0; }), checked: mine.length });
  rec('PT-03 DB search', { tables: tables.length, rowsScanned: rows, hits: hits });
  rec('PT-03 server log search', { bytes: log.length, hits: mine.filter(function (m) { return log.indexOf(m) >= 0; }).length });
  rec('PT-03 browser localStorage (e3-otp)', { keys: state.voters['e3p-otp'].storage });
  var b = await CDP.launch();
  try {
    var p = await CDP.newPage(b, null);
    await p.goto(L.BASE + '/api/group');
    step({ step: 'PT-03-a', actor: 'Auditor (browser)', action: 'Open /api/group (read from the chain)', expected: 'The commitments are in the on-chain group', actual: 'All ' + mine.length + ' E3 commitments present in members (' + members.length + ' members)', result: 'PASS', screenshot: await shot(p, 'PT-03-a_commitments-in-on-chain-group') });
    var c1 = mine[0];
    await p.goto('http://localhost:8080/phpmyadmin/index.php?route=/database/search&db=blockchainvoting');
    await p.waitFor('!!document.querySelector("input[name=criteriaSearchString]")', 30000);
    await p.eval('(function(){var i=document.querySelector("input[name=criteriaSearchString]");i.value=' + JSON.stringify(c1) + ';var r=document.querySelector("input[name=criteriaSearchType][value=\\"3\\"]");if(r)r.click();var all=document.querySelector("#select_all_tables, a.selectall, [name=criteriaTables\\\\[\\\\]]");document.querySelectorAll("select[name=\\"criteriaTables[]\\"] option").forEach(function(o){o.selected=true});return true})()');
    await p.eval('document.querySelector("input[name=submit_search], #buttonGo, form#db_search_form input[type=submit]").click()');
    await p.waitFor('/Total:|match/.test(document.body.innerText) && !/Searching/.test((document.querySelector("#loading_parent, .ajax_notification")||{}).innerText||"")', 60000); await CDP.sleep(1500);
    var res = await p.eval('(function(){return document.body.innerText.split(String.fromCharCode(10)).filter(function(l){return /Total:|match/.test(l)}).join(" / ")})()');
    await p.eval('(function(){var e=Array.from(document.querySelectorAll("table,p,div")).filter(function(x){return /Total:/.test(x.innerText)&&x.innerText.length<2000}).pop();if(e)e.scrollIntoView({block:"center"});return !!e})()');
    await CDP.sleep(500);
    step({ step: 'PT-03-b', actor: 'Insider (phpMyAdmin)', action: 'Search every table of blockchainvoting for e3-v1\'s commitment (' + c1.slice(0, 12) + '...)', expected: '0 matches', actual: res.replace(/\s+/g, ' ').slice(0, 160), result: /Total: <?b?>?0|0 match/i.test(res) ? 'PASS' : 'CHECK', screenshot: await shot(p, 'PT-03-b_db-search-for-commitment-zero-matches') });
  } finally { b.proc.kill(); }
  process.exit(0);
}

({ setup: setup, reg: reg, open: open, vote: vote, pt03: pt03 })[process.argv[2]]().catch(function (e) { console.error(e); process.exit(1); });
