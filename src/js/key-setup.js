// ANON-1: creating and saving the voter's voting key during registration.
//
// On the code page (emailverify.ejs) it makes a new Semaphore identity when
// the form is sent, locks it with the voter's passphrase and keeps it in this
// browser as "pending". Only the commitment goes to the server, in a hidden
// field; the passphrase fields have no name, so they are never sent.
//
// On the success page (voter-registration.ejs, #key-created) the pending key
// becomes the voter's key, and the voter can download a backup.
(function () {
  var PENDING = VoteStore.PENDING;

  function show(el, text) {
    el.textContent = text;
    el.hidden = !text;
  }

  var form = document.getElementById('otp-form');
  if (form) {
    form.addEventListener('submit', function (ev) {
      if (form.dataset.ready === '1') return;
      ev.preventDefault();
      var error = document.getElementById('key-error');
      var progress = document.getElementById('key-progress');
      var button = document.getElementById('otp-submit');
      var pass = document.getElementById('key-passphrase').value;
      var again = document.getElementById('key-passphrase-again').value;
      if (!window.VotingKey) return show(error, 'The voting key code did not load. Reload the page and try again.');
      var problem = VotingKey.checkPassphrase(pass, again);
      if (problem) {
        show(error, problem);
        document.getElementById('key-passphrase').focus();
        return;
      }
      show(error, '');
      button.disabled = true;
      progress.textContent = 'Creating your voting key…';
      var key = VotingKey.create();
      VotingKey.lock(key.identity, pass).then(function (json) {
        localStorage.setItem(PENDING, json);
        document.getElementById('identity_commitment').value = key.commitment;
        form.dataset.ready = '1';
        form.submit();
      }).catch(function (err) {
        button.disabled = false;
        progress.textContent = '';
        show(error, err && err.message ? err.message : 'Your voting key could not be created.');
      });
    });
  }

  var created = document.getElementById('key-created');
  if (created) {
    var button = document.getElementById('download-key');
    var saved = localStorage.getItem(PENDING);
    if (!saved) {
      button.disabled = true;
      document.getElementById('key-missing').hidden = false;
      return;
    }
    // D-3: the new key belongs to the account that just registered, so another
    // voter signing in on this computer won't get it. Without a registered
    // wallet it stays pending; the backup download still works.
    (window.ShellMe || Promise.resolve(null)).then(function (me) {
      return VoteStore.owner(me && me.wallet);
    }).then(function (owner) {
      if (!owner) return;
      localStorage.setItem(VoteStore.keyName(owner), saved);
      localStorage.removeItem(PENDING);
    }).catch(function () { /* the backup download still works */ });
    button.addEventListener('click', function () {
      var url = URL.createObjectURL(new Blob([saved], { type: 'application/json' }));
      var a = document.createElement('a');
      a.href = url;
      a.download = 'ecn-evote-voting-key.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    });
  }
})();
