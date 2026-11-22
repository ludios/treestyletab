# TST performance harness

Drives a real Firefox with TST and thousands of tabs, measures tab
open/close latency, and captures/analyzes Gecko profiles with per-operation
attribution. Used for the 2026-08 investigation
([../2026-08-tab-open-close-latency-at-4000-tabs.md](../2026-08-tab-open-close-latency-at-4000-tabs.md)).
Requires only Node.js (22 or later), Python 3, Xvfb, Firefox and (from
util-linux) `setpriv`, on Linux. `firefox` on `PATH` must exec the
browser, as Mozilla's builds and NixOS's wrapper do, not fork it: the
harness takes the process it spawns to be Firefox, and that's the one
that it kills and that dies with it.

## How it works

- `harness.js` spawns Xvfb and Firefox with a fresh profile
  (remote debugging enabled, prefs preconfigured), then installs
  `driver-ext/` as a temporary add-on over the remote debugging protocol
  (`rdp.js` is a minimal RDP client — temporary add-ons need no signing,
  so release Firefox works). Firefox's debugger server and Xvfb take
  whatever port and display are free, and both die with the harness,
  however it dies. `send.js` talks to it over an abstract unix socket
  named after its checkout (`control-socket.js`), so harnesses in
  different checkouts (a reviewer's clone, say) never cross, and a
  second harness from the same checkout refuses to start.
- `driver-ext/` long-polls the harness (on a TCP port that harness.js
  writes into a copy of it) and evaluates JS sent to it.
  It has the `tabs` and `geckoProfiler` permissions and a CSP with
  `unsafe-eval`. Crucially it runs in the same WebExtensions process main
  thread as the TST background page *and* the TST sidebar, so its
  `performance.mark()` calls land on the same profiler timeline as TST's
  work, and its event-loop lag measurements capture TST busy time.
- `send.js` is the operator CLI:
  - `node send.js drive cmds/<file>.js '<json-params>' [timeoutMs]` —
    evaluate in the driver extension;
  - `node send.js chrome cmds/<file>.js` — evaluate in browser chrome
    (parent process) via RDP;
  - `node send.js install <dir>` — install a temporary add-on
    (this is how TST itself is loaded, directly from `webextensions/`);
  - `node send.js status` — the ports, `DISPLAY` and pids;
  - `node send.js quit` — stop the harness, Firefox and Xvfb.

## Typical session

```sh
node harness.js &                      # what follows waits until it's READY
node send.js drive cmds/populate.js '{"count":4000}' 600000
node send.js install /path/to/treestyletab/webextensions
node send.js chrome cmds/open-sidebar.js
node send.js drive cmds/tst-state.js   # → {"trackedTabs":4001}
node send.js drive cmds/measure.js '{"reps":5}' 500000
node send.js drive cmds/profile-run.js '{"reps":3,"name":"myprofile"}' 500000
python3 analyze2.py ../runs/myprofile.json
node send.js quit
```

Create the tabs *before* installing TST — populating is much faster
without 4000 per-tab event cascades, and TST's startup with a large
preexisting window is itself worth profiling.

## Analysis tools

All operate on the raw Gecko profile JSON uploaded by
`cmds/profile-run.js`, using the UserTiming marks (`create-active-0`
etc.) to delimit per-operation windows. Native frames are symbolicated
via `symbolication.services.mozilla.com` (cached in `../runs/symcache.json`),
so use official Firefox binaries.

- `analyze2.py profile.json [topN]` — per-scenario self/cumulative
  attribution for the extension process and parent process main threads;
  create windows are split into a sync phase (API round trip) and async
  follow-ups.
- `callers.py profile.json <window-substr> <frame-regex>` — immediate
  callers of matching frames plus self-time within their subtree.
- `residual.py profile.json <window-substr> <exclude-regex>` — what's
  left after excluding already-understood paths.
- `hotstacks.py profile.json <window-substr> [n]` — the n most frequent
  whole stacks.

## Gotchas

- A hot unsymbolicated libc leaf under `PollWrapper` is the idle poll
  loop, not work.
- The geckoProfiler WebExtension API only works if the extension id is
  listed in the `extensions.geckoProfiler.acceptedExtensionIds` pref
  (harness.js sets it for the driver).
- A window-modal dialog in the browser window blocks every tab switch:
  `browser.tabs.update(id, { active: true })` resolves with
  `active: false` and nothing follows the active tab. Firefox's first-run
  welcome dialog is one (harness.js sets prefs against it);
  `gDialogBox.isOpen` in browser chrome tells.
- Extension pages reject `new Function` unless the manifest CSP includes
  `'unsafe-eval'`.
- Screenshots of the Xvfb root window (`gm import`, with `DISPLAY` from
  `node send.js status`) show remote-process content (web pages, the
  sidebar panel) as blank — that is a capture artifact, not a rendering
  failure.
- `measure.js`'s settleMs includes debounced follow-up work (e.g. the
  500ms-debounced session cache flush) that keeps resetting the quiet
  period; look at per-rep minimums as well as averages.
