/* TST perf harness.
   - Spawns Xvfb + Firefox with a fresh profile and RDP enabled, on a free
     display and a free port. Both die with the harness, however it dies.
   - Installs the driver extension (temporary add-on).
   - Serves send.js on this checkout's control socket (control-socket.js),
     which keeps a second harness from starting here, and the driver on a
     free TCP port.
   - HTTP control API for the operator:
       POST /drive    {code, params?, timeoutMs?}  -> eval in driver ext, returns {result|error}
       POST /chrome   {code}                       -> eval in browser chrome (parent process)
       POST /install  {path}                       -> installTemporaryAddon
       GET  /status                                -> ports, display, pids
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
const CONTROL_SOCKET = require('./control-socket.js');

const BASE = path.dirname(__filename);
const OUT = path.join(BASE, '..', 'runs');
const PROFILE = path.join(BASE, '..', 'ff-profile');
// a copy of driver-ext/ that knows the driver server's port
const DRIVER = path.join(PROFILE, 'tst-perf-driver');

fs.mkdirSync(OUT, { recursive: true });

const logStream = fs.createWriteStream(path.join(OUT, 'harness.log'), { flags: 'a' });
function log(...args) {
  const line = `[${new Date().toISOString()}] ${args.join(' ')}`;
  console.log(line);
  // A write after quit() ended the stream would destroy it, dropping the
  // lines that it hasn't written yet.
  if (!logStream.writableEnded)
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
const info = {}; // { driverPort, rdpPort, display }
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
    `const SERVER = 'http://127.0.0.1:${info.driverPort}';\n`);
}

// Spawns a process that the kernel kills when the harness dies, at once,
// so that it's gone before another harness can take the checkout and
// wipe the profile.
function spawnChild(command, args, options) {
  return spawn('setpriv', ['--pdeathsig', 'KILL', '--', command, ...args], options);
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
  xvfb = spawnChild('Xvfb', ['-displayfd', '3', '-screen', '0', '1600x1200x24'],
    { stdio: ['ignore', 'ignore', 'ignore', 'pipe'] });
  log('Xvfb started, pid', xvfb.pid);
  return new Promise((resolve, reject) => {
    let out = '';
    xvfb.stdio[3].on('data', d => {
      out += d;
      if (out.endsWith('\n')) resolve(':' + out.trim());
    });
    xvfb.once('error', reject);
    xvfb.once('exit', code => reject(new Error(`Xvfb exited with ${code}`)));
  });
}

let stopping = false;

// Kills Firefox (it needn't save anything) and Xvfb, and waits until
// they're gone.
async function stopBrowser() {
  stopping = true;
  for (const [child, signal] of [[firefox, 'SIGKILL'], [xvfb, 'SIGTERM']]) {
    if (child && child.pid && child.exitCode === null && child.signalCode === null) {
      child.kill(signal);
      await new Promise(resolve => child.once('exit', resolve));
    }
  }
}

// Exits, freeing the control socket, once Firefox and Xvfb are gone and
// the log is written.
async function quit(status) {
  await stopBrowser();
  if (!logStream.writableEnded)
    logStream.end(() => process.exit(status));
}

process.on('unhandledRejection', e => log('unhandledRejection:', (e && e.stack) || e));
process.on('uncaughtException', e => log('uncaughtException:', (e && e.stack) || e));

async function startBrowser() {
  info.display = await startXvfb();
  info.rdpPort = await freePort();
  writePrefs();
  writeDriver();
  firefox = spawnChild('firefox', [
    '--no-remote', '--new-instance',
    '--profile', PROFILE,
    '--start-debugger-server', String(info.rdpPort),
    'about:blank',
  ], {
    env: { ...process.env, DISPLAY: info.display, MOZ_ENABLE_WAYLAND: '0', MOZ_CRASHREPORTER_DISABLE: '1' },
    stdio: ['ignore',
      fs.openSync(path.join(OUT, 'firefox.stdout.log'), 'a'),
      fs.openSync(path.join(OUT, 'firefox.stderr.log'), 'a')],
  });
  log('firefox started, pid', firefox.pid);
  // without it, the harness has nothing to drive
  firefox.on('exit', (code, signal) => {
    log('firefox exited', code, signal);
    if (!stopping)
      quit(1);
  });

  // wait for RDP
  let greeted = null;
  for (let i = 0; i < 60; i++) {
    try { greeted = await rdp.connect(info.rdpPort); break; }
    catch (e) { await new Promise(r => setTimeout(r, 1000)); }
  }
  if (!greeted) throw new Error('could not connect to RDP');
  log('RDP connected:', JSON.stringify(greeted).slice(0, 200));
  await checkFirefox();

  const inst = await rdp.installTemporaryAddon(DRIVER);
  log('driver installed:', JSON.stringify(inst.addon && inst.addon.id));
}

// Makes sure that the debugger server is our Firefox's, not another one's.
async function checkFirefox() {
  const profile = await rdp.chromeEval("Services.dirsvc.get('ProfD', Ci.nsIFile).path");
  if (profile !== PROFILE)
    throw new Error(`RDP port ${info.rdpPort} is the debugger server of a Firefox with profile ${profile}`);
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

// The operator's commands wait for this, which resolves at READY.
let setReady;
const ready = new Promise(resolve => setReady = resolve);

async function handle(req, res) {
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
    if (['/drive', '/chrome', '/install'].includes(url.pathname))
      await ready;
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
        ...info, pid: process.pid, xvfbPid: xvfb && xvfb.pid, firefoxPid: firefox && firefox.pid,
      })); return;
    }
    if (req.method === 'POST' && url.pathname === '/quit') {
      await stopBrowser();
      res.writeHead(200); res.end('bye');
      quit(0);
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
}

const controlServer = http.createServer(handle); // for send.js
const driverServer = http.createServer(handle);

function listen(server, address) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(address, () => {
      server.off('error', reject);
      resolve(server.address());
    });
  });
}

async function main() {
  try {
    await listen(controlServer, CONTROL_SOCKET);
  }
  catch (e) {
    if (e.code === 'EADDRINUSE')
      throw new Error('a harness is running from this checkout already; "node send.js quit" stops it');
    throw e;
  }
  info.driverPort = (await listen(driverServer, { host: '127.0.0.1', port: 0 })).port;
  log(`driver server on ${info.driverPort}`);
  await startBrowser();
  log(`READY: RDP port ${info.rdpPort}, DISPLAY=${info.display}`);
  setReady();
}

main().catch(e => {
  log('startup failed:', e.stack || e);
  quit(1);
});
