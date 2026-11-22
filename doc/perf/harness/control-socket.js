/* The abstract unix socket where this checkout's harness listens for
   send.js. The kernel frees it when the harness dies, however it dies,
   and refuses it to a second harness from the same checkout, even one in
   another pid namespace (as long as it shares the network namespace). */
'use strict';
const crypto = require('crypto');

module.exports = '\0tst-perf-harness/' +
  crypto.createHash('sha256').update(__dirname).digest('hex').slice(0, 32);
