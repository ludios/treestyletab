# Tab open/close latency at 4000 tabs (2026-08-04)

Investigation of why opening or closing a tab still took a few hundred
milliseconds with ~4000 tabs, after the earlier round of query
optimizations (`db9f8166b`, `16152e8f3`, `a85d00e4f`). Measured in a real
Firefox 153 under Xvfb, with TST loaded as a temporary add-on from
`webextensions/` and a 4001-tab window (discarded tabs), using the
harness in [`harness/`](harness/).

Two metrics per operation, both captured by a driver extension sharing
the WebExtensions process main thread with the TST background page and
sidebar:

- **apiMs** — the `browser.tabs.create()` / `remove()` promise round trip.
- **settleMs** — from operation start until the extension-process event
  loop has been quiet (8 consecutive 25ms timers with <8ms lag), i.e. all
  TST JS plus sidebar style/layout triggered by the operation.

Note added 2026-11-21: the rows for an active tab below are suspect. In
a fresh profile, Firefox 160 opens a window-modal welcome dialog that
blocks every tab switch, and the harness set no pref against it before
`36cb78360ece`. Whether Firefox 153 showed it in these runs isn't known,
but "active" rows that match the "inactive" ones fit tabs that never
switched: with switching working (Firefox 160, 4001 tabs, this fork),
removing the active tab took 75ms of apiMs and an inactive one 7ms.

Note added 2026-12-25: the figures from before the fixes are of this
fork in 2026-08, which already had the earlier query optimizations, not
of upstream. This compares today's upstream (`9515c639c643`) with this
fork (`00a7440eb6dc`) in Firefox 162, with 4001 tabs without favicons
and the sidebar open (`measure.js`, medians of 10 reps, two runs each):

| settleMs | upstream | fork |
|---|---|---|
| create at end, inactive | 76, 83 | 82, 85 |
| create at end, active | 93, 97 | 101, 96 |
| create child of active | 102, 289 | 90, 125 |
| remove active | 248, 269 | 109, 112 |
| remove inactive | 174, 175 | 17, 13 |

Opening a tab is mostly the round trip of `tabs.create()` in both.
settleMs ends where the first 200ms of quiet begin, so it can leave out
work that starts later, such as writing the tree cache.

Single costs, upstream -> fork, in local builds of Firefox 164:

- saving the tree structure of 4000 tabs: 22-29ms -> 3-4ms
- a frame of smooth scrolling with 4000 tabs: 2-3.4ms -> 0.04-0.5ms
- size of the tree cache of 7000 tabs with 5 KB favicons: 37 MB -> 0.6 MB

Hiding the native tab strip has the same effect as below: with this
fork, creating an inactive tab took 80-106ms of apiMs with the strip
visible, 81-88ms with `visibility: collapse` and 11-20ms with
`display: none` (medians of 12 reps, three runs each).

Note added 2026-12-26: upstream's 4.5.3 (`68c05f8f01f3`) and this fork
rebased onto it (`267cf011d09d`), measured at the same time in two
Firefoxes, in 4 rounds of 10 reps, and 4 more of 20 reps for two of the
operations. The machine was busy in about half of the rounds.

| | apiMs, fork minus upstream (medians of each round) | reps that noticed a save: upstream, fork |
|---|---|---|
| create at end, inactive | -42, +4, -44, +1 | 29, 1 of 40 |
| create at end, active | +42, +6, -12, +6 | 36, 14 of 40 |
| create child of active | -8, -20, +6, +18; -2, +11, +23, -20 | 29, 15 of 40 |
| remove active | +14, -2, +36, +8; +2, +2, +37, -12 | 38, 4 of 40 |
| remove inactive | -2, +1, -4, 0 | 36, 5 of 40 |

So the API calls take about as long in both. The large differences of
settleMs in the table of 2026-12-25 are mostly one block: TST saves the
tree structure 150ms after the last change, which blocks it for some 25ms
in upstream and 3-4ms in this fork. settleMs is close to apiMs in a rep
that doesn't notice the save, and 160-200ms more in one that does (on a
busy machine, something else can have the same effect).

