// One simulated voter through the real web workflow:
// /register -> /login -> /form -> /registerdata (OTP issued) -> OTP read from
// the DB hash -> /otpverify (registrar sends voterRegisteration + addVoter)
// The voting key is made with the same module the browser bundles
// (lib/browser/voting-key.js) and locked with a passphrase like the browser.
var fs = require('fs');
var path = require('path');
var L = require('./lib');

var CREDS = path.join(L.RUN, 'test-credentials.txt');
function secrets() {
  if (!fs.existsSync(CREDS)) {
    var rnd = function () { return require('crypto').randomBytes(9).toString('base64').replace(/[^A-Za-z0-9]/g, 'x'); };
    fs.mkdirSync(L.RUN, { recursive: true });
    fs.writeFileSync(CREDS, 'Thesis run 2026-12-07 test voters (@example.test, simulated; not real people)\n' +
      'password=' + rnd() + 'A1!\npassphrase=' + rnd() + '-key\n');
  }
  var t = fs.readFileSync(CREDS, 'utf8');
  return { password: /password=(.*)/.exec(t)[1].trim(), passphrase: /passphrase=(.*)/.exec(t)[1].trim() };
}

function profile(tag, n, extra) {
  return Object.assign({
    tag: tag,
    email: tag + '@example.test',
    id: '92071' + String(n).padStart(6, '0'),
    first: 'Test', last: tag.replace(/[^a-z0-9]/gi, ''),
    gender: n % 2 ? 'Female' : 'Male',
    dob: '1990-0' + (1 + n % 9) + '-1' + (n % 9),
    wallet: L.web3.eth.accounts.create().address
  }, extra || {});
}

// Creates the account (if needed) and logs in. Returns the client.
async function signUpAndLogin(v) {
  var s = secrets();
  var c = new L.Client(v.tag);
  var t = {};
  var t0 = L.now();
  var r = await c.postForm('/register', '/register', {
    id_number: v.id, first_name: v.first, last_name: v.last, email_address: v.email,
    gender: v.gender, Dob: v.dob, password: v.password || s.password, confirm_password: v.password || s.password
  });
  t.register = { ms: r.ms, status: r.status, alert: L.alertOf(r.text) };
  r = await c.postForm('/login', '/login', { email_address: v.email, password: v.password || s.password });
  t.login = { ms: r.ms, status: r.status, location: r.location };
  if (r.status !== 302) throw new Error(v.tag + ': login failed: ' + L.alertOf(r.text));
  t.accountMs = L.now() - t0;
  return { client: c, timing: t };
}

// Registration for voting. Returns the voter record with key + timings.
async function registerToVote(v, c) {
  var s = secrets();
  var t = { t0_form: L.stamp() };
  var T0 = L.now();
  var page = await c.get('/form');
  t.formMs = page.ms;
  // browser: make the voting key, lock it with the passphrase (PBKDF2 310k + AES-GCM)
  var k0 = L.now();
  var key = L.VotingKey.create();
  t.keyCreateMs = L.now() - k0;
  var l0 = L.now();
  var locked = await L.VotingKey.lock(key.identity, s.passphrase);
  t.keyLockMs = L.now() - l0;
  t.t1_keyReady = L.stamp();
  var r = await c.postForm('/form', '/registerdata', { id_number: v.id, account_address: v.wallet });
  t.registerdataMs = r.ms;
  t.t2_otpIssued = L.stamp();
  var alert1 = L.alertOf(r.text);
  if (!/emailverify|otp/i.test(r.text) || /alert/.test(alert1) && !/code/i.test(alert1)) {
    // a refusal page (voter-registration.ejs with an alert) rather than the OTP page
  }
  var onOtpPage = /name="otp"/.test(r.text);
  if (!onOtpPage) return { ok: false, step: 'registerdata', status: r.status, alert: alert1, timing: t };
  var o0 = L.now();
  var code = await L.latestOtp(v.email);
  t.otpReadMs = L.now() - o0;
  var token = /name="_csrf" value="([0-9a-f]+)"/.exec(r.text)[1];
  t.t3_otpRead = L.stamp();
  r = await c.post('/otpverify', { form: { _csrf: token, otp: code, identity_commitment: key.commitment } });
  t.otpverifyMs = r.ms;           // OTP check + voterRegisteration tx + addVoter tx + DB write
  t.t4_registered = L.stamp();
  t.totalMs = L.now() - T0;
  var alert2 = L.alertOf(r.text);
  var ok = /successfully registered/i.test(r.text);
  var dir = path.join(L.RUN, 'keys');
  fs.mkdirSync(dir, { recursive: true });
  if (ok) fs.writeFileSync(path.join(dir, v.tag + '.json'), locked);
  return { ok: ok, step: ok ? 'done' : 'otpverify', alert: alert2, commitment: key.commitment, identity: key.identity, timing: t, otpUsed: code };
}

async function loadIdentity(tag) {
  var s = secrets();
  var json = fs.readFileSync(path.join(L.RUN, 'keys', tag + '.json'), 'utf8');
  return L.VotingKey.unlock(json, s.passphrase);
}

// Vote like the browser: GET /api/group, prove, GET /api/csrf, POST /api/vote
// (with the voter's session cookie, as a same-origin browser request has).
async function vote(c, identity, contestantId, electionId, opts) {
  opts = opts || {};
  var t = {};
  var g0 = L.now();
  var group = JSON.parse((await c.get('/api/group')).text);
  t.groupMs = L.now() - g0;
  // extraMember: an attacker's forged group (real members + their own commitment)
  var members = opts.extraMember ? group.members.concat([opts.extraMember]) : group.members;
  var p = await L.prove(identity, members, contestantId, opts.scope || electionId);
  t.proofMs = p.ms;
  var proof = Object.assign({}, p.proof, opts.override || {});
  var token = await c.apiToken();
  var t4 = L.now();
  var r = await c.post('/api/vote', { json: { proof: proof }, headers: { 'X-CSRF-Token': token }, noPace: true });
  t.relayMs = L.now() - t4;
  var body;
  try { body = JSON.parse(r.text); } catch (e) { body = r.text.slice(0, 200); }
  return { status: r.status, body: body, proof: proof, timing: t, sentAt: L.stamp() };
}

module.exports = { secrets: secrets, profile: profile, signUpAndLogin: signUpAndLogin,
  registerToVote: registerToVote, loadIdentity: loadIdentity, vote: vote };
