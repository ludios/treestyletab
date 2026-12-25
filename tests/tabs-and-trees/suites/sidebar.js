/*
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
*/

// Tests of the appearance of the sidebar. The sidebar page is opened in another
// window, instead of the actual sidebar.
import assert from 'assert';

export const windowParams = { width: 800, height: 500 };

export async function setup(t) {
  await t.openWindow({
    url:    `${t.k.kSHORTHAND_URIS.tabbar}?windowId=${t.windowId}`,
    type:   'popup',
    width:  600,
    height: 500,
  });
  const pong = await t.waitFor(
    () => t.send({ type: t.k.kCOMMAND_PING_TO_SIDEBAR, windowId: t.windowId }).catch(() => null),
    pong => !!pong,
    5000
  );
  assert(pong, 'failed to initialize sidebar within 5 sec');
}

// reloads the sidebar page, and waits until it is initialized again
async function reloadSidebarPage(t) {
  // a marker which only the old page has, to wait for the new page
  const url = `/sidebar/sidebar.html?windowId=${t.windowId}`;
  await t.device.runInPage(url, view => { (view.wrappedJSObject ?? view).benchOldPage = true; });
  await t.command('reloadSidebarPage', { windowId: t.windowId });
  await t.waitFor(
    () => t.device.runInPage(url, view => !!(view.wrappedJSObject ?? view).benchOldPage).catch(() => true),
    isOldPage => !isOldPage,
    5000
  );
  await t.waitFor(
    () => t.send({ type: t.k.kCOMMAND_PING_TO_SIDEBAR, windowId: t.windowId }).catch(() => null),
    pong => !!pong,
    5000
  );
  await t.settle();
}

// The first tab becomes active.
async function selectTabs(t, ...names) {
  const tabs = await t.tabs();
  await t.api('tabs.highlight', {
    windowId: t.windowId,
    tabs:     names.map(name => tabs.find(tab => tab.id == t.id(name)).index),
  });
  await t.settle();
}

const getRect = (t, params) => t.send({ type: t.k.kCOMMAND_GET_RECT, windowId: t.windowId, ...params });

export async function testMaxFaviconizedPinnedTabsInOneRow(t) {
  await t.configure({
    faviconizePinnedTabs:             true,
    maxFaviconizedPinnedTabsInOneRow: 0,
  });
  await t.openTabs('ABCDEFG'.split('').map(name => `${name} pinned`).join('\n'), { verify: false });

  const getAllRect = () => getRect(t, {
    startBefore: 'tab-item:nth-child(1).pinned',
    endAfter:    'tab-item:nth-child(7).pinned',
  });
  const { width } = await getRect(t, { selector: 'tab-item:nth-child(1).pinned' });
  const assertColumns = async (columns, message) => {
    const rect = await t.waitFor(getAllRect, rect => rect.width == width * columns);
    assert.strictEqual(rect.width, width * columns, message);
  };
  await assertColumns(7, 'all pinned tabs should be shown in a row');

  for (const [value, columns] of [[1, 1], [2, 2], [3, 3], [-1, 7]]) {
    await t.configure({ maxFaviconizedPinnedTabsInOneRow: value });
    await assertColumns(columns, `${columns} pinned tab(s) should be shown in a row for ${value}`);
  }
}

export async function testTabbarOverflow(t) {
  const isOverflow = async () => !!await getRect(t, { selector: '#normal-tabs-container.overflow' });
  await t.settle();
  assert.strictEqual(await isOverflow(), false, 'initially the tab bar should not be overflowed');

  // A > B > C > ... > Z
  await t.openTabs('ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')
    .map((name, depth) => `${'  '.repeat(depth)}${name}`)
    .join('\n'));
  assert(await t.waitFor(isOverflow, overflow => overflow),
         'the tab bar should be overflowed for many tabs');

  await t.collapse('A');
  assert.strictEqual(await t.waitFor(isOverflow, overflow => !overflow), false,
                     'the tab bar should not be overflowed after the tree is collapsed');
}

