// ANON-1 / ANON-2: the voter's Semaphore identity ("voting key") in the
// browser. Bundled by `npm run build:anon` into src/js/semaphore.bundle.js,
// which exposes it as window.VotingKey.
//
// The private key never leaves the browser unencrypted. It is kept, encrypted
// with the voter's passphrase (PBKDF2 + AES-GCM), in localStorage and in a
// backup file the voter downloads. Only the identity commitment is sent to the
// server, at registration.
var semaphore = require('@semaphore-protocol/core');

var DEPTH = 10;   // D-004: every proof at depth 10 (up to 1,024 voters)
var ARTIFACTS = {
  wasm: '/assets/semaphore/semaphore-10.wasm',
  zkey: '/assets/semaphore/semaphore-10.zkey'
};
var ITERATIONS = 310000;   // OWASP 2023 for PBKDF2-HMAC-SHA256
var MIN_PASSPHRASE = 8;
var FORMAT = 'namvoting-voting-key';

function subtle() {
  var c = (typeof globalThis !== 'undefined' && globalThis.crypto) || null;
  if (!c || !c.subtle) throw new Error('This browser cannot encrypt your voting key. Use a current browser over http://localhost or https.');
  return c;
}

function toB64(bytes) {
  var s = '';
  bytes = new Uint8Array(bytes);
  for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

function fromB64(text) {
  var s = atob(text);
  var out = new Uint8Array(s.length);
  for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

async function aesKey(passphrase, salt, iterations) {
  var c = subtle();
  var base = await c.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return c.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt, iterations: iterations },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

// Problems with a new passphrase, or null
function checkPassphrase(passphrase, again) {
  if (typeof passphrase !== 'string' || passphrase.length < MIN_PASSPHRASE) {
    return 'Choose a passphrase of at least ' + MIN_PASSPHRASE + ' characters.';
  }
  if (again !== undefined && passphrase !== again) return 'The two passphrases do not match.';
  return null;
}

// A new identity: { identity, commitment (decimal string) }
function create() {
  var identity = new semaphore.Identity();
  return { identity: identity, commitment: identity.commitment.toString() };
}

// The encrypted key as a JSON string (what is stored and downloaded)
async function lock(identity, passphrase) {
  var c = subtle();
  var salt = c.getRandomValues(new Uint8Array(16));
  var iv = c.getRandomValues(new Uint8Array(12));
  var key = await aesKey(passphrase, salt, ITERATIONS);
  var secret = new TextEncoder().encode(identity.export());
  var ct = await c.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, secret);
  return JSON.stringify({
    format: FORMAT, version: 1,
    kdf: 'PBKDF2-SHA256', iterations: ITERATIONS,
    salt: toB64(salt), iv: toB64(iv), ciphertext: toB64(ct),
    commitment: identity.commitment.toString()
  });
}

// The identity from lock()'s JSON; rejects with a plain message on a wrong
// passphrase or a file that isn't a voting key.
async function unlock(json, passphrase) {
  var data;
  try { data = JSON.parse(json); } catch (e) { data = null; }
  if (!data || data.format !== FORMAT || data.version !== 1) throw new Error('That file is not an ECN E-Vote voting key.');
  var key = await aesKey(passphrase, fromB64(data.salt), data.iterations);
  var plain;
  try {
    plain = await subtle().subtle.decrypt({ name: 'AES-GCM', iv: fromB64(data.iv) }, key, fromB64(data.ciphertext));
  } catch (e) {
    throw new Error('That passphrase is wrong.');
  }
  return semaphore.Identity.import(new TextDecoder().decode(plain));
}

// The commitment stored in lock()'s JSON, without the passphrase (or null)
function commitmentOf(json) {
  try { return String(JSON.parse(json).commitment || '') || null; } catch (e) { return null; }
}

// ANON-2: a proof that `identity` is one of `members` (decimal strings, in
// group order) and votes for `contestantId` in election `electionId`. Every
// value comes back as a decimal string, as POST /api/vote takes them.
async function prove(identity, members, contestantId, electionId, artifacts) {
  var group = new semaphore.Group(members.map(function (m) { return BigInt(m); }));
  var p = await semaphore.generateProof(identity, group, BigInt(contestantId), BigInt(electionId), DEPTH, artifacts || ARTIFACTS);
  return {
    merkleTreeDepth: String(p.merkleTreeDepth),
    merkleTreeRoot: String(p.merkleTreeRoot),
    nullifier: String(p.nullifier),
    message: String(p.message),
    scope: String(p.scope),
    points: p.points.map(String)
  };
}

module.exports = {
  DEPTH: DEPTH,
  MIN_PASSPHRASE: MIN_PASSPHRASE,
  checkPassphrase: checkPassphrase,
  create: create,
  lock: lock,
  unlock: unlock,
  commitmentOf: commitmentOf,
  prove: prove
};
