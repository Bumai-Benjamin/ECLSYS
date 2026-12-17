// E2E test helper: prints the latest live OTP for an account, found by trying
// all 1,000,000 codes against the stored HMAC (needs OTP_PEPPER). Read-only.
// Usage: node scripts/e2e/latest-otp.js <email> [purpose]
require('dotenv').config();
var crypto = require('crypto');
var users = require('../../lib/users');
var email = process.argv[2], purpose = process.argv[3] || 'register_vote';
(async function () {
  var rows = await users.query(
    'SELECT o.reg_id, o.code_hash, o.purpose FROM otp_codes o JOIN registration r ON r.reg_id = o.reg_id ' +
    'WHERE r.email_address = ? AND o.used_at IS NULL AND o.expires_at > NOW() ORDER BY o.id DESC LIMIT 1', [email]);
  if (!rows.length) { console.log('NO_LIVE_CODE'); process.exit(2); }
  var r = rows[0];
  for (var i = 0; i < 1000000; i++) {
    var code = String(i).padStart(6, '0');
    var h = crypto.createHmac('sha256', process.env.OTP_PEPPER).update(r.reg_id + ':' + r.purpose + ':' + code).digest('hex');
    if (h === r.code_hash) { console.log('OTP ' + code + ' (' + r.purpose + ')'); process.exit(0); }
  }
  console.log('NOT_FOUND'); process.exit(3);
})().catch(function (e) { console.log(e.message); process.exit(1); });
