// Thesis test harness: shared helpers for the scripted elections.
// Drives the real server on http://localhost:3000 like a browser would
// (cookies, CSRF tokens, form posts), recovers OTPs from the DB hash, and talks
// to Ganache over RPC with its unlocked accounts (0 admin, 1 registrar,
// 2 relayer, 3+ unprivileged). Writes nothing outside evidence/.
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
if (!globalThis.crypto) globalThis.crypto = require('crypto').webcrypto;
var fs = require('fs');
var path = require('path');
var crypto = require('crypto');
var { Web3 } = require('web3');

var ROOT = path.join(__dirname, '..', '..');
var BASE = process.env.APP_URL || 'http://localhost:3000';
var RPC = process.env.GANACHE_RPC || 'http://127.0.0.1:7545';
var RUN = path.join(ROOT, 'evidence', 'thesis-run-2026-12-07');
var ASSETS = path.join(ROOT, 'src', 'assets', 'semaphore');
var ARTIFACTS = { wasm: path.join(ASSETS, 'semaphore-10.wasm'), zkey: path.join(ASSETS, 'semaphore-10.zkey') };
var VotingKey = require(path.join(ROOT, 'lib', 'browser', 'voting-key'));
var web3 = new Web3(RPC);

function now() { return Date.now(); }
function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
function stamp() { return new Date().toISOString(); }

// ---- evidence log -------------------------------------------------------
function logFile(name) { return path.join(RUN, 'logs', name); }
function append(name, obj) {
  fs.mkdirSync(path.join(RUN, 'logs'), { recursive: true });
  fs.appendFileSync(logFile(name), JSON.stringify(Object.assign({ at: stamp() }, obj)) + '\n');
}
function writeJson(name, obj) {
  fs.mkdirSync(path.join(RUN, 'logs'), { recursive: true });
  fs.writeFileSync(logFile(name), JSON.stringify(obj, function (k, v) { return typeof v === 'bigint' ? String(v) : v; }, 2));
}
function readJson(name, dflt) {
  try { return JSON.parse(fs.readFileSync(logFile(name), 'utf8')); } catch (e) { return dflt; }
}

// ---- rate-limit pacing (SEC-10: 5 POSTs per route per minute per IP) ---
var posted = {};
async function pace(route) {
  var list = posted[route] || (posted[route] = []);
  for (;;) {
    var cut = now() - 62000;
    while (list.length && list[0] < cut) list.shift();
    if (list.length < 5) break;
    await sleep(list[0] - cut + 50);
  }
  list.push(now());
}

