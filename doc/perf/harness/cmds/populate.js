const { count = 4000, batch = 100 } = params;
const t0 = performance.now();
for (let i = 0; i < count; i += batch) {
  const n = Math.min(batch, count - i);
  await Promise.all(Array.from({ length: n }, (_, j) => browser.tabs.create({
    url: `http://example.com/page-${i + j}`,
    discarded: true,
    title: `Tab ${i + j}`,
    active: false,
  })));
}
const tabs = await browser.tabs.query({});
return { total: tabs.length, ms: Math.round(performance.now() - t0) };
