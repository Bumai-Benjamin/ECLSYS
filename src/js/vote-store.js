// E2E run 2, D-3: names for the voting key and the receipts this browser keeps
// (localStorage), per signed-in account. Each account gets an opaque tag, a
// SHA-256 hash of its registered wallet, so the names don't show the wallet.
// Nothing here is sent to the server. Runs in the browser (window.VoteStore)
// and in Node for the tests.
(function (root) {
  var KEY = 'namvoting.votingKey.';
  var RECEIPT = 'namvoting.receipt.';

  function hex(buffer) {
    return Array.prototype.map.call(new Uint8Array(buffer), function (b) {
      return ('0' + b.toString(16)).slice(-2);
    }).join('');
  }

  var api = {
    // the key made during registration, before it is given to an account
    PENDING: 'namvoting.votingKey.pending',

    // Promise of the account's tag, or of null without a registered wallet.
    owner: function (wallet, subtle) {
      subtle = subtle || (root.crypto && root.crypto.subtle);
      if (!wallet || !subtle) return Promise.resolve(null);
      var bytes = new TextEncoder().encode('namvoting.owner:' + String(wallet).toLowerCase());
      return subtle.digest('SHA-256', bytes).then(function (d) { return hex(d).slice(0, 32); });
    },

    keyName: function (owner) {
      return owner ? KEY + owner : null;
    },

    receiptName: function (electionId, owner) {
      return owner ? RECEIPT + electionId + '.' + owner : null;
    },

    isReceiptOf: function (name, owner) {
      if (!owner || name.indexOf(RECEIPT) !== 0) return false;
      var end = '.' + owner;
      return name.length > RECEIPT.length + end.length && name.slice(-end.length) === end;
    }
  };

  root.VoteStore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : this);
