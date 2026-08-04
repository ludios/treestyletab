const TST = 'treestyletab@piro.sakura.ne.jp';
const win = (await browser.windows.getAll())[0].id;
const p  = await browser.tabs.create({ url: 'about:blank', active: true, windowId: win });
const c1 = await browser.tabs.create({ url: 'about:blank', active: false, windowId: win, openerTabId: p.id });
const c2 = await browser.tabs.create({ url: 'about:blank', active: false, windowId: win, openerTabId: p.id });
await sleep(1200);
const t1 = await browser.runtime.sendMessage(TST, { type: 'get-light-tree', tab: p.id });
await browser.runtime.sendMessage(TST, { type: 'collapse-tree', tab: p.id });
await sleep(800);
const t2 = await browser.runtime.sendMessage(TST, { type: 'get-light-tree', tab: p.id });
await browser.runtime.sendMessage(TST, { type: 'expand-tree', tab: p.id });
await sleep(800);
const t3 = await browser.runtime.sendMessage(TST, { type: 'get-light-tree', tab: p.id });
// scroll far away and back, exercising the smooth scroll fast path
await browser.runtime.sendMessage(TST, { type: 'scroll', window: win, position: 0 });
await sleep(600);
await browser.runtime.sendMessage(TST, { type: 'scroll-to-tab', tab: p.id });
await sleep(800);
await browser.tabs.remove([p.id, c1.id, c2.id]);
await sleep(500);
return {
  childrenBefore: t1.children && t1.children.length,
  statesCollapsed: t2.states,
  childCollapsedState: t2.children && t2.children[0] && t2.children[0].states,
  statesExpanded: t3.states,
  childExpandedState: t3.children && t3.children[0] && t3.children[0].states,
};
