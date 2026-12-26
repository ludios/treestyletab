Found by reviewers of the 2026-12-25 commits about the selection in the sidebar, and confirmed only by reading the code. Upstream's `trunk` (9515c639c643) has them too.

- `setupPendingUpdate()` in `sidebar/sidebar-items.js`: an attribute that is removed and then added again before the sidebar tracks its tab ends up removed. The loop meant to cancel the removal goes over `Object.keys(update.removedAttributes)`, which is always empty for a `Set`; it should go over `update.addedAttributes`.
- The same function keeps `soundStateChanged` for a tab not tracked yet, but not `sharingStateChanged`.
- `IGNORE_CLASSES_MATCHER` in `sidebar/components/TreeItemElement.js`: `\s` in a template literal is just `s`, so the classes `tab`, `split-view` etc. aren't removed from what is copied to `tab-item-substance`. Fixing it changes which style rules (also users' own) match.
- `kCOMMAND_NOTIFY_HIGHLIGHTED_TABS_CHANGED` in `sidebar/sidebar-items.js`: when two of these messages both wait for new tabs to be tracked and the older one resumes first, it takes the newer message out of the buffer and gives up because the ids differ; the newer one then finds nothing and gives up too, so the last selection isn't applied (the broadcast of tab states usually makes up for it).

Found by `tsc` on 2026-12-26 (all in upstream's `trunk` of 4.5.3 too):

- `sendMessage()` in `common/tst-api.js` doesn't await `directSendMessage()`, so it always returns `undefined` and never throws the add-on's error. Don't just add the `await`: `onCommand()` in `sidebar/tab-context-menu.js` would then wait for the add-on's answer before it updates a checkbox or radio item, and nothing uses the result.
- `onShown()` in `sidebar/tab-context-menu.js` exports the context tab twice, because it doesn't pass its `cache` to `exportTab()`. (Upstream passes an id where `exportTab()` takes an object; the fork passes an object without the cache.) Don't just pass the cache: its key doesn't tell a context tab from another, and the messages after it export the tab with `isContextTab`.
- `background/successor-tab.js` updates the successor of the active tab when the sidebar is opened or closed only if `treatTreeAsExpandedOnClosedWithNoSidebar`, which is obsolete and so always null (since ec57796f1973, 2026-06-27). Its replacements are `closeParentBehavior_noSidebar_*`, but which condition is right is upstream's to say.
- The case `parentTabOperationBehaviorMode` in `options/init.js` looks for inputs of `closeParentBehavior`, which don't exist any more, so it does nothing.
- `getFirstTab()`, `getLastTab()`, `getFirstVisibleTab()` and `getLastVisibleTab()` in `common/TreeItem.js` ignore the `queryOptions` that `getTabsByQuery()` in `common/tst-api.js` passes, and `Tab.needToWaitTracked()` ignores `exceptionTabId`.
