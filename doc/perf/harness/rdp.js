/* Minimal Firefox Remote Debugging Protocol client.
   Packets are `<byteLength>:<json>`. One outstanding request at a time. */
'use strict';
const net = require('net');

class RDP {
  constructor() {
    this.buf = Buffer.alloc(0);
    this.queue = Promise.resolve();
    this.waiters = []; // {predicate, resolve}
    this.log = () => {};
  }

  connect(port, host = '127.0.0.1') {
    return new Promise((resolve, reject) => {
      this.buf = Buffer.alloc(0);
      this.waiters = [];
      if (this.sock) try { this.sock.destroy(); } catch (e) {}
      this.sock = net.connect(port, host);
      this.sock.on('error', reject);
      this.sock.on('data', d => this._onData(d));
      // server greets with a packet from "root"
      this.expect(p => p.from === 'root' && p.applicationType).then(p => resolve(p));
    });
  }

  _onData(d) {
    this.buf = Buffer.concat([this.buf, d]);
    while (true) {
      const colon = this.buf.indexOf(0x3a);
      if (colon < 0) return;
      const len = parseInt(this.buf.slice(0, colon).toString(), 10);
      if (!(len >= 0)) { this.buf = Buffer.alloc(0); return; }
      if (this.buf.length < colon + 1 + len) return;
      const body = this.buf.slice(colon + 1, colon + 1 + len);
      this.buf = this.buf.slice(colon + 1 + len);
      let packet;
      try { packet = JSON.parse(body.toString()); } catch (e) { continue; }
      this.log('<-', JSON.stringify(packet).slice(0, 500));
      const i = this.waiters.findIndex(w => w.predicate(packet));
      if (i >= 0) {
        const w = this.waiters.splice(i, 1)[0];
        w.resolve(packet);
        // Handle the rest once the waiter's code has run, so that the
        // packet it expects next (chromeEval's evaluationResult) isn't
        // dropped for arriving in the same chunk.
        if (this.buf.length) {
          setImmediate(() => this._onData(Buffer.alloc(0)));
          return;
        }
      }
    }
  }

  expect(predicate, timeoutMs = 120000) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const w = { predicate, resolve: null };
      const t = setTimeout(() => {
        if (settled) return;
        settled = true;
        const i = this.waiters.indexOf(w);
        if (i >= 0) this.waiters.splice(i, 1);
        reject(new Error('RDP expect timeout'));
      }, timeoutMs);
      w.resolve = p => {
        if (settled) return;
        settled = true;
        clearTimeout(t);
        resolve(p);
      };
      this.waiters.push(w);
    });
  }

  send(packet) {
    const json = JSON.stringify(packet);
    this.log('->', json.slice(0, 500));
    this.sock.write(Buffer.byteLength(json) + ':' + json);
  }

  /* Send a request to `to`; resolve with the first packet from `to`
     (skipping obvious spontaneous events unless they match extraOk). */
  request(packet, { match, timeoutMs = 120000 } = {}) {
    const to = packet.to;
    const predicate = match || (p => p.from === to);
    const run = async () => {
      const reply = this.expect(predicate, timeoutMs);
      this.send(packet);
      const p = await reply;
      if (p.error) throw new Error(`RDP error from ${to}: ${p.error} ${p.message || ''}`);
      return p;
    };
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => {});
    return result;
  }

  async getRoot() {
    if (!this._root)
      this._root = await this.request({ to: 'root', type: 'getRoot' });
    return this._root;
  }

  async installTemporaryAddon(addonPath) {
    const root = await this.getRoot();
    return this.request(
      { to: root.addonsActor, type: 'installTemporaryAddon', addonPath, openDevTools: false },
      { match: p => p.from === root.addonsActor && (p.addon || p.error), timeoutMs: 300000 });
  }

  /* Evaluate JS in the parent-process (browser chrome) context. */
  async chromeEval(text, timeoutMs = 120000) {
    if (!this._chromeConsole) {
      const desc = await this.request({ to: 'root', type: 'getProcess', id: 0 });
      const descActor = (desc.processDescriptor || desc.form || {}).actor;
      const target = await this.request(
        { to: descActor, type: 'getTarget' },
        { match: p => p.from === descActor && (p.process || p.frame || p.error) });
      this._chromeConsole = (p => p.consoleActor)(target.process || target.frame);
    }
    const c = this._chromeConsole;
    const first = await this.request(
      { to: c, type: 'evaluateJSAsync', text, options: {} },
      { match: p => p.from === c && (p.resultID || p.error) });
    const resultID = first.resultID;
    const p = await this.expect(
      pk => pk.from === c && pk.type === 'evaluationResult' && pk.resultID === resultID,
      timeoutMs);
    if (p.topLevelAwaitRejected || p.exceptionMessage)
      throw new Error('chromeEval failed: ' + (p.exceptionMessage || 'rejected'));
    return p.result;
  }
}

module.exports = { RDP };