The rebase itself changed nothing that this can measure: in 4 rounds with
the fork before it (`88b331629cca`), apiMs differed by up to 8ms both
ways, and by 1ms or less on average over the rounds, for each operation.

## Baseline

| scenario | apiMs (avg) | settleMs (avg) |
|---|---|---|
| create at end, inactive | 138 | 353 |
| create at end, active | 152 | 370 |
| create child of active | 146 | 376 |
| remove active | 23 | 140 |
| remove inactive | 29 | 143 |

## Where the time went (Gecko profiler, 1ms sampling, symbolicated)

Per tab open:

| cost | location | culprit |
|---|---|---|
| ~140ms | parent process | Servo restyle + flex relayout of the **native XUL tab strip** (4000 `<tab>` elements) inside the `tabs.create` implementation; the parent main thread is 159/160ms busy during the API round trip. Same story on close (~114ms layout flush + ~107ms styles). Not TST code. |
| ~56ms | sidebar | The smooth-scroll animation: each `requestAnimationFrame` step called `renderVirtualScrollViewport(position)` directly with an empty trigger set, which failed the `scrollOnly` test and re-collected **all** renderable items every frame (~6ms × ~10 frames per 150ms animation). |
| ~27ms | background | `saveTreeStructure()` (debounced 150ms, fires after every open/close/move/attach/detach/collapse) passed a 4001-element array to `browser.sessions.setWindowValue()`; the WebExtensions schema layer walks such values property-by-property through cross-compartment Xray wrappers before cloning. |
| ~6ms | sidebar | `getItemRect()` re-collected all renderable items on every rect-cache miss (at least twice per open: scroll-delta calculation + `isItemInViewport`). |
| ~19ms | sidebar | Style/layout for actually inserting the row — legitimate work. |

The extension process is otherwise mostly idle inside the window;
"settle" stays high because debounced follow-ups (tree-structure save,
session cache flush) keep interrupting the quiet period.

## Fixes landed

- `6489c10ac` — store the tree structure as a JSON string
  (`js::Stringify` ~2ms in-compartment instead of ~25ms of Xray walking;
  `loadTreeStructure()` still accepts legacy arrays).
- `47d824b54` — treat an empty trigger set as scroll-only in
  `renderVirtualScrollViewport()` (every tabs/tree modification is
  reported via `reserveToRenderVirtualScrollViewport()` with a trigger,
  so an empty set means only the scroll position changed), and cache
  sticky-candidate items under the same invariant. Per-frame animation
  cost drops from ~6ms to ~0.2ms.
- `c8552edb6` — memoize the renderable-id lists used by `getItemRect()`
  with the same lifetime as the existing rect cache.

## After the fixes

| scenario | apiMs (avg) | settleMs (avg) | settleMs before |
|---|---|---|---|
| create at end, inactive | 137 | 151 | 353 |
| create at end, active | 136 | 146 | 370 |
| create child of active | 140 | 195 | 376 |
| remove active | 31 | 69 | 140 |
| remove inactive | 30 | 67 | 143 |

Functional checks in the live browser: attach via `openerTabId`,
`collapse-tree` / `expand-tree` / `scroll-to-tab` via the TST API, and
tree states all behave as before.

## The remaining ~140ms is the native tab strip

A/B test of hiding `#TabsToolbar` in the same session:

| native tab strip | `tabs.create` round trip |
|---|---|
| visible | ~137ms |
| `visibility: collapse` | ~130–144ms — **no improvement**, the 4000 tab frames stay in style/layout |
| `display: none` | **~30ms** |

The common userChrome.css recipe using `visibility: collapse` does not
avoid the restyle/reflow cost at all. For large tab counts use:

```css
#TabsToolbar { display: none !important; }
```

With all fixes plus `display: none`, opens measured ~30–90ms end to end
and closes ~25–30ms at 4001 tabs.

## Remaining known costs (small)

- `extractMatchedTabs` / `getOrderedTabs` sweeps from event handling,
  ~8–10ms per open scattered across handlers.
- Sidebar row insert style/layout, ~19ms per open.
- Debounced background-cache session flush ~500ms after each event burst
  (invisible to the user, but shows up in event-loop lag measurements).
