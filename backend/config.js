const crypto = require('crypto');

// Central place for secrets. Production never falls back to a public default:
//  - no JWT_SECRET  -> a random one is generated at startup (logins reset on restart)
//  - no ADMIN_CODE  -> admin sign-up is disabled
// Local development keeps friendly defaults.
const isProd = process.env.NODE_ENV === 'production' || !!process.env.RENDER;

let JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  if (isProd) {
    JWT_SECRET = crypto.randomBytes(48).toString('hex');
    console.warn('  WARNING: JWT_SECRET not set — using a random one; all logins reset on restart.');
  } else {
    JWT_SECRET = 'dev_secret_change_me';
  }
}

let ADMIN_CODE = process.env.ADMIN_CODE || null;
if (!ADMIN_CODE && !isProd) ADMIN_CODE = 'letmein-admin';
if (!ADMIN_CODE) console.warn('  WARNING: ADMIN_CODE not set — admin registration is disabled.');

module.exports = { JWT_SECRET, ADMIN_CODE, isProd };
