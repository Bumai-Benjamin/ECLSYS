// UI-5 to UI-8: static checks over every page (spec §8). These read the page
// files; behaviour that needs MetaMask is checked by hand (plan Task 9).
var fs = require('fs');
var path = require('path');
var expect = require('chai').expect;

var SRC = path.join(__dirname, '..', '..', 'src');
var VIEWS = path.join(SRC, 'views');

function pageFiles() {
  return fs.readdirSync(SRC).filter(function (f) { return /\.html$/.test(f); }).map(function (f) { return path.join(SRC, f); })
    .concat(fs.readdirSync(VIEWS).filter(function (f) { return /\.ejs$/.test(f); }).map(function (f) { return path.join(VIEWS, f); }));
}

// Sign-in pages have no nav (spec §2)
var NO_NAV = ['admin_login.ejs', 'login-form.ejs', 'registration-form.ejs'];

function read(f) {
  return fs.readFileSync(f, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
}

function each(fn) {
  var files = pageFiles();
  expect(files.length).to.be.at.least(16);
  files.forEach(function (f) { fn(path.basename(f), read(f)); });
}

var REMOVED_PLUGINS = ['jquery-jvectormap', 'nouislider', 'bootstrap-tagsinput', 'jasny-bootstrap',
  'bootstrap-notify', 'moment.min', 'jquery.validate', 'arrive.min'];

var TOKENS = ['--brand: #ec6363', '--brand-strong: #b93a3a', '--brand-tint: #fdecec', '--danger: #9b1c1c',
  '--success: #1e6b3a', '--warning: #8a5a00', '--warning-bg: #fff4d6', '--text: #1f2328', '--muted: #57606a',
  '--surface: #ffffff', '--page: #f6f7f9'];

describe('UI-5 page markup', function () {
  it('every page loads app.css after material-dashboard.css', function () {
    each(function (name, html) {
      var app = html.indexOf('/css/app.css');
      expect(app, name).to.be.greaterThan(-1);
      var md = html.indexOf('material-dashboard.css');
      if (md !== -1) expect(md, name).to.be.lessThan(app);
    });
  });

  it('pages with a nav have #app-shell, shell.js right after it, and data-nav', function () {
    each(function (name, html) {
      if (NO_NAV.indexOf(name) !== -1) return;
      expect(html, name).to.match(/<nav id="app-shell"[^>]*><\/nav>\s*<script src="\/js\/shell\.js"><\/script>/);
      expect(html, name).to.match(/<body[^>]+data-nav="(voter|admin|public)"[^>]+data-page="[a-z-]+"/);
    });
  });

  it('no hand-written sidebar is left', function () {
    each(function (name, html) {
      expect(html, name).not.to.match(/class="sidebar"/);
    });
  });

  it('exactly one <h1> and <html lang="en">', function () {
    each(function (name, html) {
      expect((html.match(/<h1[\s>]/g) || []).length, name).to.equal(1);
      expect(html, name).to.match(/<html lang="en">/);
    });
  });

  it('no style= attributes', function () {
    each(function (name, html) {
      expect(html, name).not.to.match(/\sstyle\s*=/i);
    });
  });

  it('no removed plugin scripts', function () {
    each(function (name, html) {
      REMOVED_PLUGINS.forEach(function (p) { expect(html, name + ' ' + p).not.to.contain(p); });
    });
  });

  it('every form field has a label or aria-label', function () {
    each(function (name, html) {
      var fields = html.match(/<(input|select|textarea)\b[^>]*>/g) || [];
      fields.forEach(function (tag) {
        if (/type="(hidden|submit|button)"/.test(tag)) return;
        if (/aria-label="[^"]+"/.test(tag)) return;
        var id = /\sid="([^"]+)"/.exec(tag);
        expect(id, name + ': ' + tag).to.not.equal(null);
        expect(html, name + ': no <label for="' + id[1] + '">').to.contain('for="' + id[1] + '"');
      });
    });
  });

  it('pages with a nav start with a skip link to #content, which exists', function () {
    each(function (name, html) {
      if (NO_NAV.indexOf(name) !== -1) return;
      var body = html.slice(html.search(/<body/));
      var firstLink = /<a\b[^>]*>/.exec(body);
      expect(firstLink && firstLink[0], name).to.match(/href="#content"/);
      expect(html, name).to.match(/id="content"/);
    });
  });

  it('app.css defines the brand tokens and wraps long words (Review Focus 4)', function () {
    var css = fs.readFileSync(path.join(SRC, 'css', 'app.css'), 'utf8');
    TOKENS.forEach(function (t) { expect(css).to.contain(t); });
    expect(css).to.contain('overflow-wrap: anywhere');
    for (var i = 0; i <= 100; i += 5) expect(css).to.contain('.bar-' + i + ' ');
    expect(css).to.contain(':focus-visible');
  });
});

