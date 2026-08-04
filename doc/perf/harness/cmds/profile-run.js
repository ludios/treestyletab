/* Capture a Gecko profile while performing tab open/close ops.
   Uploads the raw profile JSON to the control server. */
const { reps = 3, gapMs = 1500, name = 'profile' } = params;

await browser.geckoProfiler.start({
  bufferSize: 30000000,
  interval: 1,
  features: ['js', 'stackwalk', 'cpu', 'processcpu'],
  threads: ['GeckoMain'],
});
await sleep(1000);

async function settle(t0, capMs = 20000) {
  let quiet = 0;
  while (performance.now() - t0 < capMs) {
    const before = performance.now();
    await new Promise(r => setTimeout(r, 25));
    const lag = performance.now() - before - 25;
    if (lag < 8) { quiet++; if (quiet >= 8) return performance.now() - t0 - 200; }
    else quiet = 0;
  }
  return performance.now() - t0;
}

const out = [];
async function timeOp(opName, fn) {
  performance.mark(opName + '-start');
  const t0 = performance.now();
  await fn();
  const apiMs = performance.now() - t0;
  const settleMs = await settle(t0);
  performance.mark(opName + '-end');
  out.push({ name: opName, apiMs: Math.round(apiMs), settleMs: Math.round(settleMs) });
  await sleep(gapMs);
}

const win = (await browser.windows.getAll())[0].id;
const created = [];
for (let i = 0; i < reps; i++)
  await timeOp(`create-inactive-${i}`, async () => {
    created.push((await browser.tabs.create({ url: 'about:blank', active: false, windowId: win })).id);
  });
for (let i = 0; i < reps; i++)
  await timeOp(`create-active-${i}`, async () => {
    created.push((await browser.tabs.create({ url: 'about:blank', active: true, windowId: win })).id);
  });
for (let i = 0; i < reps; i++)
  await timeOp(`remove-${i}`, async () => {
    await browser.tabs.remove(created.pop());
  });

await sleep(500);
const buf = await browser.geckoProfiler.getProfileAsArrayBuffer();
await browser.geckoProfiler.stop();
const status = await postBinary('/upload/' + name + '.json', buf);
// cleanup
for (const id of created) { try { await browser.tabs.remove(id); } catch (e) {} }
return { uploadStatus: status, bytes: buf.byteLength, ops: out };