// Firefox disables "Save and close group" for a group with only blank tabs.
export async function testSaveButtonOfTabGroupMenu(t, { urls, disabled }) {
  await t.configure({ tabGroupMenuPanelRenderIn: t.k.kIN_CONTENT_PANEL_RENDER_IN_SIDEBAR });
  await t.openTabs(`
    A
    B
  `, {
    urls:   Object.fromEntries(['A', 'B'].map((name, i) => [name, urls[i].replace('page', `${t.origin}/?${name}`)])),
    verify: false,
  });
  await t.sleep(1000); // wait until they are loaded
  const groupId = await t.api('tabs.group', { tabIds: t.idsOf(['A', 'B']), createProperties: { windowId: t.windowId } });
  const dom = (selector, events) => t.command('sidebarDom', { windowId: t.windowId, selector, events });
  const group = `#group-${groupId} tab-item-substance`;
  assert(await t.waitFor(() => dom(group), found => !!found), 'the group must be shown');
  await t.settle();
  await dom(group, [{ type: 'contextmenu', init: { button: 2 } }]);

  const button = '#tabGroupContextMenuRoot .tabGroupEditor_saveAndCloseGroup';
  const found = await t.waitFor(() => dom(button), found => found?.height > 0);
  assert(found?.height > 0, 'the button must be shown');
  await t.sleep(500);
  assert.equal(!!await dom(`${button}[disabled]`), disabled);
}
testSaveButtonOfTabGroupMenu.params = {
  'pages':              { urls: ['page', 'page'], disabled: false },
  'a page and a blank': { urls: ['page', 'about:blank'], disabled: false },
  'blank tabs':         { urls: ['about:blank', 'about:blank'], disabled: true },
};

export async function testUpdateOverflowOfMultipleLabels(t) {
  await t.openTabs(`
    A
    B
  `);
  await t.sleep(1000);
  const classes = await t.device.runInPage(`/sidebar/sidebar.html?windowId=${t.windowId}`, view => {
    const labels = Array.from(view.document.querySelectorAll('tab-item tab-label')).slice(-2);
    for (const label of labels) {
      label.classList.add('overflow'); // stale state
    }
    for (const label of labels) {
      (label.wrappedJSObject || label).updateOverflow();
    }
    return new view.Promise(resolve => view.setTimeout(() => resolve(labels.map(label => label.classList.contains('overflow'))), 1000));
  }, []);
  assert.deepStrictEqual(classes, [false, false], 'all labels updated at the same time must be processed');
}

// The title can be changed without any change of the size of the label.
export async function testOverflowStateAfterTitleChange(t) {
  const load = title => t.device.call('WebDriver:ExecuteScript', {
    script: `const [windowId, title] = arguments;
      const { ExtensionParent } = ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');
      const window = ExtensionParent.apiManager.global.windowTracker.getWindow(windowId, null);
      const options = { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() };
      const url = 'data:text/html;charset=utf-8,<title>' + encodeURIComponent(title) + '</title>';
      if (!window.testTab)
        window.testTab = window.gBrowser.addTab(url, options);
      else
        window.testTab.linkedBrowser.loadURI(Services.io.newURI(url), options);`,
    args: [t.windowId, title],
  });
  const isOverflow = title => t.device.runInPage(`/sidebar/sidebar.html?windowId=${t.windowId}`, (view, [title]) => {
    const label = Array.from(view.document.querySelectorAll('tab-item tab-label')).find(label => label.textContent == title);
    return label ? label.classList.contains('overflow') : null;
  }, [title]);

  const long = Array(20).fill('Hello').join(' ');
  for (const [title, expected] of [['first', false], [long, true], ['second', false]]) {
    await load(title);
    const overflow = await t.waitFor(() => isOverflow(title), overflow => overflow === expected, 5000);
    assert.strictEqual(overflow, expected, `the overflow state for the title "${title.slice(0, 10)}"`);
  }
}

