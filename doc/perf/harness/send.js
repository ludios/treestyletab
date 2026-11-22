/* usage: node send.js drive <file.js> [json-params] [timeoutMs]
          node send.js chrome <file.js>
          node send.js install <path>
          node send.js status
          node send.js quit
   Talks to the harness that runs from this checkout. */
'use strict';
const fs = require('fs');
const http = require('http');
const CONTROL_SOCKET = require('./control-socket.js');

// A harness started a moment ago (node harness.js &) may not have bound
// its socket yet.
const STARTING_MS = 3000;

function post(urlPath, body, deadline = Date.now() + STARTING_MS) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = http.request({
      socketPath: CONTROL_SOCKET, path: urlPath, method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) },
    }, res => {
      let out = '';
      res.on('data', c => out += c);
      res.on('end', () => resolve(out));
    });
    req.setTimeout(900000);
    req.on('error', e => {
      if (e.code === 'ECONNRESET')
        reject(new Error('the harness exited before answering; ../runs/harness.log says why'));
      else if (e.code !== 'ECONNREFUSED')
        reject(e);
      else if (Date.now() < deadline)
        setTimeout(() => post(urlPath, body, deadline).then(resolve, reject), 100);
      else
        reject(new Error('no harness is running from this checkout'));
    });
    req.end(data);
  });
}

(async () => {
  const [, , mode, arg, params, timeoutMs] = process.argv;
  if (mode === 'drive') {
    const code = fs.readFileSync(arg, 'utf8');
    const out = await post('/drive', {
      code,
      params: params ? JSON.parse(params) : {},
      timeoutMs: timeoutMs ? Number(timeoutMs) : 600000,
    });
    console.log(out);
  } else if (mode === 'chrome') {
    const code = fs.readFileSync(arg, 'utf8');
    console.log(await post('/chrome', { code }));
  } else if (mode === 'install') {
    console.log(await post('/install', { path: arg }));
  } else if (mode === 'status') {
    console.log(await post('/status', {}));
  } else if (mode === 'quit') {
    console.log(await post('/quit', {}));
  } else {
    console.error('unknown mode');
    process.exit(1);
  }
})().catch(e => { console.error(e); process.exit(1); });
