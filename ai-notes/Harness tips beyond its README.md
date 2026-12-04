Things learned with `doc/perf/harness/` that its README doesn't say.

Running code in TST's own context (Firefox 160, 2026-11): RDP add-on descriptors reject `getTarget`, so open a TST page from chrome (e.g. `gBrowser.addTab(WebExtensionPolicy.getByID('treestyletab@piro.sakura.ne.jp').getURL('options/options.html'), { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() })`), find it with RDP `listTabs` → tab `getTarget` → `consoleActor`, and `evaluateJSAsync` there. `mapped: { await: true }` didn't await, so wrap the body in an async function that stores its JSON result in a window global, and poll that. From that page, `browser.extension.getViews({ type: 'sidebar', windowId })[0].document` is the sidebar's DOM; rows are `.virtual-scroll-container > ul > tab-item[data-tab-id]`. Useful checks: rendered rows vs `browser.tabs.query` order (should be a contiguous slice), `.sticky-tabs-container tab-item` ids, `error`/`unhandledrejection` listeners on the sidebar. (The script that did this, `tsteval.js`, was never committed.)

Benchmark pitfalls:

- TST API `scroll` with a huge `position` reaches the end in one frame (sine easing × huge delta); pass a real target.
- With `scrollToNewTabMode` "if possible", a new tab is scrolled to only when the active tab stays in view.
- Check that the sidebar has rendered rows and follows the active tab before trusting `measure.js` numbers; at 4000 tabs it once showed 0 rows (the welcome dialog that the README mentions).
- After `cmds/populate.js`, the populated (discarded) tabs have ids 1..N and the initial about:blank tab has the highest id.

`review-commits` runs reviewers under `bwrap --unshare-pid` but shares the host network: pids are small and reused, so don't rely on them across sessions, while TCP ports and abstract unix sockets are shared (hence the harness's per-checkout control socket).
