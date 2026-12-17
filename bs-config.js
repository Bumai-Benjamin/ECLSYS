require('dotenv').config();
// fail fast instead of running with missing configuration
var missingEnv = ['DB_HOST', 'DB_USER', 'DB_NAME', 'SESSION_SECRET', 'OTP_PEPPER'].filter(function (k) { return !process.env[k]; });
if (missingEnv.length) {
  throw new Error('Missing required settings in .env: ' + missingEnv.join(', ') + ' (copy .env.example to .env)');
}

var app = require('./server').createApp();

// one line in the log: can OTP emails be sent? (logs in to SMTP, sends nothing)
require('./lib/mailer').checkAtStartup();

module.exports = {
  "server": {
    "baseDir": ["./src", "./build/contracts"],
    // Security (assessment F-3): the explicit "/node_modules" route was removed
    // (it published the whole dependency tree over HTTP). NOTE: lite-server /
    // BrowserSync still serves /node_modules as a built-in that bs-config cannot
    // disable, so this dev server must NOT be exposed on a reachable interface
    // (see docs/security/SECURITY-HARDENING.md). middleware/auth.js 404s /node_modules whenever
    // the Express app is served directly — the intended production path.
    middleware: {
      1: app,
  },
},
port:3000,
};