// Short labels are aligned to the start side of the UI, but characters are laid
// out in the direction of the title. Overflowed labels show the beginning of the
// title.
export async function testTabLabelDirection(t, { ui }) {
  const long = text => Array(20).fill(text).join(' ');
  const titles = {
    ltr:     'Hello!',
    rtl:     'مرحبا!',
    longLtr: long('Hello'),
    longRtl: long('مرحبا'),
  };
  // pages with the titles, in the window shown in the sidebar page
  await t.device.call('WebDriver:ExecuteScript', {
    script: `const [windowId, titles] = arguments;
      const { ExtensionParent } = ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');
      const window = ExtensionParent.apiManager.global.windowTracker.getWindow(windowId, null);
      for (const title of titles) {
        window.gBrowser.addTab('data:text/html;charset=utf-8,<title>' + encodeURIComponent(title) + '</title>', {
          triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
        });
      }`,
    args: [t.windowId, Object.values(titles)],
  });
  await t.sleep(3000);

  const labels = await t.device.runInPage(`/sidebar/sidebar.html?windowId=${t.windowId}`, (view, [titles, ui]) => {
    view.document.documentElement.classList.toggle('rtl', ui == 'rtl');
    return new view.Promise(resolve => view.setTimeout(() => resolve(titles.map(title => {
      const label = Array.from(view.document.querySelectorAll('tab-item tab-label')).find(label => label.textContent == title);
      const content = label.querySelector('.label-content');
      const rectOf = (start, end) => {
        const range = view.document.createRange();
        range.setStart(content.firstChild, start);
        range.setEnd(content.firstChild, end);
        return range.getBoundingClientRect();
      };
      const range = view.document.createRange();
      range.selectNodeContents(content);
      const box = label.getBoundingClientRect();
      const text = range.getBoundingClientRect();
      return {
        // whether the last character is at the right of the first one
        leftToRight: rectOf(title.length - 1, title.length).left > rectOf(0, 1).left,
        left:        Math.round(text.left - box.left),
        right:       Math.round(box.right - text.right),
      };
    })), 1000));
  }, [Object.values(titles), ui]);

  Object.keys(titles).forEach((key, i) => {
    const { leftToRight, left, right } = labels[i];
    const textDirection = /rtl/i.test(key) ? 'rtl' : 'ltr';
    if (!key.startsWith('long')) // the end of a long title is not visible
      assert.strictEqual(leftToRight, textDirection == 'ltr', `the order of characters of ${key}`);
    // the side where the text must be aligned to
    const side = key.startsWith('long') ? (textDirection == 'ltr' ? 'left' : 'right') : (ui == 'ltr' ? 'left' : 'right');
    assert(Math.abs(side == 'left' ? left : right) <= 1, `${key} must be aligned to the ${side}: ${JSON.stringify(labels[i])}`);
  });
}
testTabLabelDirection.params = {
  'left to right UI': { ui: 'ltr' },
  'right to left UI': { ui: 'rtl' },
};

// The tree, the collapsed states and the unique ids of tabs in the sidebar must
// be same to ones in the background after the sidebar page is reloaded.
export async function testTabsImportedFromBackgroundAfterReload(t) {
  await t.openTabs(`
    A
      B
        C
      D
    E
  `);
  await t.collapse('B');
  await t.settle();

  // Other states are specific to the background or the sidebar.
  const treeStates = ['collapsed', 'collapsed-completely', 'subtree-collapsed'];
  const isTreeState = state => treeStates.includes(state);
  const readSidebarTabs = () => t.device.runInPage(`/sidebar/sidebar.html?windowId=${t.windowId}`, (view, [windowId, treeStates]) => {
    const page = view.wrappedJSObject ?? view;
    const Tab = page.document.querySelector('tab-item').raw.$TST.constructor;
    return JSON.stringify(Tab.getAllTabs(windowId).map(tab => ({
      id:       tab.id,
      uniqueId: tab.$TST.uniqueId.id,
      parentId: tab.$TST.parent?.id || null,
      childIds: tab.$TST.children.map(child => child.id),
      states:   Array.from(tab.$TST.states).filter(state => treeStates.includes(state)).sort().join(' '),
    })));
  }, [t.windowId, treeStates]);
  const tabs = await t.tabs();
  const expectedTabs = tabs.map(({ id, parentId, states }) => ({
    id, parentId,
    childIds: tabs.filter(tab => tab.parentId == id).map(tab => tab.id),
    states:   states.split(' ').filter(isTreeState).sort().join(' '),
  }));
  const readBefore = JSON.parse(await readSidebarTabs());

  await reloadSidebarPage(t);

  const after = JSON.parse(await readSidebarTabs());
  assert.deepStrictEqual(
    after.map(({ uniqueId: _uniqueId, ...rest }) => rest),
    expectedTabs,
    'the tree and states must be same to ones in the background'
  );
  assert(after.every(tab => !!tab.uniqueId), 'all tabs must have a unique id');
  assert.deepStrictEqual(
    after.map(tab => tab.uniqueId),
    readBefore.map(tab => tab.uniqueId),
    'unique ids must be same to ones before reloading'
  );
}

