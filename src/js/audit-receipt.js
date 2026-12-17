// ANON-5: on the audit page, marks the vote whose nullifier matches a receipt
// saved in this browser when the voter voted. Done here rather than on the
// server, so the server never learns which vote a signed-in visitor looks for.
// D-3: only the signed-in account's receipts count, so on a shared computer
// nobody sees another voter's vote marked as theirs.
(function () {
  function mark(owner) {
    var mine = {};
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (!VoteStore.isReceiptOf(k, owner)) continue;
      try {
        var r = JSON.parse(localStorage.getItem(k));
        if (r && r.nullifier) mine[String(r.nullifier)] = true;
      } catch (e) { /* not a receipt */ }
    }
    var rows = document.querySelectorAll('tr[data-nullifier]');
    var first = null;
    for (var j = 0; j < rows.length; j++) {
      if (!mine[rows[j].getAttribute('data-nullifier')]) continue;
      rows[j].classList.add('is-mine');
      var badge = document.createElement('strong');
      badge.className = 'mine-badge';
      badge.textContent = 'Your vote · ';
      var cell = rows[j].cells[1];
      cell.insertBefore(badge, cell.firstChild);
      if (!first) first = rows[j];
    }
    if (first) first.scrollIntoView({ block: 'center' });
  }

  (window.ShellMe || Promise.resolve(null)).then(function (me) {
    return VoteStore.owner(me && me.wallet);
  }).then(function (owner) {
    if (owner) mark(owner);
  }).catch(function () { /* nothing to mark */ });
})();