describe('UI-7 voter pages', function () {
  function page(rel) { return read(path.join(SRC, rel)); }
  var APP = fs.readFileSync(path.join(SRC, 'js', 'app.js'), 'utf8');

  it('/form has the connect-wallet button, the locked address field and the ID hint', function () {
    var html = page('views/voter-registration.ejs');
    expect(html).to.match(/<button type="button"[^>]*id="use-wallet"[^>]*>Use my MetaMask wallet<\/button>/);
    expect(html).to.match(/id="account_address"[^>]*aria-describedby="wallet-hint"/);
    expect(html).to.match(/id="change-wallet"[^>]*hidden/);
    expect(html).to.match(/id="id_number"[^>]*aria-describedby="id-hint"/);
    expect(html).to.contain('11 digits, as on your Namibian ID');
  });

  it('/voting has the ballot, review button, dialog, progress line, receipt and already-voted panel', function () {
    var html = page('voting.html');
    expect(html).to.match(/<fieldset id="ballot"/);
    expect(html).to.match(/<button type="button"[^>]*id="review-vote"[^>]*disabled[^>]*>Review my vote<\/button>/);
    expect(html).to.match(/<dialog id="confirm-vote"/);
    ['confirm-text', 'cast-vote', 'cancel-vote'].forEach(function (id) { expect(html).to.contain('id="' + id + '"'); });
    expect(html).to.match(/<div id="vote-progress"[^>]*aria-live="polite"/);
    expect(html).to.match(/<section id="receipt"[^>]*hidden/);
    expect(html).to.match(/<section id="already-voted"[^>]*hidden/);
    ['receipt-tx', 'receipt-block', 'receipt-nullifier'].forEach(function (id) { expect(html).to.contain('id="' + id + '"'); });
    // ANON-2/5: the voting key fields and the anonymity statement
    ['key-passphrase', 'key-file', 'key-saved'].forEach(function (id) { expect(html).to.contain('id="' + id + '"'); });
    expect(html).to.contain('Your vote is anonymous.');
    expect(html).to.contain('js/semaphore.bundle.js');
    expect(html).to.match(/<a[^>]+href="\/audit"/);
    expect(html).to.match(/id="already-voted"[\s\S]*href="\/result"/);
  });

  it('/result has a waiting panel and a results table', function () {
    var html = page('result.html');
    expect(html).to.match(/id="results-waiting"/);
    expect(html).to.contain('Results will appear when voting closes.');
    expect(html).to.match(/<table[^>]+id="results-table"/);
  });

  it('the email-code page links back to /form', function () {
    expect(page('views/emailverify.ejs')).to.match(/<a href="\/form">Didn&#39;t get the code\? Request a new one<\/a>|<a href="\/form">Didn't get the code\? Request a new one<\/a>/);
  });

  it('app.js no longer uses the old dashboard cards or shouty copy', function () {
    expect(APP).not.to.contain("$('#test')");
    expect(APP).not.to.contain('$("#test")');
    expect(APP).not.to.contain('Election is Not Over Yet');
    expect(APP).not.to.contain('!!!');
  });
});

describe('UI-8 admin pages', function () {
  function page(rel) { return read(path.join(SRC, rel)); }

  it('/changePhase has the timeline, next-phase button and typed confirmation dialog', function () {
    var html = page('adminChangePhase.html');
    expect(html).to.match(/<ol id="phase-timeline"/);
    ['Registration', 'Voting', 'Closed'].forEach(function (stop) { expect(html).to.match(new RegExp('<li[^>]*>' + stop + '</li>')); });
    expect(html).to.match(/<button type="button"[^>]*id="next-phase"/);
    expect(html).to.match(/<p id="next-phase-explain"/);
    expect(html).to.match(/<dialog id="confirm-phase"/);
    expect(html).to.match(/<input[^>]*id="confirm-word"[^>]*aria-describedby="confirm-word-hint"/);
    expect(html).to.match(/<button[^>]*id="confirm-phase-ok"[^>]*disabled/);
    expect(html).to.contain('id="confirm-phase-cancel"');
  });

  it('/addCandidate has an error line per field, the phase lock and the success link', function () {
    var html = page('adminAddCandidate.html');
    ['name', 'party', 'age', 'qualification'].forEach(function (f) {
      expect(html).to.match(new RegExp('<p class="field-error" id="' + f + '-error"[^>]*hidden'));
    });
    expect(html).to.match(/id="candidate-form-locked"[^>]*hidden/);
    expect(html).to.contain('Candidates can only be added during Registration.');
    expect(html).to.match(/id="candidate-added"[\s\S]*Candidate added\.[\s\S]*href="\/candidateDetails"/);
  });

  it('/candidateDetails is the admin Dashboard', function () {
    var html = page('adminCandidateDetails.html');
    expect(html).to.contain('<title>Dashboard · ECN E-Vote admin</title>');
    expect(html).to.match(/<body data-nav="admin" data-page="dashboard">/);
    expect(html).to.contain('<h1>Dashboard</h1>');
  });

  it('signed-out visitors see no audit links on public pages', function () {
    ['index.html', 'result.html'].forEach(function (f) {
      var html = page(f);
      expect(html, f).to.contain('href="/audit"');
      var signedOut = html.replace(/<(\w+)\b[^>]*\sdata-signed-in hidden[^>]*>[\s\S]*?<\/\1>/g, '');
      expect(signedOut, f).not.to.contain('href="/audit"');
      expect(signedOut, f).not.to.contain('audit page');
    });
  });

  it('/candidateDetails has an empty state linking to Add candidate', function () {
    var html = page('adminCandidateDetails.html');
    expect(html).to.match(/id="candidates-empty"[\s\S]*No candidates yet\.[\s\S]*href="\/addCandidate"/);
  });

  it('/table_view shows badges and keeps the recovery form in a collapsed section', function () {
    var html = page('views/adminVoterReg.ejs');
    expect(html).to.contain('<details id="recovery-tools" class="tools">');
    expect(html).to.contain('<summary>Recovery tools</summary>');
    expect(html).to.contain('badge-mismatch');
    expect(html).to.contain('badge-yes');
    expect(html).to.contain('badge-unknown');
  });
});

describe('UI final-review fixes', function () {
  var APP = fs.readFileSync(path.join(SRC, 'js', 'app.js'), 'utf8');

  it('no server message shares the #loader id that app.js hides (review C1)', function () {
    // EJS tags contain '>' so a tag regex can't be trusted here: check the line itself
    each(function (name, html) {
      html.split(/\r?\n/).forEach(function (line) {
        if (/alertMsg/.test(line)) expect(line, name).not.to.contain('id="loader"');
      });
    });
  });

  it('the vote dialog focuses Go back, not the irreversible Cast vote (review #6)', function () {
    var html = read(path.join(SRC, 'voting.html'));
    expect(html).to.match(/<button[^>]*id="cancel-vote"[^>]*autofocus/);
    expect(html).not.to.match(/<button[^>]*id="cast-vote"[^>]*autofocus/);
  });

  it('changeState sends the phase the admin confirmed, via PhaseFlow.target (review C2)', function () {
    expect(APP).to.contain('Templates.PhaseFlow.target(');
    expect(APP).not.to.match(/var next = Number\(state\) \+ 1;/);
  });

  it('every transaction checks the contract loaded first (review I3)', function () {
    // three MetaMask transactions; the vote (ANON-3) goes through the relayer
    // and checks that the election was read instead
    expect((APP.match(/if \(!App\.contractReady\(\)\) return null;/g) || []).length).to.equal(3);
    expect(APP).to.match(/castVote: function[\s\S]*?if \(!App\.electionId\)/);
  });
});
