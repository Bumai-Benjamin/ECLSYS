var express = require('express');
var router = express.Router();
var conn=require('../database');
var auth=require('../middleware/auth');
var otp=require('../lib/otp');
var mailer=require('../lib/mailer');
var validate=require('../lib/validate');
var errors=require('../middleware/errors');
var audit=require('../lib/audit');
var getAge = require('get-age');

var OTP_PURPOSE = 'register_vote';
var CHAIN_FAILED = "We couldn't register your wallet on the blockchain. Nothing was saved. Please try again later.";
var NO_KEY = 'Your browser could not create your voting key. Please enable JavaScript, reload this page and try again.';
// A Semaphore identity commitment: a number in the BN254 scalar field, not 0
var FIELD = 21888242871839275222246405745257275088548364400416034343698204186575808495617n;

function commitmentFrom(value) {
  if (typeof value !== 'string' || !/^[0-9]{1,78}$/.test(value)) return null;
  var n = BigInt(value);
  return n > 0n && n < FIELD ? n.toString() : null;
}

// SEC-2: voter registration is only for logged-in users
router.use(['/form', '/registerdata', '/otpverify'], auth.requireLogin);

router.get('/form', function(req, res, next) {
  res.render('voter-registration.ejs')
});

function query(sql, params) {
  return new Promise(function (resolve, reject) {
    conn.query(sql, params, function (err, rows) {
      if (err) reject(err); else resolve(rows);
    });
  });
}

// Marks the voter registered and records their wallet, both or neither.
function completeRegistration(pending) {
  return new Promise(function (resolve, reject) {
    conn.getConnection(function (err, c) {
      if (err) return reject(err);
      function fail(e) { c.rollback(function () { c.release(); reject(e); }); }
      c.beginTransaction(function (err) {
        if (err) { c.release(); return reject(err); }
        c.query('INSERT INTO registered_users SET ?', { Account_address: pending.accountAddress, Is_registered: 'Yes' }, function (err) {
          if (err) return fail(err);
          c.query('UPDATE registration SET Is_registered = ?, account_address = ? WHERE reg_id = ?',
            ['YES', pending.accountAddress, pending.regId], function (err) {
              if (err) return fail(err);
              c.commit(function (err) {
                if (err) return fail(err);
                c.release();
                resolve();
              });
            });
        });
      });
    });
  });
}

router.post('/registerdata', function(req, res, next){
    var idNumber = validate.text(req.body.id_number);
    var accountAddress = validate.text(req.body.account_address);

    // SEC-6: check the wallet address before anything is sent
    var badWallet = validate.wallet(accountAddress);
    if (badWallet) {
      return res.render('voter-registration.ejs', { alertMsg: badWallet });
    }

    // Only the logged-in user's own ID number; otherwise anyone could send
    // OTP emails to other people and try to attach a wallet to their ID.
    query('SELECT * FROM registration WHERE id_number = ? AND email_address = ?', [idNumber, req.session.emailAddress])
      .then(async function (results) {
        if (!results.length) {
          return res.render('voter-registration.ejs', { alertMsg: 'That ID number does not match your account.' });
        }
        var user = results[0];
        // D8: the column is Is_registered (it was read as is_registerd, which is always undefined)
        if (String(user.Is_registered).toUpperCase() === 'YES') {    //IF USER ALREADY REGISTERED
          return res.render('voter-registration.ejs',{alertMsg:"You are already registered. You cannot register again"});
        }
        if (getAge(user.Dob) < 18) {
          return res.send('You cannot vote as your age is less than 18');
        }
        var walletUsed = await query(
          'SELECT 1 FROM registration WHERE LOWER(account_address) = LOWER(?) AND reg_id <> ? ' +
          'UNION SELECT 1 FROM registered_users WHERE LOWER(Account_address) = LOWER(?)',
          [accountAddress, user.reg_id, accountAddress]);
        if (walletUsed.length) {
          return res.render('voter-registration.ejs', { alertMsg: 'That wallet address is already registered to another voter.' });
        }

        // SEC-4 / D7: the registration in progress belongs to this session only
        var code = await otp.issue(user.reg_id, OTP_PURPOSE);
        req.session.pendingRegistration = { regId: user.reg_id, accountAddress: accountAddress };

        try {
          await mailer.sendOtp(user.email_address, code, otp.TTL_MINUTES);
        } catch (err) {
          // SEC-7: no code-entry page for a code that never arrives. Log the
          // error code only: SMTP replies can echo what was sent.
          console.error('Sending the OTP email failed: ' + mailer.describeError(err));
          await otp.retire(user.reg_id, OTP_PURPOSE);
          delete req.session.pendingRegistration;
          return res.render('voter-registration.ejs', { alertMsg: "We couldn't send your code. Please try again in a few minutes." });
        }
        res.render('emailverify.ejs');
      })
      .catch(next);
})

