/* TST perf harness.
   - Spawns Xvfb + Firefox with a fresh profile and RDP enabled, on a free
     display and free ports, which it records in ../runs/harness.json
     (with the pids) for send.js and --attach. One harness runs from each
     checkout at a time.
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
const net = require('net');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { RDP } = require('./rdp.js');

const BASE = path.dirname(__filename);
const OUT = path.join(BASE, '..', 'runs');
const PROFILE = path.join(BASE, '..', 'ff-profile');
const STATE_FILE = path.join(OUT, 'harness.json');
// a copy of driver-ext/ that knows the control port
const DRIVER = path.join(PROFILE, 'tst-perf-driver');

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
// { pid, port, rdpPort, display, xvfbPid, firefoxPid }, as in STATE_FILE
let state;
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

function writeDriver() {
  fs.cpSync(path.join(BASE, 'driver-ext'), DRIVER, { recursive: true });
  fs.writeFileSync(path.join(DRIVER, 'config.js'),
    `const SERVER = 'http://127.0.0.1:${state.port}';\n`);
}

function saveState() {
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + '\n');
}

function readState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); }
  catch (e) { return null; }
}

// Whether process `pid` is running with `needle` in its command line
// (so a reused pid doesn't count).
function isRunning(pid, needle) {
  try { return fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes(needle); }
  catch (e) { return false; }
}

function stopBrowser({ firefoxPid, xvfbPid }, signal) {
  if (isRunning(firefoxPid, PROFILE)) process.kill(firefoxPid, signal);
  if (isRunning(xvfbPid, 'Xvfb')) process.kill(xvfbPid, signal);
}

// A port that was free a moment ago, for Firefox's debugger server.
function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer().once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

// Starts Xvfb on a free display, which it writes to fd 3 when it's ready.
function startXvfb() {
  const xvfb = spawn('Xvfb', ['-displayfd', '3', '-screen', '0', '1600x1200x24'],
    { stdio: ['ignore', 'ignore', 'ignore', 'pipe'] });
  state.xvfbPid = xvfb.pid;
  log('Xvfb started, pid', xvfb.pid);
  return new Promise((resolve, reject) => {
    let out = '';
    xvfb.stdio[3].on('data', d => {
      out += d;
      if (out.endsWith('\n')) resolve(':' + out.trim());
    });
    xvfb.once('exit', code => reject(new Error(`Xvfb exited with ${code}`)));
  });
}

process.on('unhandledRejection', e => log('unhandledRejection:', (e && e.stack) || e));
process.on('uncaughtException', e => log('uncaughtException:', (e && e.stack) || e));

const ATTACH = process.argv.includes('--attach');

async function startBrowser() {
  state.display = await startXvfb();
  state.rdpPort = await freePort();
  writePrefs();
  writeDriver();
  const firefox = spawn('firefox', [
    '--no-remote', '--new-instance',
    '--profile', PROFILE,
    '--start-debugger-server', String(state.rdpPort),
    'about:blank',
  ], {
    env: { ...process.env, DISPLAY: state.display, MOZ_ENABLE_WAYLAND: '0', MOZ_CRASHREPORTER_DISABLE: '1' },
    stdio: ['ignore',
      fs.openSync(path.join(OUT, 'firefox.stdout.log'), 'a'),
      fs.openSync(path.join(OUT, 'firefox.stderr.log'), 'a')],
  });
  state.firefoxPid = firefox.pid;
  saveState();
  log('firefox started, pid', firefox.pid);
  firefox.on('exit', code => log('firefox exited', code));

  // wait for RDP
  let greeted = null;
  for (let i = 0; i < 60; i++) {
    try { greeted = await rdp.connect(state.rdpPort); break; }
    catch (e) { await new Promise(r => setTimeout(r, 1000)); }
  }
  if (!greeted) throw new Error('could not connect to RDP');
  log('RDP connected:', JSON.stringify(greeted).slice(0, 200));
  await checkFirefox();

  const inst = await rdp.installTemporaryAddon(DRIVER);
  log('driver installed:', JSON.stringify(inst.addon && inst.addon.id));
}

async function attachBrowser() {
  const greeted = await rdp.connect(state.rdpPort);
  log('RDP re-attached:', JSON.stringify(greeted).slice(0, 120));
  await checkFirefox();
}

// Makes sure that the debugger server is our Firefox's, not another one's.
async function checkFirefox() {
  const pid = await rdp.chromeEval('Services.appinfo.processID');
  if (pid !== state.firefoxPid)
    throw new Error(`RDP port ${state.rdpPort} is Firefox pid ${pid}'s, not ${state.firefoxPid}'s`);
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
        ...state,
      })); return;
    }
    if (req.method === 'POST' && url.pathname === '/quit') {
      res.writeHead(200); res.end('bye');
      stopBrowser(state, 'SIGTERM');
      fs.rmSync(STATE_FILE, { force: true });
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

function listen(port) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server.address().port));
  });
}

async function main() {
  const old = readState();
  if (old && isRunning(old.pid, 'harness.js'))
    throw new Error(`a harness (pid ${old.pid}) is running from this checkout already; "node send.js quit" stops it`);
  if (ATTACH) {
    if (!old)
      throw new Error(`no ${STATE_FILE} to attach to`);
    // the driver polls the old control port
    state = { ...old, pid: process.pid };
    await listen(state.port);
    saveState();
    log(`control server on ${state.port}`);
    await attachBrowser();
  }
  else {
    // a Firefox and Xvfb that a harness left behind when it died
    if (old)
      stopBrowser(old, 'SIGKILL');
    state = { pid: process.pid };
    state.port = await listen(0);
    saveState();
    log(`control server on ${state.port}`);
    await startBrowser();
  }
  log(`READY: control port ${state.port}, RDP port ${state.rdpPort}, DISPLAY=${state.display}`);
}

main().catch(e => {
  log('startup failed:', e.stack || e);
  if (state && !ATTACH)
    stopBrowser(state, 'SIGKILL');
  process.exit(1);
});
