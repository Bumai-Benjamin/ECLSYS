// ANON-1: registration adds the browser's identity commitment to the voter
// group, and the server never stores the commitment next to the voter.
var expect = require('chai').expect;
var h = require('./helpers');
var fakes = require('./fakes');

async function start(chain) {
  return h.startRegistration(undefined, { chain: chain });
}

describe('ANON-1 registration adds the voting key to the group', function () {
  it('the code page has the passphrase fields, a hidden commitment field and the key script', async function () {
    var reg = await start(fakes.fakeChain());
    expect(reg.res.text).to.contain('name="identity_commitment"');
    expect(reg.res.text).to.contain('id="key-passphrase"');
    // the passphrase fields have no name, so the browser never sends them
    expect(reg.res.text).not.to.match(/id="key-passphrase"[^>]*name=/);
    expect(reg.res.text).to.contain('/js/semaphore.bundle.js');
    expect(reg.res.text).to.contain('/js/key-setup.js');
  });

  it('after the OTP the wallet is registered and the commitment joins the group', async function () {
    var chain = fakes.fakeChain();
    var reg = await start(chain);
    var commitment = h.newCommitment();
    var res = await h.submitOtp(reg, h.lastOtp(reg.user.email_address), { identity_commitment: commitment });
    expect(res.text).to.contain('You are successfully registered');
    expect(res.text).to.contain('id="key-created"');
    expect(chain.calls.registerVoter).to.deep.equal([reg.wallet]);
    expect(chain.calls.addVoter).to.deep.equal([commitment]);
  });

  it('the commitment is stored nowhere in the database', async function () {
    var reg = await start(fakes.fakeChain());
    var commitment = h.newCommitment();
    await h.submitOtp(reg, h.lastOtp(reg.user.email_address), { identity_commitment: commitment });
    var tables = await h.query('SHOW TABLES');
    for (var i = 0; i < tables.length; i++) {
      var name = tables[i][Object.keys(tables[i])[0]];
      var rows = await h.query('SELECT * FROM ??', [name]);
      expect(JSON.stringify(rows), 'table ' + name).not.to.contain(commitment);
    }
  });

  it('no commitment (JavaScript off): nothing is registered and the code still works', async function () {
    var chain = fakes.fakeChain();
    var reg = await start(chain);
    var code = h.lastOtp(reg.user.email_address);
    var res = await h.submitOtp(reg, code, { identity_commitment: '' });
    expect(res.text).to.contain('could not create your voting key');
    expect(chain.calls.registerVoter).to.deep.equal([]);
    expect(chain.calls.addVoter).to.deep.equal([]);
    // the code was not used up, so the voter can retry with the key made
    var again = await h.submitOtp(reg, code);
    expect(again.text).to.contain('You are successfully registered');
  });

  ['0', '-5', 'abc', '21888242871839275222246405745257275088548364400416034343698204186575808495617'].forEach(function (bad) {
    it('a commitment of ' + bad.slice(0, 12) + ' is refused', async function () {
      var chain = fakes.fakeChain();
      var reg = await start(chain);
      var res = await h.submitOtp(reg, h.lastOtp(reg.user.email_address), { identity_commitment: bad });
      expect(res.text).to.contain('could not create your voting key');
      expect(chain.calls.addVoter).to.deep.equal([]);
    });
  });

  it('adding the key fails: DB untouched, audit entry has no details', async function () {
    var chain = fakes.fakeChain({ addVoter: function () { return Promise.reject(new Error('0x5a3f data with the commitment')); } });
    var reg = await start(chain);
    var res = await h.submitOtp(reg, h.lastOtp(reg.user.email_address));
    expect(res.text).to.contain('Nothing was saved');
    var row = (await h.query('SELECT Is_registered FROM registration WHERE reg_id = ?', [reg.user.reg_id]))[0];
    expect(row.Is_registered).to.equal('No');
    var audit = await h.query('SELECT detail FROM audit_log WHERE actor_reg_id = ? AND action = ?', [reg.user.reg_id, 'chain_add_key_failed']);
    expect(audit).to.have.length(1);
    expect(audit[0].detail || '').to.equal('');
  });
});
