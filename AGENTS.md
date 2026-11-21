<!-- clank-right
languages   = ["javascript"]
conventions = "upstream"
-->

# This fork

This repository is a fork of upstream Tree Style Tab (remote `origin`, branch `trunk`); the fork's work is on `prime`, which is pushed to the remote `gh`. Changes should stay upstreamable: follow the surrounding upstream code's style (2-space indentation, single quotes, `else` and `catch` on the line after the `}`, `function(` and `catch(` without a space, object values aligned with spaces, the rules in `webextensions/eslint.config.mjs`). New strings go in both `_locales/en/messages.json` and `_locales/ja/messages.json`, as upstream does; the other locales come from GitLocalize.

The user keeps 4000+ tabs in one window, so work that grows with the number of tabs on every tab event is this fork's main concern. Measure performance changes in a real Firefox with `doc/perf/harness/` (see its README), and put the before/after numbers in the commit message. `doc/perf/2026-08-tab-open-close-latency-at-4000-tabs.md` says where the time went in 2026-08; most of what remains is Firefox laying out its own tab strip, not TST.

# Project map

The extension is `webextensions/`, a Manifest V2 WebExtension with no bundler: its ES modules load as they are, importing each other by absolute paths such as `/common/common.js`.

- `background/`: the background page. `api-tabs-listener.js` receives the `browser.tabs` events, the `handle-*.js` modules react to them, `tree.js` attaches and detaches tabs, and `tree-structure.js` saves the tree to the session store and restores it.
- `sidebar/`: the tree panel, a virtually scrolled list (`scroll.js`, `sidebar-items.js`). Every change to the tabs or the tree reaches its rendering through `reserveToRenderVirtualScrollViewport({ trigger })` or `clearItemRectCache()`, so a render with no triggers means only the scroll position changed; the caches in `scroll.js` rely on that.
- `common/`: shared by both. The tab model is `TreeItem.js`, `tabs-store.js` (the tabs and windows, and queries on them) and `Window.js` (each window's tab order); `common.js` has the configs and their defaults; `tst-api.js` is the API that other add-ons use.
- `options/` is the options page; `resources/` has the icons, the group tab page and the dialogs.
- `extlib/` is generated and ignored by git: `make` fills it from the git submodules in `submodules/` and from `node_modules/`. Change a library in its submodule, not there.
- `tests/` is an in-browser suite (`tests/runner.html` in the installed extension). It isn't a check: in the harness it hangs partway through, on upstream's `trunk` too, and its hidden-tab tests need the optional `tabHide` permission.

# Before committing

In the top directory, run:

	make lint
	make

`make lint` runs eslint and jsonlint and must report 0 errors. Its 200 or so `no-dead-event-listener` warnings are there on a clean checkout too (the rule reports both ends of every listener and dispatch pair); any other warning is new. `make` regenerates `extlib/` and builds `treestyletab-we.xpi`, copying it to the top directory, where git doesn't ignore it: don't commit it, nor `webextensions/pnpm-lock.yaml` (upstream's lockfile is `package-lock.json`). `make knip` fails in this checkout, whose `node_modules` lacks `oxc-resolver`'s native binding for Linux.

To try a change in Firefox, install `webextensions/` as a temporary add-on, e.g. with the harness's `node send.js install`.
