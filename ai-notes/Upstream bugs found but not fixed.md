Found by reviewers of the 2026-12-25 commits about the selection in the sidebar, and confirmed only by reading the code. Upstream's `trunk` (68c05f8f01f3, 4.5.3) has them too.

- `setupPendingUpdate()` in `sidebar/sidebar-items.js`: an attribute that is removed and then added again before the sidebar tracks its tab ends up removed. The loop meant to cancel the removal goes over `Object.keys(update.removedAttributes)`, which is always empty for a `Set`; it should go over `update.addedAttributes`.
- The same function keeps `soundStateChanged` for a tab not tracked yet, but not `sharingStateChanged`.
- `IGNORE_CLASSES_MATCHER` in `sidebar/components/TreeItemElement.js`: `\s` in a template literal is just `s`, so the classes `tab`, `split-view` etc. aren't removed from what is copied to `tab-item-substance`. Fixing it changes which style rules (also users' own) match.
- `kCOMMAND_NOTIFY_HIGHLIGHTED_TABS_CHANGED` in `sidebar/sidebar-items.js`: when two of these messages both wait for new tabs to be tracked and the older one resumes first, it takes the newer message out of the buffer and gives up because the ids differ; the newer one then finds nothing and gives up too, so the last selection isn't applied (the broadcast of tab states usually makes up for it).

Found by `tsc` on 2026-12-26 (all in upstream's `trunk` of 4.5.3 too):

- `sendMessage()` in `common/tst-api.js` doesn't await `directSendMessage()`, so it always returns `undefined` and never throws the add-on's error. Don't just add the `await`: `onCommand()` in `sidebar/tab-context-menu.js` would then wait for the add-on's answer before it updates a checkbox or radio item, and nothing uses the result.
- `onShown()` in `sidebar/tab-context-menu.js` exports the context tab twice, because it doesn't pass its `cache` to `exportTab()`. (Upstream passes an id where `exportTab()` takes an object; the fork passes an object without the cache.) Don't just pass the cache: its key doesn't tell a context tab from another, and the messages after it export the tab with `isContextTab`.
- `background/successor-tab.js` updates the successor of the active tab when the sidebar is opened or closed only if `treatTreeAsExpandedOnClosedWithNoSidebar`, which is obsolete and so always null (since ec57796f1973, 2026-06-27). Its replacements are `closeParentBehavior_noSidebar_*`, but which condition is right is upstream's to say.
- `getFirstTab()`, `getLastTab()`, `getFirstVisibleTab()` and `getLastVisibleTab()` in `common/TreeItem.js` ignore the `queryOptions` that `getTabsByQuery()` in `common/tst-api.js` passes, and `Tab.needToWaitTracked()` ignores `exceptionTabId`.
- `tabsToHTMLList()` in `resources/dialog/utils.js` ignores the `maxRows` that `AutoGroupNewTabsDialog.js` passes, so the config `warnOnAutoGroupNewTabsWithListingMaxRows` does nothing.
- The same function sorts the levels of tabs as strings, so in a list with tabs of levels 2 to 10, only those above level 10 are indented.
- The listeners for `click` in `resources/group-tab.js` and `resources/module/TabPreviewPanel.js` have the option `useCapture`, which doesn't exist (it is `capture`). Don't just rename it in `group-tab.js`: the listener on the window stops the propagation of clicks outside of the title field, which would then never reach their targets.

Found by reviewers of those commits, and confirmed only by reading the code:

- `setExtraContentsToContainer()` in `sidebar/tst-api-frontend.js`: with the id `*`, it passes no params on, so the contents that add-ons put above and below tabs aren't inserted again when an element is reused for another tab. Passing them needs care: the contents are kept by add-on, not by place.
- Sidebars that are already open don't learn that an add-on's checkbox or radio item was toggled in another window (`kCOMMAND_NOTIFY_CONTEXT_ITEM_CHECKED_STATUS_CHANGED` in `background/tab-context-menu.js`). Calling `reserveNotifyUpdated()` there would open the menu again if it is still closing.
- A link dragged from a web page over a collapsed tab group, and then out of the sidebar, leaves the group expanded until the next drag in the sidebar ends.
- The config for collapsing trees after a drag was saved under its old name from July 2026 (4.4) until 76ac627e8099, after the migration of the name had run. Who turned it off then has to do it again.
- `$setHover()` in `submodules/webextensions-lib-menu-ui/MenuUI.js`: the variable of the loop has the name of the parameter, so `item != item` is never true, and `hover` isn't removed from other items.

Found while the options page was reorganized on 2026-12-26, by reading the code:

- `%GROUP%` in the name of a bookmark folder is always blank: `common/bookmark.js` reads `tabs[0].isGroupTab` instead of `tabs[0].$TST.isGroupTab`. Fixing only that isn't enough: `bookmarkTree()` in `background/commands.js` takes a group tab at the root out of `tabs`, and gives its title to the dialog itself.
- `autoExpandOnLongHoverRestoreInitialState` works for trees only if `autoExpandIntelligently` is off, because `sidebar/drag-and-drop.js` remembers only tab groups to collapse them again otherwise.
- `tryDetectMostTabsContainedBookmarkFolder()` in `background/handle-tab-bunches.js` compares the number of matching bookmarks, not of tabs, with `tabsFromSameFolderMinThresholdPercentage`, so a tab whose URL is twice in a folder counts twice.

The reviews of the commits about the options page (`~/.ai-code-reviews/gpt-6.2-sol+general/`, `e2a27ba13284…` and `a96b42b6f6c6…`) list about 40 more old bugs, in bookmarks, permissions, grouping, focus and "Send this Tree to Device". Nobody has checked those yet.
