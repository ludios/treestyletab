/* TST perf harness.
   - Spawns Xvfb + Firefox with a fresh profile and RDP enabled.
   - Installs the driver extension (temporary add-on).
   - HTTP control API for the operator:
       POST /drive    {code, params?, timeoutMs?}  -> eval in driver ext, returns {result|error}
       POST /chrome   {code}                       -> eval in browser chrome (parent process)
       POST /install  {path}                       -> installTemporaryAddon
       GET  /status
       POST /quit
   - Endpoints used by the driver extension:
       GET  /next     (long poll)   POST /result   POST /upload/<name> (binary)
*/
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn, execSync } = require('child_process');
const { RDP } = require('./rdp.js');

const PORT = 8931;
const RDP_PORT = 6100;
const DISPLAY = ':99';
const BASE = path.dirname(__filename);
const OUT = path.join(BASE, '..', 'runs');
const PROFILE = path.join(BASE, '..', 'ff-profile');

fs.mkdirSync(OUT, { recursive: true });

const logStream = fs.createWriteStream(path.join(OUT, 'harness.log'), { flags: 'a' });
function log(...args) {
  const line = `[${new Date().toISOString()}] ${args.join(' ')}`;
  console.log(line);
  logStream.write(line + '\n');
}

/* ---------------- driver command plumbing ---------------- */
let nextPoll = null;        // pending /next response
const cmdQueue = [];        // queued commands for driver
const pending = new Map();  // id -> {resolve, timer}
let cmdCounter = 1;
let driverSeen = false;

function dispatchNext() {
  if (nextPoll && cmdQueue.length) {
    const res = nextPoll; nextPoll = null;
    const cmd = cmdQueue.shift();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(cmd));
  }
}