async function assertDescendantsHighlighted(t, expected, message) {
  const getMarks = async () => {
    const marks = {};
    for (const [name, id] of t.ids) {
      const row = await t.command('sidebarDom', { windowId: t.windowId, selector: `#tab-${id} tab-item-substance` });
      const mark = row?.classes.filter(name => name.endsWith('-descendants-highlighted')).sort().join(' ');
      if (mark)
        marks[name] = mark.replace(/-descendants-highlighted/g, '');
    }
    return marks;
  };
  assert.deepStrictEqual(
    await t.waitFor(getMarks, marks => JSON.stringify(marks) == JSON.stringify(expected)),
    expected,
    message
  );
}

// Parent tabs must be marked when their descendants are selected, even if the
// descendants are collapsed and not rendered in the sidebar.
export async function testDescendantsHighlighted(t) {
  await t.openTabs(`
    A
      B
        C
      D
    E active
  `);

  await assertDescendantsHighlighted(t, {}, 'initially no tab must be marked');
  await selectTabs(t, 'E', 'C');
  await assertDescendantsHighlighted(t, { A: 'some', B: 'all some' }, 'all ancestors of the selected tab must be marked');
  await selectTabs(t, 'E', 'B', 'C', 'D');
  await assertDescendantsHighlighted(t, { A: 'all some', B: 'all some' }, 'all descendants are selected');
  await selectTabs(t, 'E');
  await assertDescendantsHighlighted(t, {}, 'marks must be cleared with the selection');

  await t.activate('C');
  await assertDescendantsHighlighted(t, { A: 'some', B: 'all some' }, 'the active tab is also selected');
  await t.open('F', { active: true });
  await t.settle();
  await assertDescendantsHighlighted(t, {}, 'marks must be cleared after a new tab is opened in foreground');

  await t.collapse('A');
  await selectTabs(t, 'E', 'C');
  await assertDescendantsHighlighted(t, { A: 'some' }, 'the collapsed tree must be marked');
  await reloadSidebarPage(t);
  await assertDescendantsHighlighted(t, { A: 'some' }, 'the mark must be restored after the sidebar is reloaded');
  await selectTabs(t, 'E', 'B', 'C', 'D');
  await assertDescendantsHighlighted(t, { A: 'all some' }, 'all collapsed descendants are selected');
  await selectTabs(t, 'E', 'C');
  await t.send({ type: 'treestyletab:api:detach', tab: t.id('C') });
  await t.settle();
  await assertDescendantsHighlighted(t, {}, 'the mark must be cleared after the selected tab is detached');
}

// The sub tab of a split view is not in the tree, but it is treated as a descendant
// of ancestors of the main tab.
export async function testDescendantsHighlightedWithSplitView(t) {
  await t.openTabs(`
    A
      B
      C
    D
    E active
  `);
  await t.split('B', 'D');
  await selectTabs(t, 'E');
  await assertDescendantsHighlighted(t, {}, 'initially no tab must be marked');
  await selectTabs(t, 'E', 'D');
  await assertDescendantsHighlighted(t, { A: 'some' }, 'the sub tab is selected');
  await selectTabs(t, 'E');
  await assertDescendantsHighlighted(t, {}, 'the sub tab is unselected');
  await selectTabs(t, 'E', 'B', 'C');
  await assertDescendantsHighlighted(t, { A: 'some' }, 'tabs other than the sub tab are selected');
  await t.unsplit('B');
  await assertDescendantsHighlighted(t, { A: 'all some' }, 'the unselected sub tab is not a descendant anymore');
}

// Tooltips of buttons say whether they are for the tab or all selected tabs.
export async function testButtonTooltipsForMultiselectedTabs(t) {
  await t.openTabs(`
    A
    B active
    C
  `);

  const getTooltips = async () => {
    const tooltips = {};
    for (const name of 'AB') {
      for (const button of ['tab-closebox', 'tab-sound-button']) {
        const element = await t.command('sidebarDom', {
          windowId: t.windowId,
          selector: `#tab-${t.id(name)} ${button}`,
          events:   [{ type: 'mouseover' }],
        });
        tooltips[`${name} ${button}`] = element?.title;
      }
    }
    return tooltips;
  };
  const getMessage = key => t.device.runInPage(
    `/sidebar/sidebar.html?windowId=${t.windowId}`,
    (view, [key]) => (view.wrappedJSObject ?? view).browser.i18n.getMessage(key),
    [key]
  );
  const assertTooltips = async (suffixes, message) => {
    const expected = {};
    for (const [name, suffix] of Object.entries(suffixes)) {
      expected[`${name} tab-closebox`]     = await getMessage(`tab_closebox_tab_tooltip${suffix}`);
      expected[`${name} tab-sound-button`] = await getMessage(`tab_soundButton_playing_tooltip${suffix}`);
    }
    assert.deepStrictEqual(
      await t.waitFor(getTooltips, tooltips => JSON.stringify(tooltips) == JSON.stringify(expected)),
      expected,
      message
    );
  };

  await assertTooltips({ A: '', B: '' }, 'initially buttons are for each tab');
  await selectTabs(t, 'B', 'A');
  await assertTooltips({ A: '_multiselected', B: '_multiselected' }, 'buttons are for all selected tabs');
  await selectTabs(t, 'B');
  await assertTooltips({ A: '', B: '' }, 'buttons are for each tab again');
  await selectTabs(t, 'B', 'C');
  await assertTooltips({ A: '', B: '_multiselected' }, 'other tabs are selected');
  await t.close('C');
  await assertTooltips({ A: '', B: '' }, 'buttons are for each tab after the other selected tab is closed');
}

