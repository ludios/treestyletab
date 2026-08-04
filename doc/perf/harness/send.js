/* usage: node send.js drive <file.js> [json-params] [timeoutMs]
          node send.js chrome <file.js>
          node send.js install <path> */
'use strict';
const fs = require('fs');
const http = require('http');

function post(path, body) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = http.request({
      host: '127.0.0.1', port: 8931, path, method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) },
    }, res => {
      let out = '';
      res.on('data', c => out += c);
      res.on('end', () => resolve(out));
    });
    req.setTimeout(900000);
    req.on('error', reject);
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
  } else {
    console.error('unknown mode');
    process.exit(1);
  }
})().catch(e => { console.error(e); process.exit(1); });
