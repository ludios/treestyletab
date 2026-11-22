/* The abstract unix socket where this checkout's harness listens for
   send.js. The kernel frees it when the harness dies, however it dies,
   and refuses it to a second harness from the same checkout, even one in
   another pid namespace (as long as it shares the network namespace).
   It is named after this directory's device and inode, not its path,
   which in another mount namespace can be another checkout's, or not
   this one's. */
'use strict';
const fs = require('fs');

const { dev, ino } = fs.statSync(__dirname, { bigint: true });
module.exports = `\0tst-perf-harness/${dev}-${ino}`;
