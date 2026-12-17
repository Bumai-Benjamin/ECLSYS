// E2E run 2, D-3: the voting key and the receipt saved in a browser belong to
// the account that saved them. Before, they were per browser, so on a shared
// computer the next voter saw the previous voter's receipt and could not vote.
var expect = require('chai').expect;
var webcrypto = require('crypto').webcrypto;
var VoteStore = require('../../src/js/vote-store');

var WALLET = '0x5646963fEC5AD7D4952a8e96ffa810804d259878';
var OTHER = '0xAc3D7cEF31771459560F9e67da2732bD6e2664d8';

function owner(wallet) {
  return VoteStore.owner(wallet, webcrypto.subtle);
}

describe('D-3 vote store: key and receipt per account', function () {
  it('gives each wallet its own tag, the same for any letter case', async function () {
    var a = await owner(WALLET);
    expect(a).to.match(/^[0-9a-f]{32}$/);
    expect(await owner(WALLET.toLowerCase())).to.equal(a);
    expect(await owner(OTHER)).not.to.equal(a);
  });

  it('does not put the wallet address itself in browser storage names', async function () {
    var a = await owner(WALLET);
    expect(VoteStore.keyName(a)).not.to.contain(WALLET.toLowerCase().slice(2));
    expect(VoteStore.receiptName('42', a)).not.to.contain(WALLET.toLowerCase().slice(2));
  });

  it('has no tag (so nothing is saved or read) without a registered wallet', async function () {
    expect(await owner(null)).to.equal(null);
    expect(await owner('')).to.equal(null);
    expect(VoteStore.keyName(null)).to.equal(null);
    expect(VoteStore.receiptName('42', null)).to.equal(null);
  });

  it('names keys and receipts per account, apart from the pending key', async function () {
    var a = await owner(WALLET);
    var b = await owner(OTHER);
    expect(VoteStore.keyName(a)).to.equal('namvoting.votingKey.' + a);
    expect(VoteStore.keyName(a)).not.to.equal(VoteStore.keyName(b));
    expect(VoteStore.keyName(a)).not.to.equal(VoteStore.PENDING);
    expect(VoteStore.receiptName('42', a)).to.equal('namvoting.receipt.42.' + a);
    expect(VoteStore.receiptName('42', a)).not.to.equal(VoteStore.receiptName('42', b));
  });

  it('tells which stored receipts are this account\'s', async function () {
    var a = await owner(WALLET);
    var b = await owner(OTHER);
    expect(VoteStore.isReceiptOf(VoteStore.receiptName('42', a), a)).to.equal(true);
    expect(VoteStore.isReceiptOf(VoteStore.receiptName('42', b), a)).to.equal(false);
    // receipts saved before this fix had no account: nobody's
    expect(VoteStore.isReceiptOf('namvoting.receipt.42', a)).to.equal(false);
    expect(VoteStore.isReceiptOf('namvoting.votingKey.' + a, a)).to.equal(false);
    expect(VoteStore.isReceiptOf(VoteStore.receiptName('42', a), null)).to.equal(false);
  });
});
