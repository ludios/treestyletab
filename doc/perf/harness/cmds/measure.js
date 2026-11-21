/* Measures per-op latency two ways:
   - apiMs:    browser.tabs.create/remove promise round-trip
   - settleMs: op start -> extension-process event loop quiet for 8x25ms
   The driver shares the WebExtensions process main thread with the TST
   background page AND the TST sidebar page, so settleMs captures nearly all
   TST JS + style/layout work triggered by the op. */
const { reps = 5, gapMs = 1200 } = params;

async function settle(t0, capMs = 20000) {
  let quiet = 0;
  while (performance.now() - t0 < capMs) {
    const before = performance.now();
    await new Promise(r => setTimeout(r, 25));
    const lag = performance.now() - before - 25;
    if (lag < 8) {
      quiet++;
      if (quiet >= 8) return performance.now() - t0 - 8 * 25;
    } else {
      quiet = 0;
    }
  }
  return performance.now() - t0;
}

// A window-modal dialog in the browser window (e.g. Firefox's first-run
// welcome dialog) blocks every tab switch without any error.
function assertActive(tab) {
  if (!tab.active)
    throw new Error(`tab ${tab.id} was not activated: is a modal dialog open in the browser window?`);
}

const out = [];
async function timeOp(name, fn) {
  performance.mark(name + '-start');
  const t0 = performance.now();
  const extra = (await fn(t0)) || {};
  const apiMs = performance.now() - t0;
  const settleMs = await settle(t0);
  performance.mark(name + '-end');
  out.push({ name, apiMs: Math.round(apiMs * 10) / 10, settleMs: Math.round(settleMs), ...extra });
  await sleep(gapMs);
}

const win = (await browser.windows.getAll())[0].id;
const startTabs = await browser.tabs.query({ windowId: win });
const activeTab = startTabs.find(t => t.active);

// scenario A: create at end, inactive
const aIds = [];
for (let i = 0; i < reps; i++)
  await timeOp(`A-create-end-inactive-${i}`, async () => {
    const t = await browser.tabs.create({ url: 'about:blank', active: false, windowId: win });
    aIds.push(t.id);
  });

// scenario B: create at end, active (like Ctrl+T)
const bIds = [];
for (let i = 0; i < reps; i++)
  await timeOp(`B-create-end-active-${i}`, async () => {
    const t = await browser.tabs.create({ url: 'about:blank', active: true, windowId: win });
    assertActive(t);
    bIds.push(t.id);
  });

// scenario C: create child of active tab (like middle-click a link)
const cIds = [];
for (let i = 0; i < reps; i++)
  await timeOp(`C-create-child-active-${i}`, async () => {
    const cur = (await browser.tabs.query({ windowId: win, active: true }))[0];
    const t = await browser.tabs.create({ url: 'about:blank', active: true, windowId: win, openerTabId: cur.id });
    assertActive(t);
    cIds.push(t.id);
  });

// scenario D: close active tab (successor logic fires)
for (let i = 0; i < reps; i++)
  await timeOp(`D-remove-active-${i}`, async () => {
    await browser.tabs.remove(cIds.pop());
  });

// scenario E: close inactive tab
for (let i = 0; i < reps; i++)
  await timeOp(`E-remove-inactive-${i}`, async () => {
    await browser.tabs.remove(aIds.pop());
  });

// cleanup leftover B tabs, reactivate original
for (const id of bIds) { try { await browser.tabs.remove(id); } catch (e) {} }
await sleep(500);
try { await browser.tabs.update(activeTab.id, { active: true }); } catch (e) {}
const endTabs = await browser.tabs.query({ windowId: win });
return { tabCountStart: startTabs.length, tabCountEnd: endTabs.length, ops: out };
