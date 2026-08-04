const TST = 'treestyletab@piro.sakura.ne.jp';
try {
  const tree = await browser.runtime.sendMessage(TST, { type: 'get-light-tree', tabs: '*' });
  return { trackedTabs: Array.isArray(tree) ? tree.length : tree };
} catch (e) {
  return { error: String(e) };
}
