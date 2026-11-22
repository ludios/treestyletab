/* Perf driver: long-polls the harness (its driver server) for JS to evaluate.
   Runs in the shared WebExtensions process main thread, same event loop
   as the TST background page and sidebar. */
'use strict';

// SERVER (the driver server's URL) is in config.js, which harness.js writes.
const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;

const sleep = ms => new Promise(r => setTimeout(r, ms));

// Helper available to evaluated code for shipping large binaries.
async function postBinary(path, buffer) {
  const res = await fetch(SERVER + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: buffer,
  });
  return res.status;
}

async function main() {
  // announce ourselves
  try { await fetch(SERVER + '/hello?client=driver'); } catch (e) {}
  while (true) {
    let cmd;
    try {
      const res = await fetch(SERVER + '/next', { cache: 'no-store' });
      if (res.status === 204) continue;
      if (!res.ok) { await sleep(1000); continue; }
      cmd = await res.json();
    } catch (e) {
      await sleep(1000);
      continue;
    }
    if (!cmd || !cmd.id) continue;
    let result = null, error = null;
    try {
      const fn = new AsyncFunction('params', 'postBinary', 'sleep', cmd.code);
      result = await fn(cmd.params || {}, postBinary, sleep);
      if (result === undefined) result = null;
    } catch (e) {
      error = String((e && e.stack) || e);
    }
    let body;
    try {
      body = JSON.stringify({ id: cmd.id, result, error });
    } catch (e) {
      body = JSON.stringify({ id: cmd.id, result: null, error: 'unserializable result: ' + e });
    }
    try {
      await fetch(SERVER + '/result', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
    } catch (e) {}
  }
}

main();