router.post('/otpverify', function(req, res, next) {
    var pending = req.session.pendingRegistration;
    if (!pending) {
      return res.render('voter-registration.ejs', { alertMsg: 'No registration is in progress. Please start the registration again.' });
    }

    // ANON-1: the browser made the voter's identity and sends only its
    // commitment. It goes on-chain and is never stored next to the voter.
    var commitment = commitmentFrom(req.body.identity_commitment);
    if (!commitment) {
      return res.render('emailverify.ejs', { alertMsg: NO_KEY });
    }

    otp.verify(pending.regId, OTP_PURPOSE, req.body.otp)
      .then(async function (result) {
        if (result === 'wrong') {
          return res.render('emailverify.ejs', { alertMsg: 'That code is wrong. Please try again.' });
        }
        if (result !== 'ok') {
          delete req.session.pendingRegistration;
          var why = result === 'locked' ? 'Too many wrong codes.' : 'The code has expired.';
          return res.render('voter-registration.ejs', { alertMsg: why + ' Please start the registration again to get a new code.' });
        }
        delete req.session.pendingRegistration;

        // INT-1: chain first. If it fails nothing is saved, so the voter can
        // simply try again (Review Focus 1).
        try {
          await req.app.locals.chain.registerVoter(pending.accountAddress);
        } catch (err) {
          console.error('On-chain registration failed: ' + errors.redact(err.message));
          // The wallet goes first: if the transaction was mined anyway (e.g. the
          // receipt timed out), the admin table finds it on-chain from here.
          await audit.record(pending.regId, 'chain_register_failed', pending.accountAddress + ': ' + errors.redact(err.message));
          return res.render('voter-registration.ejs', { alertMsg: CHAIN_FAILED });
        }

        // ANON-1: the wallet is the person's registration record; the
        // commitment is what lets them vote. On failure nothing is saved in the
        // DB, so trying again registers a new key (the wallet step then reports
        // "already registered"). The error is not logged: web3 quotes the call
        // data, which contains the commitment.
        try {
          await req.app.locals.chain.addVoter(commitment);
        } catch (err) {
          console.error('Adding the voting key on-chain failed: ' + (err && err.name || 'Error'));
          await audit.record(pending.regId, 'chain_add_key_failed', '');
          return res.render('voter-registration.ejs', { alertMsg: CHAIN_FAILED });
        }

        // The wallet is now registered on-chain. If the DB write fails the two
        // disagree; record it so the admin sees it in the voter table (Review Focus 2).
        try {
          await completeRegistration(pending);
        } catch (err) {
          await audit.record(pending.regId, 'chain_db_mismatch', pending.accountAddress);
          throw err;
        }
        await audit.record(pending.regId, 'voter_registered');
        res.render('voter-registration.ejs', { alertMsg: 'You are successfully registered', keyCreated: true });
      })
      .catch(next);
})


module.exports = router;
