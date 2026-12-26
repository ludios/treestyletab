The options page was reorganized on 2026-12-26, after five models had analyzed it. What isn't obvious from the code:

- The page is one long page, and the list at its top shows either everything or a single section. Links that scroll don't work: in about:addons the frame is as high as the page, so scrolling inside it only moves the top of the page (the search field) out of view.
- The minimum width that matters is 638 px: about:addons never gives the page more, even in a wide window.
- Texts are for one row each: a label says what happens, and a `…_description` below it has limits, permissions and Firefox's own preferences. Don't put notes into labels again: labels are also the titles in the menu of the toolbar button (`background/browser-action-menu.js`), which still has the old order and grouping.
- Translations: the keys of labels are unchanged as long as the meaning is, so that other languages keep their texts. A new key falls back to English there. `config_groupTabTemporaryState_option_*Child` started as copies of the labels on the page of group tabs.
- `tabDragBehavior` and `tabDragBehaviorShift` are bit fields. `data-drag-behavior` marks the two `<select>`s for each, which `options/init.js` binds, not `Options.js`.
- Class `expert` hides an option unless "Show expert options" is on, but a chosen `<option>` or radio button stays visible. Links to an expert option (`#id`) show expert options until the page is closed.
- Other pages and add-ons link to `#section-appearance`, `#bookmarksPermissionSection`, `#externalAddonPermissionsGroup`, `#autoGroupNewTabsSection`, `#autoGroupNewTabsFromPinned`, `#syncTabsToDeviceOptions` and `#tabDragBehaviorConfigsGroup`: keep these ids.

Considered, and not done: marks and reset buttons for changed options (All configs has them), a checkbox instead of -1 or 0 for "no limit" (it needs new configs or hidden state), generating the page from data (hard to merge with upstream's), and removing the column for middle clicks from the table of context menu commands.