// Styles for multiselected tabs must not be applied to the only one selected tab.
export async function testMultiselectedStyleAfterSelectedTabIsClosed(t) {
  await t.openTabs(`
    A
    B active
  `);
  const isMultiselected = async () => !!await t.command('sidebarDom', { windowId: t.windowId, selector: ':root.mutiple-highlighted' });
  await selectTabs(t, 'B', 'A');
  assert(await t.waitFor(isMultiselected, multiselected => multiselected), 'two tabs are selected');
  await t.close('A');
  assert(!await t.waitFor(isMultiselected, multiselected => !multiselected), 'only one tab is selected');
}

// A tab TST doesn't know can be moved from another window. It cannot happen with
// usual operations in tests, so TST is made to forget the tab.
export async function testAttachUntrackedTabFromAnotherWindow(t, { retracked }) {
  const destination = t.windowId;
  await t.openTabs(`
    A
    B
  `);
  t.windowId = await t.openWindow({});
  await t.openTabs('X');
  t.windowId = destination;
  await t.command('untrackTab', { tabId: t.id('X') });
  // tracked as a tab of the old window by another process in the meantime
  if (retracked)
    await t.command('retrackTabOnAttached', { tabId: t.id('X') });
  await t.api('tabs.move', t.id('X'), { windowId: destination, index: (await t.tab('B')).index });

  const getResult = async () => {
    const order = (await t.tabs()).map(tab => tab.id);
    const element = `[id="tab-${t.id('X')}"]`;
    const find = selector => t.command('sidebarDom', { windowId: destination, selector });
    return {
      tracked:       await t.command('trackedCount'),
      orderMismatch: JSON.stringify(await t.command('internalOrder', { windowId: destination })) != JSON.stringify(order),
      shown:         !!await find(element),
      duplicated:    !!await find(`:root:has(${element} ~ ${element})`),
    };
  };
  // It is processed twice as a new tab if it is tracked in the old window at first.
  const expected = { tracked: retracked ? 2 : 1, orderMismatch: false, shown: true, duplicated: false };
  await t.settle();
  assert.deepStrictEqual(
    await t.waitFor(getResult, result => JSON.stringify(result) == JSON.stringify(expected)),
    expected
  );
  await t.assertTree(`
    A
    X
    B
  `);
}
testAttachUntrackedTabFromAnotherWindow.params = {
  'not tracked':                    { retracked: false },
  'tracked in the old window late': { retracked: true },
};

// TST retries later to process a tab moved across windows if it is not exposed
// to the API yet, and it must not block following operations.
export async function testRetryToAttachTabFromAnotherWindow(t) {
  await t.configure({ acceleratedTabOperations: false });
  const destination = t.windowId;
  t.windowId = await t.openWindow({});
  await t.openTabs('X');
  t.windowId = destination;
  await t.command('hideTabOnAttached', { tabId: t.id('X') });
  await t.api('tabs.move', t.id('X'), { windowId: destination, index: -1 });
  await t.sleep(1000);
  assert(await t.command('isTabHidden', {}), 'the tab must be hidden once');
  await t.api('tabs.create', { windowId: destination, url: 'about:blank?later' });

  const getResult = async () => JSON.stringify(await t.command('internalOrder', { windowId: destination })) == JSON.stringify((await t.tabs()).map(tab => tab.id));
  assert(await t.waitFor(getResult, result => result), 'all tabs must be tracked');
}