// One request on a fresh connection (no keep-alive: the server closes idle
// sockets after 5 s, and a reused stale socket resets mid-request).
var http = require('http');
function httpRequest(method, url, headers, body) {
  return new Promise(function (resolve, reject) {
    var h = Object.assign({ connection: 'close' }, headers);
    if (body !== undefined) h['content-length'] = Buffer.byteLength(body);
    var req = http.request(url, { method: method, headers: h, agent: false }, function (res) {
      var chunks = [];
      res.on('data', function (d) { chunks.push(d); });
      res.on('end', function () {
        var raw = res.headers['set-cookie'] || [];
        resolve({
          status: res.statusCode,
          text: Buffer.concat(chunks).toString('utf8'),
          headers: { get: function (k) { return res.headers[k.toLowerCase()] || null; }, getSetCookie: function () { return raw; } }
        });
      });
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

// ---- a browser-like client ---------------------------------------------
function Client(name) {
  this.name = name;
  this.jar = {};
}
Client.prototype.cookie = function () {
  var jar = this.jar;
  return Object.keys(jar).map(function (k) { return k + '=' + jar[k]; }).join('; ');
};
Client.prototype.keep = function (res) {
  var set = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  var jar = this.jar;
  set.forEach(function (c) {
    var kv = c.split(';')[0];
    var i = kv.indexOf('=');
    jar[kv.slice(0, i)] = kv.slice(i + 1);
  });
};
Client.prototype.request = async function (method, url, opts) {
  opts = opts || {};
  var headers = Object.assign({}, opts.headers || {});
  if (!opts.noCookies && Object.keys(this.jar).length) headers.cookie = this.cookie();
  var body;
  if (opts.form) {
    headers['content-type'] = 'application/x-www-form-urlencoded';
    body = new URLSearchParams(opts.form).toString();
  } else if (opts.json !== undefined) {
    headers['content-type'] = 'application/json';
    body = typeof opts.json === 'string' ? opts.json : JSON.stringify(opts.json);
  } else if (opts.raw !== undefined) {
    headers['content-type'] = opts.contentType || 'application/octet-stream';
    body = opts.raw;
  }
  if (method === 'POST' && !opts.noPace) await pace(url.split('?')[0]);
  var t0 = now();
  var res;
  for (var tries = 0; ; tries++) {
    try {
      res = await httpRequest(method, BASE + url, headers, body);
      break;
    } catch (err) {
      // a dropped connection before the server saw the request; GETs are safe to repeat
      if (method !== 'GET' || tries >= 3) throw err;
      await sleep(1000);
    }
  }
  this.keep(res);
  return { status: res.status, location: res.headers.get('location'), text: res.text, ms: now() - t0 };
};
Client.prototype.get = function (url, opts) { return this.request('GET', url, opts); };
Client.prototype.post = function (url, opts) { return this.request('POST', url, opts); };
Client.prototype.csrfFrom = async function (pageUrl) {
  var r = await this.get(pageUrl);
  var m = /name="_csrf" value="([0-9a-f]+)"/.exec(r.text);
  if (!m) throw new Error('no CSRF token on ' + pageUrl + ' (HTTP ' + r.status + ')');
  return m[1];
};
Client.prototype.apiToken = async function () {
  var r = await this.get('/api/csrf');
  return JSON.parse(r.text).token;
};
Client.prototype.postForm = async function (pageUrl, postUrl, fields) {
  var token = await this.csrfFrom(pageUrl);
  return this.post(postUrl, { form: Object.assign({ _csrf: token }, fields) });
};

// The alert text a rendered page shows (alertMsg), or ''
function alertOf(html) {
  var m = /class="[^"]*alert[^"]*"[^>]*>([\s\S]*?)<\/div>/.exec(html || '');
  if (!m) {
    var m2 = /alertMsg[^>]*>([^<]+)</.exec(html || '');
    return m2 ? m2[1].trim() : '';
  }
  return m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

// ---- OTP from the DB hash (the mail transport is in memory) -------------
var users = require(path.join(ROOT, 'lib', 'users'));
async function latestOtp(email, purpose) {
  purpose = purpose || 'register_vote';
  var rows = await users.query(
    'SELECT o.reg_id, o.code_hash, o.purpose FROM otp_codes o JOIN registration r ON r.reg_id = o.reg_id ' +
    'WHERE r.email_address = ? AND o.purpose = ? ORDER BY o.id DESC LIMIT 1', [email, purpose]);
  if (!rows.length) return null;
  var r = rows[0];
  for (var i = 0; i < 1000000; i++) {
    var code = String(i).padStart(6, '0');
    var h = crypto.createHmac('sha256', process.env.OTP_PEPPER).update(r.reg_id + ':' + r.purpose + ':' + code).digest('hex');
    if (h === r.code_hash) return code;
  }
  return null;
}

// ---- chain --------------------------------------------------------------
function artifact(name) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'build', 'contracts', name + '.json'), 'utf8'));
}
async function contracts() {
  var net = String(await web3.eth.net.getId());
  var NV = artifact('NamVoting');
  var SEM = artifact('Semaphore');
  return {
    net: net,
    voting: new web3.eth.Contract(NV.abi, NV.networks[net].address),
    semaphore: new web3.eth.Contract(SEM.abi, SEM.networks[net].address),
    address: NV.networks[net].address,
    semaphoreAddress: SEM.networks[net].address
  };
}
async function accounts() { return web3.eth.getAccounts(); }

// The revert's custom-error name, decoded against the NamVoting + Semaphore ABIs
var ERRORS = null;
function errorTable() {
  if (ERRORS) return ERRORS;
  ERRORS = {};
  ['NamVoting', 'Semaphore', 'SemaphoreGroups'].forEach(function (n) {
    try {
      artifact(n).abi.filter(function (x) { return x.type === 'error'; }).forEach(function (e) {
        var sig = e.name + '(' + e.inputs.map(function (i) { return i.type; }).join(',') + ')';
        ERRORS[web3.utils.sha3(sig).slice(0, 10)] = { sig: sig, inputs: e.inputs };
      });
    } catch (x) {}
  });
  ['LeafAlreadyExists()', 'Semaphore__InvalidProof()', 'Semaphore__YouAreUsingTheSameNullifierTwice()',
    'Semaphore__MerkleTreeRootIsExpired()', 'Semaphore__MerkleTreeRootIsNotPartOfTheGroup()',
    'Semaphore__CallerIsNotTheGroupAdmin()', 'Semaphore__GroupHasNoMembers()', 'Semaphore__MerkleTreeDepthIsNotSupported()',
    'ReentrancyGuardReentrantCall()'].forEach(function (s) {
    var k = web3.utils.sha3(s).slice(0, 10);
    if (!ERRORS[k]) ERRORS[k] = { sig: s, inputs: [] };
  });
  return ERRORS;
}
function findData(err) {
  var seen = new Set();
  var out = null;
  (function walk(o, d) {
    if (!o || d > 6 || out || seen.has(o)) return;
    if (typeof o === 'string') { if (/^0x[0-9a-f]{8}/i.test(o)) out = o; return; }
    if (typeof o !== 'object') return;
    seen.add(o);
    ['data', 'innerError', 'cause', 'error', 'originalError'].forEach(function (k) { walk(o[k], d + 1); });
  })(err, 0);
  return out;
}
function decodeRevert(err) {
  var data = findData(err);
  if (data) {
    var e = errorTable()[data.slice(0, 10).toLowerCase()];
    if (e) {
      var args = '';
      try {
        if (e.inputs.length) {
          var dec = web3.eth.abi.decodeParameters(e.inputs, '0x' + data.slice(10));
          args = e.inputs.map(function (i, n) { return String(dec[n]); }).join(', ');
        }
      } catch (x) {}
      return e.sig.split('(')[0] + '(' + args + ')';
    }
    return 'revert ' + data.slice(0, 10);
  }
  return String(err && (err.reason || err.message) || err).slice(0, 160);
}

// Sends a contract call from `from`; returns {ok, tx, block, gas, revert}
async function attempt(method, from, opts) {
  opts = opts || {};
  var r = { from: from, mode: opts.send ? 'sent' : 'eth_call' };
  try {
    await method.call({ from: from });
    if (!opts.send) { r.ok = true; return r; }
  } catch (err) {
    r.ok = false;
    r.revert = decodeRevert(err);
    if (!opts.send) return r;
  }
  try {
    var rc = await method.send({ from: from, gas: opts.gas || 3000000 });
    r.ok = true;
    r.tx = rc.transactionHash;
    r.block = Number(rc.blockNumber);
    r.gas = Number(rc.gasUsed);
    delete r.revert;
  } catch (err) {
    r.ok = false;
    r.revert = r.revert || decodeRevert(err);
    var h = err && (err.receipt && err.receipt.transactionHash);
    if (h) r.tx = h;
  }
  return r;
}

// ---- voting keys and proofs (same module and circuit files as the browser)
async function groupMembers() {
  var c = new Client('anon');
  var r = await c.get('/api/group');
  return JSON.parse(r.text);
}
async function prove(identity, members, contestantId, electionId) {
  var t0 = now();
  var p = await VotingKey.prove(identity, members, contestantId, electionId, ARTIFACTS);
  return { proof: p, ms: now() - t0 };
}

function machine() {
  var os = require('os');
  return { cpu: os.cpus()[0].model, cores: os.cpus().length, ramGB: Math.round(os.totalmem() / 1073741824),
    os: os.type() + ' ' + os.release(), node: process.version };
}

module.exports = {
  ROOT: ROOT, RUN: RUN, BASE: BASE, web3: web3, VotingKey: VotingKey, ARTIFACTS: ARTIFACTS,
  Client: Client, alertOf: alertOf, latestOtp: latestOtp, contracts: contracts, accounts: accounts,
  attempt: attempt, decodeRevert: decodeRevert, groupMembers: groupMembers, prove: prove,
  append: append, writeJson: writeJson, readJson: readJson, sleep: sleep, stamp: stamp, now: now,
  users: users, machine: machine, pace: pace
};
