// ANON-1 / ANON-2: the browser's voting key module (lib/browser/voting-key.js,
// bundled into src/js/semaphore.bundle.js), run in Node with its WebCrypto.
var expect = require('chai').expect;
// Browsers have WebCrypto as a global; Node 18 only under require('crypto')
if (!globalThis.crypto) globalThis.crypto = require('crypto').webcrypto;
var fs = require('fs');
var path = require('path');
var VotingKey = require('../../lib/browser/voting-key');
var semaphore = require('@semaphore-protocol/core');

var ROOT = path.join(__dirname, '..', '..');

describe('ANON-1 voting key', function () {
  this.timeout(60000);

  it('checkPassphrase wants 8+ characters and a matching repeat', function () {
    expect(VotingKey.checkPassphrase('short', 'short')).to.contain('at least 8');
    expect(VotingKey.checkPassphrase('long enough', 'long enougH')).to.contain('do not match');
    expect(VotingKey.checkPassphrase('long enough', 'long enough')).to.equal(null);
  });

  it('lock then unlock gives back the same identity', async function () {
    var k = VotingKey.create();
    var json = await VotingKey.lock(k.identity, 'correct horse');
    var back = await VotingKey.unlock(json, 'correct horse');
    expect(back.commitment.toString()).to.equal(k.commitment);
    expect(VotingKey.commitmentOf(json)).to.equal(k.commitment);
  });

  it('the locked key does not contain the private key', async function () {
    var k = VotingKey.create();
    var json = await VotingKey.lock(k.identity, 'correct horse');
    expect(json).not.to.contain(k.identity.export());
    expect(JSON.parse(json).iterations).to.be.at.least(310000);
  });

  it('a wrong passphrase or another file says so', async function () {
    var json = await VotingKey.lock(VotingKey.create().identity, 'correct horse');
    var err = await VotingKey.unlock(json, 'wrong horse').catch(function (e) { return e; });
    expect(err.message).to.equal('That passphrase is wrong.');
    err = await VotingKey.unlock('{"hello":1}', 'x').catch(function (e) { return e; });
    expect(err.message).to.contain('not an ECN E-Vote voting key');
  });

  it('prove makes a proof Semaphore accepts, with every value as a decimal string', async function () {
    var ids = [VotingKey.create(), VotingKey.create()];
    var members = ids.map(function (k) { return k.commitment; });
    var assets = path.join(ROOT, 'src', 'assets', 'semaphore');
    var p = await VotingKey.prove(ids[1].identity, members, 2, '777', {
      wasm: path.join(assets, 'semaphore-10.wasm'), zkey: path.join(assets, 'semaphore-10.zkey')
    });
    expect(p.message).to.equal('2');
    expect(p.scope).to.equal('777');
    expect(p.merkleTreeDepth).to.equal('10');
    expect(p.points).to.have.length(8);
    // Node's verifyProof wants numbers and BigInts, not the strings sent to the server
    expect(await semaphore.verifyProof(Object.assign({}, p, { merkleTreeDepth: Number(p.merkleTreeDepth) }))).to.equal(true);
  });

  it('the pages use the bundled build, and the circuit files are served by the app', function () {
    expect(fs.existsSync(path.join(ROOT, 'src', 'js', 'semaphore.bundle.js'))).to.equal(true);
    var src = fs.readFileSync(path.join(ROOT, 'lib', 'browser', 'voting-key.js'), 'utf8');
    expect(src).to.contain("'/assets/semaphore/semaphore-10.wasm'");
    expect(fs.existsSync(path.join(ROOT, 'src', 'assets', 'semaphore', 'semaphore-10.wasm'))).to.equal(true);
    expect(fs.existsSync(path.join(ROOT, 'src', 'assets', 'semaphore', 'semaphore-10.zkey'))).to.equal(true);
  });
});