function driveEval(code, params, timeoutMs = 600000) {
  return new Promise((resolve, reject) => {
    const id = String(cmdCounter++);
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`driver command ${id} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    pending.set(id, { resolve, timer });
    cmdQueue.push({ id, code, params });
    dispatchNext();
  });
}

/* ---------------- process management ---------------- */
let xvfb, firefox;
const rdp = new RDP();
rdp.log = (...a) => log('RDP', ...a);

function writePrefs() {
  fs.rmSync(PROFILE, { recursive: true, force: true });
  fs.mkdirSync(PROFILE, { recursive: true });
  const prefs = `
user_pref("devtools.debugger.remote-enabled", true);
user_pref("devtools.debugger.prompt-connection", false);
user_pref("devtools.chrome.enabled", true);
user_pref("browser.shell.checkDefaultBrowser", false);
user_pref("browser.sessionstore.resume_from_crash", false);
user_pref("browser.startup.page", 0);
user_pref("browser.startup.homepage", "about:blank");
user_pref("datareporting.policy.dataSubmissionEnabled", false);
user_pref("datareporting.healthreport.uploadEnabled", false);
user_pref("app.update.disabledForTesting", true);
user_pref("app.update.auto", false);
user_pref("browser.tabs.warnOnClose", false);
user_pref("browser.tabs.warnOnCloseOtherTabs", false);
user_pref("browser.warnOnQuit", false);
user_pref("extensions.geckoProfiler.acceptedExtensionIds", "tst-perf-driver@test");
user_pref("extensions.autoDisableScopes", 0);
user_pref("xpinstall.signatures.required", false);
user_pref("browser.aboutConfig.showWarning", false);
user_pref("browser.newtabpage.enabled", false);
user_pref("extensions.getAddons.cache.enabled", false);
user_pref("browser.discovery.enabled", false);
user_pref("extensions.update.enabled", false);
user_pref("browser.region.update.enabled", false);
user_pref("captivedetect.canonicalURL", "");
user_pref("network.connectivity-service.enabled", false);
user_pref("browser.preonboarding.enabled", false);
user_pref("termsofuse.bypassNotification", true);
`;
  fs.writeFileSync(path.join(PROFILE, 'user.js'), prefs);
}

process.on('unhandledRejection', e => log('unhandledRejection:', (e && e.stack) || e));
process.on('uncaughtException', e => log('uncaughtException:', (e && e.stack) || e));

const ATTACH = process.argv.includes('--attach');

async function startBrowser() {
  if (ATTACH) {
    const greeted = await rdp.connect(RDP_PORT);
    log('RDP re-attached:', JSON.stringify(greeted).slice(0, 120));
    return;
  }
  try { execSync(`pkill -f "Xvfb ${DISPLAY}" || true`); } catch (e) {}
  xvfb = spawn('Xvfb', [DISPLAY, '-screen', '0', '1600x1200x24'], { stdio: 'ignore' });
  log('Xvfb started, pid', xvfb.pid);
  await new Promise(r => setTimeout(r, 1500));

  writePrefs();
  firefox = spawn('firefox', [
    '--no-remote', '--new-instance',
    '--profile', PROFILE,
    '--start-debugger-server', String(RDP_PORT),
    'about:blank',
  ], {
    env: { ...process.env, DISPLAY, MOZ_ENABLE_WAYLAND: '0', MOZ_CRASHREPORTER_DISABLE: '1' },
    stdio: ['ignore',
      fs.openSync(path.join(OUT, 'firefox.stdout.log'), 'a'),
      fs.openSync(path.join(OUT, 'firefox.stderr.log'), 'a')],
  });
  log('firefox started, pid', firefox.pid);
  firefox.on('exit', code => log('firefox exited', code));

  // wait for RDP
  let greeted = null;
  for (let i = 0; i < 60; i++) {
    try { greeted = await rdp.connect(RDP_PORT); break; }
    catch (e) { await new Promise(r => setTimeout(r, 1000)); }
  }
  if (!greeted) throw new Error('could not connect to RDP');
  log('RDP connected:', JSON.stringify(greeted).slice(0, 200));

  const inst = await rdp.installTemporaryAddon(path.join(BASE, 'driver-ext'));
  log('driver installed:', JSON.stringify(inst.addon && inst.addon.id));
}

/* ---------------- HTTP server ---------------- */
function readBody(req, limit = 2 * 1024 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let n = 0;
    req.on('data', c => { n += c.length; if (n > limit) req.destroy(); else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (req.method === 'GET' && url.pathname === '/hello') {
      driverSeen = true; log('driver said hello');
      res.writeHead(200); res.end('hi'); return;
    }
    if (req.method === 'GET' && url.pathname === '/next') {
      driverSeen = true;
      if (nextPoll) { try { nextPoll.writeHead(204); nextPoll.end(); } catch (e) {} }
      nextPoll = res;
      res.on('close', () => { if (nextPoll === res) nextPoll = null; });
      setTimeout(() => {
        if (nextPoll === res) { nextPoll = null; try { res.writeHead(204); res.end(); } catch (e) {} }
      }, 25000);
      dispatchNext();
      return;
    }
    if (req.method === 'POST' && url.pathname === '/result') {
      const body = JSON.parse((await readBody(req)).toString());
      const p = pending.get(body.id);
      if (p) { clearTimeout(p.timer); pending.delete(body.id); p.resolve(body); }
      res.writeHead(200); res.end('ok'); return;
    }
    if (req.method === 'POST' && url.pathname.startsWith('/upload/')) {
      const name = url.pathname.slice('/upload/'.length).replace(/[^\w.-]/g, '_');
      const buf = await readBody(req);
      fs.writeFileSync(path.join(OUT, name), buf);
      log(`upload ${name}: ${buf.length} bytes`);
      res.writeHead(200); res.end('ok'); return;
    }
    if (req.method === 'POST' && url.pathname === '/drive') {
      const body = JSON.parse((await readBody(req)).toString());
      const out = await driveEval(body.code, body.params, body.timeoutMs || 600000);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(out)); return;
    }
    if (req.method === 'POST' && url.pathname === '/chrome') {
      const body = JSON.parse((await readBody(req)).toString());
      const result = await rdp.chromeEval(body.code, body.timeoutMs || 120000);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ result })); return;
    }
    if (req.method === 'POST' && url.pathname === '/install') {
      const body = JSON.parse((await readBody(req)).toString());
      const out = await rdp.installTemporaryAddon(body.path);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ addon: out.addon || null })); return;
    }
    if (url.pathname === '/status') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        driverSeen, queued: cmdQueue.length, pending: pending.size,
        firefoxPid: firefox && firefox.pid,
      })); return;
    }
    if (req.method === 'POST' && url.pathname === '/quit') {
      res.writeHead(200); res.end('bye');
      try { firefox.kill(); } catch (e) {}
      try { xvfb.kill(); } catch (e) {}
      setTimeout(() => process.exit(0), 500);
      return;
    }
    res.writeHead(404); res.end('nope');
  } catch (e) {
    log('HTTP error', url.pathname, e.stack || e);
    try {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: String(e.stack || e) }));
    } catch (e2) {}
  }
});

server.listen(PORT, '127.0.0.1', async () => {
  log(`control server on ${PORT}`);
  try {
    await startBrowser();
    log('READY');
  } catch (e) {
    log('startup failed:', e.stack || e);
    process.exit(1);
  }
});
