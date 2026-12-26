/*
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
*/
'use strict';

import Options from '/extlib/Options.js';
import '/extlib/l10n.js';
import RichConfirm from '/resources/dialog/RichConfirmWithUserStyles.js';

import {
  DEVICE_SPECIFIC_CONFIG_KEYS,
  log,
  wait,
  configs,
  sanitizeForHTMLText,
  loadUserStyleRules,
  saveUserStyleRules,
  sanitizeAccesskeyMark,
  isRTL,
} from '/common/common.js';

import * as Constants from '/common/constants.js';
import * as Permissions from '/common/permissions.js';
import * as Bookmark from '/common/bookmark.js';
import * as BrowserTheme from '/common/browser-theme.js';
import * as TSTAPI from '/common/tst-api.js';
import * as ApiTabs from '/common/api-tabs.js';
import * as Sync from '/common/sync.js';

log.context = 'Options';

const options = new Options(configs, {
  steps: {
    faviconizedTabScale: '0.01'
  },
  onImporting(values) {
    for (const key of DEVICE_SPECIFIC_CONFIG_KEYS) {
      if (JSON.stringify(configs[key]) != JSON.stringify(configs.$default[key]))
        values[key] = configs[key];
      else
        delete values[key];
    }
    return values;
  },
  onExporting(values) {
    for (const key of DEVICE_SPECIFIC_CONFIG_KEYS) {
      delete values[key];
    }
    return values;
  },
});

document.title = browser.i18n.getMessage('config_title');
document.documentElement.classList.toggle('rtl', isRTL());

const CODEMIRROR_THEMES = `
3024-day
3024-night
abcdef
ambiance-mobile
ambiance
ayu-dark
ayu-mirage
base16-dark
base16-light
bespin
blackboard
cobalt
colorforth
darcula
dracula
duotone-dark
duotone-light
eclipse
elegant
erlang-dark
gruvbox-dark
hopscotch
icecoder
idea
isotope
lesser-dark
liquibyte
lucario
material-darker
material-ocean
material-palenight
material
mbo
mdn-like
midnight
monokai
moxer
neat
neo
night
nord
oceanic-next
panda-syntax
paraiso-dark
paraiso-light
pastel-on-dark
railscasts
rubyblue
seti
shadowfox
solarized
ssms
the-matrix
tomorrow-night-bright
tomorrow-night-eighties
ttcn
twilight
vibrant-ink
xq-dark
xq-light
yeti
yonce
zenburn
`.trim().split(/\s+/);
{
  document.querySelector('#userStyleRulesFieldTheme').insertAdjacentHTML(
    'beforeend',
    CODEMIRROR_THEMES.map(theme => `
      <option value=${JSON.stringify(sanitizeForHTMLText(theme))}>${sanitizeForHTMLText(theme)}</option>
    `.trim()).join('')
  );
}

const mUserStyleRulesField = document.getElementById('userStyleRulesField');
let mUserStyleRulesFieldEditor;

const mDarkModeMedia = window.matchMedia('(prefers-color-scheme: dark)');

let mShowExpertOptionsTemporarily = false;

let mThrottledApplyChangedUserStyles = null;

function applyStyle() {
  // Colors and other design tokens of the Nova style are defined by files
  // under /resources/nova/, so that they can be shared with the sidebar's
  // own Nova style (/sidebar/styles/nova/nova.css). They only override
  // custom properties defined by /resources/ui-color.css (imported from
  // options.css), so it is safe to load them only while the Nova style is
  // active.
  document.getElementById('nova-tokens-loader').href = configs.style == 'nova' ? '/resources/nova/tokens.css' : '';
}

function onConfigChanged(key) {
  const value = configs[key];
  switch (key) {
    case 'style':
      applyStyle();
      break;

    case 'successorTabControlLevel': {
      const checkbox = document.getElementById('simulateSelectOwnerOnClose');
      const label = checkbox.parentNode;
      if (value == Constants.kSUCCESSOR_TAB_CONTROL_NEVER) {
        checkbox.setAttribute('disabled', true);
        label.setAttribute('disabled', true);
      }
      else {
        checkbox.removeAttribute('disabled');
        label.removeAttribute('disabled');
      }
    }; break;

    case 'autoAttachOnAnyOtherTrigger':
      document.getElementById('inheritContextualIdentityToTabsFromAnyOtherTriggerMode').disabled = value == Constants.kNEWTAB_DO_NOTHING;
      break;

    case 'tabDragBehavior':
    case 'tabDragBehaviorShift':
      updateDragBehavior(key);
      break;

    case 'showExpertOptions': {
      if (mShowExpertOptionsTemporarily && !configs.showExpertOptions)
        document.querySelector('#showExpertOptions').checked = true;
      const show = mShowExpertOptionsTemporarily || configs.showExpertOptions;
      document.documentElement.classList.toggle('show-expert-options', show);
      search();
      if (mShowExpertOptionsTemporarily && !configs.showExpertOptions)
        mShowExpertOptionsTemporarily = false;
    }; break;

    case 'syncDeviceInfo': {
      const name = (configs.syncDeviceInfo || {}).name || '';
      const nameField = document.querySelector('#syncDeviceInfoName');
      if (name != nameField.value)
        nameField.value = name;
      const icon = (configs.syncDeviceInfo || {}).icon || '';
      const iconRadio = document.querySelector(`#syncDeviceInfoIcon input[type="radio"][value=${JSON.stringify(sanitizeForHTMLText(icon))}]`);
      if (iconRadio && !iconRadio.checked)
        iconRadio.checked = true;
    }; break;

    case 'syncDevices':
      initOtherDevices();
      break;

    case 'userStyleRulesFieldTheme':
      applyUserStyleRulesFieldTheme();
      break;

    case 'userStyleRulesFieldHeight':
      mUserStyleRulesField.style.height = configs.userStyleRulesFieldHeight;
      break;

    default:
      if (key.startsWith('chunkedUserStyleRules') &&
          !mUserStyleRulesField.$saving) {
        if (mThrottledApplyChangedUserStyles)
          clearTimeout(mThrottledApplyChangedUserStyles);
        mThrottledApplyChangedUserStyles = setTimeout(() => {
          mThrottledApplyChangedUserStyles = null;
          const style = loadUserStyleRules();
          if (style != mUserStyleRulesFieldEditor.getValue())
            mUserStyleRulesFieldEditor.setValue(style);
        }, 500);
      }
      break;
  }
}

function removeAccesskeyMark(node) {
  if (!node.nodeValue)
    return;
  node.nodeValue = sanitizeAccesskeyMark(node.nodeValue);
}

function onChangeParentCheckbox(event) {
  const container = event.currentTarget.closest('fieldset');
  for (const checkbox of container.querySelectorAll('p input[type="checkbox"]')) {
    checkbox.checked = event.currentTarget.checked;
  }
  saveLogForConfig();
}

function onChangeChildCheckbox(event) {
  getParentCheckboxFromChild(event.currentTarget).checked = isAllChildrenChecked(event.currentTarget);
  saveLogForConfig();
}

function getParentCheckboxFromChild(child) {
  const container = child.closest('fieldset');
  return container.querySelector('legend input[type="checkbox"]');
}

async function onChangeBookmarkPermissionRequiredCheckboxState(event) {
  const permissionCheckbox = document.getElementById('bookmarksPermissionGranted');
  if (permissionCheckbox.checked)
    return;

  permissionCheckbox.checked = true;
  permissionCheckbox.requestPermissions();

  const checkbox = event.currentTarget;
  const key = checkbox.name || checkbox.id || checkbox.dataset.configKey;
  setTimeout(() => {
    checkbox.checked = true;
    setTimeout(() => {
      configs[key] = true;
    }, 300); // 250 msec is the minimum delay of throttle update
  }, 100);
}

// "tabDragBehavior" and "tabDragBehaviorShift" are bit fields: each of them is
// shown as a pair of <select>s, for dragged tabs and for drops outside the sidebar.
function getDragBehaviorFields(key) {
  return {
    what:    document.querySelector(`select[data-drag-behavior="what"][data-drag-behavior-key="${key}"]`),
    outside: document.querySelector(`select[data-drag-behavior="outside"][data-drag-behavior-key="${key}"]`),
  };
}

function updateDragBehavior(key) {
  const { what, outside } = getDragBehaviorFields(key);
  const value = configs[key];
  const locked = configs.$isLocked(key);
  what.value = value == Constants.kDRAG_BEHAVIOR_NONE ? 'none' :
    value & Constants.kDRAG_BEHAVIOR_ENTIRE_TREE ? 'tree' :
      'tab';
  // The choice for drops outside is kept while tabs can't be dragged.
  if (value != Constants.kDRAG_BEHAVIOR_NONE) {
    // Creation of links has priority over detaching, if both are set.
    outside.value = value & Constants.kDRAG_BEHAVIOR_ALLOW_BOOKMARK || value & Constants.kDRAG_BEHAVIOR_TEAR_OFF;
  }
  what.disabled = locked;
  outside.disabled = locked || value == Constants.kDRAG_BEHAVIOR_NONE;
}

function initDragBehavior(key) {
  const { what, outside } = getDragBehaviorFields(key);
  const onChange = () => {
    configs[key] = what.value == 'none' ?
      Constants.kDRAG_BEHAVIOR_NONE :
      Constants.kDRAG_BEHAVIOR_MOVE |
        (what.value == 'tree' ? Constants.kDRAG_BEHAVIOR_ENTIRE_TREE : 0) |
        parseInt(outside.value);
  };
  what.addEventListener('change', onChange);
  outside.addEventListener('change', onChange);
  updateDragBehavior(key);
}

function updateCtrlTabSubItems(enabled) {
  const elements = document.querySelectorAll('#ctrlTabSubItemsContainer label, #ctrlTabSubItemsContainer input, #ctrlTabSubItemsContainer select');
  if (enabled) {
    for (const element of elements) {
      element.removeAttribute('disabled');
    }
  }
  else {
    for (const element of elements) {
      element.setAttribute('disabled', true);
    }
  }
}


function reserveToSaveUserStyleRules() {
  if (reserveToSaveUserStyleRules.timer)
    clearTimeout(reserveToSaveUserStyleRules.timer);
  reserveToSaveUserStyleRules.timer = setTimeout(() => {
    reserveToSaveUserStyleRules.timer = null;
    const caution = document.querySelector('#tooLargeUserStyleRulesCaution');
    mUserStyleRulesField.$saving = true;
    if (reserveToSaveUserStyleRules.clearFlagTimer)
      clearTimeout(reserveToSaveUserStyleRules.clearFlagTimer);
    try {
      saveUserStyleRules(mUserStyleRulesFieldEditor.getValue());
      mUserStyleRulesField.classList.remove('invalid');
      caution.classList.remove('invalid');
    }
    catch(_error) {
      mUserStyleRulesField.classList.add('invalid');
      caution.classList.add('invalid');
    }
    finally {
      reserveToSaveUserStyleRules.clearFlagTimer = setTimeout(() => {
        delete reserveToSaveUserStyleRules.clearFlagTimer;
        mUserStyleRulesField.$saving = false;
      }, 1000);
    }
  }, 250);
}
reserveToSaveUserStyleRules.timer = null;

function getUserStyleRulesFieldTheme() {
  if (configs.userStyleRulesFieldTheme != 'auto')
    return configs.userStyleRulesFieldTheme;

  return mDarkModeMedia.matches ? 'bespin' : 'default';
}

function applyUserStyleRulesFieldTheme() {
  const theme = getUserStyleRulesFieldTheme();
  if (theme != 'default' &&
      !document.querySelector(`link[href$="/extlib/codemirror-theme/${theme}.css"]`)) {
    document.querySelector('head').insertAdjacentHTML('beforeend', `
      <link rel="stylesheet"
            type="text/css"
            href="/extlib/codemirror-theme/${theme}.css"/>
    `.trim());
  }
  mUserStyleRulesFieldEditor.setOption('theme', theme);
}


function saveLogForConfig() {
  const config = {};
  for (const checkbox of document.querySelectorAll('p input[type="checkbox"][id^="logFor-"]')) {
    config[checkbox.id.replace(/^logFor-/, '')] = checkbox.checked;
  }
  configs.logFor = config;
}

function isAllChildrenChecked(aMaster) {
  const container = aMaster.closest('fieldset');
  const checkboxes = container.querySelectorAll('p input[type="checkbox"]');
  return Array.from(checkboxes).every(checkbox => checkbox.checked);
}

async function updateBookmarksUI(enabled) {
  const elements = document.querySelectorAll('.with-bookmarks-permission, .with-bookmarks-permission label, .with-bookmarks-permission input, .with-bookmarks-permission select, .with-bookmarks-permission button');
  document.querySelector('#defaultBookmarkParentChooserStyle').textContent = Bookmark.FOLDER_CHOOSER_STYLE;
  if (enabled) {
    for (const element of elements) {
      element.removeAttribute('disabled');
    }
    const defaultParentFolder = (
      (await Bookmark.getItemById(configs.defaultBookmarkParentId)) ||
      (await Bookmark.getItemById(configs.$default.defaultBookmarkParentId))
    );
    Bookmark.initFolderChooser({
      defaultValue: defaultParentFolder.id,
      rootItems:    (await browser.bookmarks.getTree().catch(ApiTabs.createErrorHandler()))[0].children,
      container:    document.querySelector('#defaultBookmarkParentGroup'),
      inline:       true,
    });
  }
  else {
    for (const element of elements) {
      element.setAttribute('disabled', true);
    }
  }

  const triboolChecks = document.querySelectorAll('input[type="checkbox"].require-bookmarks-permission, .require-bookmarks-permission input[type="checkbox"]');
  if (enabled) {
    for (const checkbox of triboolChecks) {
      checkbox.classList.remove('missing-permission');
      const message = checkbox.dataset.requestPermissionMessage;
      if (message && checkbox.parentNode.getAttribute('title') == message)
        checkbox.parentNode.removeAttribute('title');
    }
  }
  else {
    for (const checkbox of triboolChecks) {
      checkbox.classList.add('missing-permission');
      const message = checkbox.dataset.requestPermissionMessage;
      if (message)
        checkbox.parentNode.setAttribute('title', message);
    }
  }
}

async function initOtherDevices() {
  const devices = await Sync.getOtherDevices();
  const container = document.querySelector('#otherDevices');
  const range = document.createRange();
  range.selectNodeContents(container);
  range.deleteContents();
  range.detach();
  for (const device of devices) {
    const icon = device.icon ? `<span class="device-icon" style="--icon: url(/resources/icons/${sanitizeForHTMLText(device.icon)}.svg)"></span>` : '';
    container.insertAdjacentHTML('beforeend', `
      <li id="otherDevice:${sanitizeForHTMLText(String(device.id))}"
         ><label>${icon}${sanitizeForHTMLText(String(device.name))}
                 <button title=${JSON.stringify(sanitizeForHTMLText(browser.i18n.getMessage('config_removeDeviceButton_label')))}
                        >${sanitizeForHTMLText(browser.i18n.getMessage('config_removeDeviceButton_label'))}</button></label></li>
    `.trim());
  }
}

function removeOtherDevice(id) {
  // The list is refreshed by the background script detecting the removal.
  Sync.removeDevice(id);
}


async function showLogs() {
  browser.tabs.create({
    url: '/resources/logs.html'
  });
}

function initUserStyleImportExportButtons() {
  const exportButton = document.getElementById('userStyleRules-export');
  exportButton.addEventListener('keydown', event => {
    if (event.key == 'Enter' || event.key == ' ')
      exportUserStyleToFile();
  });
  exportButton.addEventListener('click', event => {
    if (event.button == 0)
      exportUserStyleToFile();
  });

  const importButton = document.getElementById('userStyleRules-import');
  importButton.addEventListener('keydown', event => {
    if (event.key == 'Enter' || event.key == ' ')
      document.getElementById('userStyleRules-import-file').click();
  });
  importButton.addEventListener('click', event => {
    if (event.button == 0)
      document.getElementById('userStyleRules-import-file').click();
  });

  const fileField = document.getElementById('userStyleRules-import-file');
  fileField.addEventListener('change', async _event => {
    importFilesToUserStyleRulesField(fileField.files);
  });
}

function exportUserStyleToFile() {
  const styleRules = mUserStyleRulesFieldEditor.getValue();
  const link = document.getElementById('userStyleRules-export-file');
  link.href = URL.createObjectURL(new Blob([styleRules], { type: 'text/css' }));
  link.click();
}

// Due to https://bugzilla.mozilla.org/show_bug.cgi?id=1408756 we cannot accept dropped files on an embedded options page...
function initFileDragAndDropHandlers() {
  mUserStyleRulesField.addEventListener('dragenter', event => {
    event.stopPropagation();
    event.preventDefault();
  }, { capture: true });

  mUserStyleRulesField.addEventListener('dragover', event => {
    event.stopPropagation();
    event.preventDefault();

    const dt = event.dataTransfer;
    const hasFile = Array.from(dt.items, item => item.kind).some(kind => kind == 'file');
    dt.dropEffect = hasFile ? 'link' : 'none';
  }, { capture: true });

  mUserStyleRulesField.addEventListener('drop', event => {
    event.stopPropagation();
    event.preventDefault();

    const dt = event.dataTransfer;
    const files = dt.files;
    if (files && files.length > 0)
      importFilesToUserStyleRulesField(files);
  }, { capture: true });
}

async function importFilesToUserStyleRulesField(files) {
  files = Array.from(files);
  if (files.some(file => file.type.startsWith('image/'))) {
    const contents = await Promise.all(Array.from(files, file => {
      switch (file.type) {
        case 'text/plain':
        case 'text/css':
          return file.text();

        default:
          return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.addEventListener('load', () => {
              resolve(`url(${JSON.stringify(reader.result)})`);
            });
            reader.addEventListener('error', event => {
              reject(event);
            });
            reader.readAsDataURL(file);
          });
      }
    }));
    mUserStyleRulesFieldEditor.replaceSelection(contents.join('\n'), true);
  }
  else {
    const style = (await Promise.all(files.map(file => file.text()))).join('\n');
    const current = mUserStyleRulesFieldEditor.getValue().trim();
    if (current == '') {
      mUserStyleRulesFieldEditor.setValue(style);
      return;
    }
    let result;
    try {
      result = await RichConfirm.showInPopup({
        modal:   !configs.debug,
        type:    'common-dialog',
        title:   browser.i18n.getMessage('config_userStyleRules_overwrite_title'),
        message: browser.i18n.getMessage('config_userStyleRules_overwrite_message'),
        buttons: [
          browser.i18n.getMessage('config_userStyleRules_overwrite_overwrite'),
          browser.i18n.getMessage('config_userStyleRules_overwrite_append'),
        ],
      });
    }
    catch(_error) {
      result = { buttonIndex: -1 };
    }
    switch (result.buttonIndex) {
      case 0:
        mUserStyleRulesFieldEditor.setValue(style);
        break;
      case 1:
        mUserStyleRulesFieldEditor.setValue(`${current}\n${style}`);
        break;
      default:
        break;
    }
  }
  mUserStyleRulesField.focus();
}

function updateThemeInformation(theme) {
  const rules = BrowserTheme.generateThemeRules(theme)
    .replace(/--theme-[^:]*-[0-9]+:[^;]*;\s*/g, '') /* hide alpha variations */
    .replace(/(#(?:[0-9a-f]{3,8})|(?:rgb|hsl)a?\([^\)]+\))/gi, `$1<span style="
      background-color: $1;
      border-radius:    0.2em;
      box-shadow:       1px 1px 1.5px black;
      display:          inline-block;
      height:           1em;
      width:            1em;
    ">\u200b</span>`);
  const container = document.getElementById('browserThemeCustomRules');
  const range = document.createRange();
  range.selectNodeContents(container);
  range.deleteContents();
  range.detach();
  container.insertAdjacentHTML('beforeend', rules);
  document.getElementById('browserThemeCustomRulesBlock').hidden = !rules;
}

function autoDetectDuplicatedTabDetectionDelay() {
  browser.runtime.sendMessage({ type: Constants.kCOMMAND_AUTODETECT_DUPLICATED_TAB_DETECTION_DELAY });
}

async function testDuplicatedTabDetection() {
  const successRate = await browser.runtime.sendMessage({ type: Constants.kCOMMAND_TEST_DUPLICATED_TAB_DETECTION });
  document.querySelector('#delayForDuplicatedTabDetection_testResult').textContent = browser.i18n.getMessage('config_delayForDuplicatedTabDetection_test_resultMessage', [successRate * 100]);
}


configs.$addObserver(onConfigChanged);
window.addEventListener('DOMContentLoaded', async () => {
  try {
    initAccesskeys();
    initLogsButton();
    initDuplicatedTabDetection();
    initTreeStructureRecovery();
    initLinks();
    initTheme();
  }
  catch(error) {
    console.error(error);
  }

  await configs.$loaded;

  document.documentElement.classList.toggle('expose-unblock-autoplay-features', configs.exposeUnblockAutoplayFeatures);
  applyStyle();

  let focusedItem;
  try {
    focusedItem = initFocusedItem();
    initCollapsibleSections({ focusedItem });
    initContents();
    initSearch();
    initPermissionOptions();
    initLogCheckboxes();
    initDragBehavior('tabDragBehavior');
    initDragBehavior('tabDragBehaviorShift');
    initExternalAddons();
    initSync();
  }
  catch(error) {
    console.error(error);
  }

  mShowExpertOptionsTemporarily = !!document.getElementById(window.location.hash.replace(/^#!?/, ''))?.closest('.expert');
  // Turning them off again doesn't change the config, so nothing else notices it.
  document.getElementById('showExpertOptions').addEventListener('change', event => {
    document.documentElement.classList.toggle('show-expert-options', event.target.checked);
    search();
  });

  try {
    options.buildUIForAllConfigs(document.querySelector('#group-allConfigs'));
    onConfigChanged('successorTabControlLevel');
    onConfigChanged('showExpertOptions');
    onConfigChanged('autoAttachOnAnyOtherTrigger');
    onConfigChanged('syncDeviceInfo');

    if (focusedItem)
      focusedItem.scrollIntoView({ block: 'start' });
  }
  catch(error) {
    console.error(error);
  }

  document.documentElement.classList.add('initialized');
}, { once: true });

function initAccesskeys() {
  for (const label of document.querySelectorAll('.contextConfigs label')) {
    for (const child of label.childNodes) {
      if (child.nodeType == Node.TEXT_NODE)
        removeAccesskeyMark(child);
    }
  }
}

function initLogsButton() {
  const showLogsButton = document.getElementById('showLogsButton');
  showLogsButton.addEventListener('click', event => {
    if (event.button != 0)
      return;
    showLogs();
  });
  showLogsButton.addEventListener('keydown', event => {
    if (event.key != 'Enter')
      return;
    showLogs();
  });
}

function initDuplicatedTabDetection() {
  const autoDetectDuplicatedTabDetectionDelayButton = document.getElementById('delayForDuplicatedTabDetection_autoDetectButton');
  autoDetectDuplicatedTabDetectionDelayButton.addEventListener('click', event => {
    if (event.button != 0)
      return;
    autoDetectDuplicatedTabDetectionDelay();
  });
  autoDetectDuplicatedTabDetectionDelayButton.addEventListener('keydown', event => {
    if (event.key != 'Enter')
      return;
    autoDetectDuplicatedTabDetectionDelay();
  });

  const testDuplicatedTabDetectionButton = document.getElementById('delayForDuplicatedTabDetection_testButton');
  testDuplicatedTabDetectionButton.addEventListener('click', event => {
    if (event.button != 0)
      return;
    testDuplicatedTabDetection();
  });
  testDuplicatedTabDetectionButton.addEventListener('keydown', event => {
    if (event.key != 'Enter')
      return;
    testDuplicatedTabDetection();
  });
}

function initTreeStructureRecovery() {
  const button = document.getElementById('tryRecoverTreeStructureButton');
  const result = document.getElementById('tryRecoverTreeStructureResult');
  const run = async () => {
    if (button.disabled)
      return;
    button.disabled = true;
    result.textContent = '';
    try {
      const count = await browser.runtime.sendMessage({ type: Constants.kCOMMAND_TRY_RECOVER_TREE_STRUCTURE });
      result.textContent = count > 0 ?
        browser.i18n.getMessage('config_tryRecoverTreeStructure_resultMessage', [count]) :
        browser.i18n.getMessage('config_tryRecoverTreeStructure_nothingToRecover');
    }
    catch(error) {
      console.error(error);
    }
    finally {
      button.disabled = false;
    }
  };
  button.addEventListener('click', event => {
    if (event.button != 0)
      return;
    run();
  });
  button.addEventListener('keydown', event => {
    if (event.key != 'Enter')
      return;
    run();
  });
}

function initLinks() {
  document.getElementById('link-optionsPage-top').setAttribute('href', `${window.location.href.split('#')[0]}#!`);
  document.getElementById('link-optionsPage').setAttribute('href', `${window.location.href.split('#')[0]}#!`);
  document.getElementById('link-startupPage').setAttribute('href', Constants.kSHORTHAND_URIS.startup);
  document.getElementById('link-groupPage').setAttribute('href', Constants.kSHORTHAND_URIS.group);
  document.getElementById('link-tabbarPage').setAttribute('href', Constants.kSHORTHAND_URIS.tabbar);
  document.getElementById('link-manageContainersPage').setAttribute('href', Constants.kSHORTHAND_URIS.manageContainers);
}

function initTheme() {
  if (browser.theme?.getCurrent) {
    browser.theme.getCurrent().then(updateThemeInformation);
    browser.theme.onUpdated.addListener(updateInfo => updateThemeInformation(updateInfo.theme));
  }
}

function initFocusedItem() {
  const focusedItem = document.querySelector(':target');
  for (const fieldset of document.querySelectorAll('fieldset.collapsible')) {
    if (configs.optionsExpandedGroups.includes(fieldset.id) ||
        (focusedItem && fieldset.contains(focusedItem)))
      fieldset.classList.remove('collapsed');
    else
      fieldset.classList.add('collapsed');

    const onChangeCollapsed = () => {
      if (!fieldset.id)
        return;
      const otherExpandedSections = configs.optionsExpandedGroups.filter(id => id != fieldset.id);
      if (fieldset.classList.contains('collapsed'))
        configs.optionsExpandedGroups = otherExpandedSections;
      else
        configs.optionsExpandedGroups = otherExpandedSections.concat([fieldset.id]);
    };

    const legend = fieldset.querySelector(':scope > legend');
    legend.addEventListener('click', () => {
      fieldset.classList.toggle('collapsed');
      onChangeCollapsed();
    });
    legend.addEventListener('keydown', event => {
      if (event.key != 'Enter')
        return;
      fieldset.classList.toggle('collapsed');
      onChangeCollapsed();
    });
  }

  return focusedItem;
}

function initCollapsibleSections({ focusedItem }) {
  for (const heading of document.querySelectorAll('body > section > h1')) {
    const section = heading.parentNode;
    section.style.maxHeight = `${heading.offsetHeight}px`;
    toggleSection(section,
                  !configs.optionsCollapsedSections.includes(section.id) ||
                    !!focusedItem && section.contains(focusedItem));
    heading.addEventListener('click', () => {
      if (document.documentElement.matches('.searching, .single-section')) // always expanded
        return;
      toggleSection(section, section.classList.contains('collapsed'));
      saveCollapsedState(section);
    });
    heading.addEventListener('keydown', event => {
      if (event.key != 'Enter' && event.key != ' ')
        return;
      event.preventDefault();
      heading.click();
    });
  }
}

function toggleSection(section, expanded) {
  section.classList.toggle('collapsed', !expanded);
  section.firstElementChild.setAttribute('aria-expanded', expanded);
}

function saveCollapsedState(section) {
  const otherCollapsedSections = configs.optionsCollapsedSections.filter(id => id != section.id);
  configs.optionsCollapsedSections = section.classList.contains('collapsed') ?
    otherCollapsedSections.concat([section.id]) :
    otherCollapsedSections;
}

function initContents() {
  const contents = document.getElementById('contents');
  const addLink = (label, section) => {
    const item = contents.appendChild(document.createElement('li'));
    const link = item.appendChild(document.createElement('a'));
    link.href = `#${section?.id || ''}`;
    link.textContent = label;
    link.addEventListener('click', event => {
      event.preventDefault();
      document.getElementById('searchField').value = '';
      search();
      showSection(section);
    });
  };
  addLink(browser.i18n.getMessage('config_contents_all'), null);
  for (const section of document.querySelectorAll('body > section')) {
    addLink(section.firstElementChild.textContent, section);
  }
  showSection(null);
}

// Shows only the given section, or all sections. This doesn't scroll to the
// section instead, because pages embedded in about:addons can't scroll it.
function showSection(shownSection) {
  document.documentElement.classList.toggle('single-section', !!shownSection);
  for (const section of document.querySelectorAll('body > section')) {
    section.classList.toggle('shown', section == shownSection);
  }
  for (const link of document.querySelectorAll('#contents a')) {
    link.ariaCurrent = link.hash == (shownSection ? `#${shownSection.id}` : '');
  }
  if (!shownSection)
    return;
  toggleSection(shownSection, true);
  window.scrollTo(0, 0);
}

function initSearch() {
  const field = document.getElementById('searchField');
  field.addEventListener('input', () => {
    showSection(null);
    search();
  });
  field.addEventListener('keydown', event => {
    if (event.key != 'Escape')
      return;
    field.value = '';
    search();
  });
}

// Shows only sections, groups and options with all the searched words in their
// text, or in the name or the label of one of their fields.
function search() {
  const words = document.getElementById('searchField').value.toLowerCase().split(/\s+/).filter(word => word);
  document.documentElement.classList.toggle('searching', words.length > 0);
  for (const item of document.querySelectorAll('.matched')) {
    item.classList.remove('matched');
  }

  const isMatched = text => words.every(word => text.toLowerCase().includes(word));
  const getFields = item => Array.from(item.querySelectorAll('input, select, textarea'));
  const showExpertOptions = document.documentElement.classList.contains('show-expert-options');
  const items = words.length == 0 ? [] : document.querySelectorAll('body > section, body > section fieldset, body > section :is(p, tbody > tr, details, ul:not(.tree ul))');
  const matchedItems = Array.from(items).filter(item => {
    // "All configs" has the names of the other options again.
    if (!showExpertOptions && item.closest('#group-allConfigs tr'))
      return false;
    const title = item.querySelector(':scope > h1, :scope > legend');
    return title ?
      isMatched(title.textContent) :
      isMatched(item.textContent) ||
        getFields(item).some(field => isMatched([field.id, field.name, field.ariaLabel, field.dataset.dragBehaviorKey].join(' ')));
  });
  for (const item of matchedItems) {
    item.classList.add('matched');
  }

  // Some are still hidden: options for experts, and those of another mode.
  const visibleItems = new Set(matchedItems.filter(item => item.checkVisibility()));
  const hiddenOptions = new Set();
  for (const item of matchedItems) {
    if (!visibleItems.has(item)) {
      item.classList.remove('matched');
      if (!showExpertOptions && item.closest('.expert')) {
        for (const field of getFields(item)) {
          hiddenOptions.add(field.name || field.id || field);
        }
      }
      continue;
    }
    // Show also the option which has this one as its sub option.
    for (let sub = item.closest('.sub'); sub; sub = sub.parentNode.closest('.sub')) {
      sub.previousElementSibling.classList.add('matched');
    }
  }

  document.getElementById('searchResult').textContent = hiddenOptions.size > 0 ?
    browser.i18n.getMessage('config_search_expertMatches', [hiddenOptions.size]) :
    words.length > 0 && visibleItems.size == 0 ?
      browser.i18n.getMessage('config_search_noMatch') :
      '';
}

function initPermissionOptions() {
  configs.requestingPermissionsNatively = null;

  Permissions.isGranted(Permissions.BOOKMARKS).then(granted => updateBookmarksUI(granted));
  Permissions.isGranted(Permissions.ALL_URLS).then(granted => updateCtrlTabSubItems(granted));

  Permissions.bindToCheckbox(
    Permissions.ALL_URLS,
    document.querySelector('#allUrlsPermissionGranted_tabPreviewTooltip')
  );
  Permissions.bindToCheckbox(
    Permissions.ALL_URLS,
    document.querySelector('#allUrlsPermissionGranted_ctrlTabTracking'),
    {
      onChanged(granted) {
        updateCtrlTabSubItems(granted);
      },
    }
  );

  Permissions.bindToCheckbox(
    Permissions.BOOKMARKS,
    document.querySelector('#bookmarksPermissionGranted'),
    { onChanged: (granted) => updateBookmarksUI(granted) }
  );

  Permissions.bindToCheckbox(
    Permissions.CLIPBOARD_READ,
    document.querySelector('#clipboardReadPermissionGranted_middleClickPasteURLOnNewTabButton'),
    {
      onInitialized: (granted) => {
        return granted && configs.middleClickPasteURLOnNewTabButton;
      },
      onChanged: (granted) => {
        configs.middleClickPasteURLOnNewTabButton = granted;
      }
    }
  );

  Permissions.bindToCheckbox(
    Permissions.BROWSER_SETTINGS,
    document.querySelector('#browserSettingsPermissionGranted_toolbarIconColor')
  );

  for (const checkbox of document.querySelectorAll('input[type="checkbox"].require-bookmarks-permission')) {
    checkbox.addEventListener('change', onChangeBookmarkPermissionRequiredCheckboxState);
  }

  for (const node of document.querySelectorAll('.with-bookmarks-permission')) {
    Permissions.bindToClickable(
      Permissions.BOOKMARKS,
      node,
      {
        onChanged: (granted) => updateBookmarksUI(granted),
      }
    );
  }
}

function initLogCheckboxes() {
  for (const checkbox of document.querySelectorAll('p input[type="checkbox"][id^="logFor-"]')) {
    checkbox.addEventListener('change', onChangeChildCheckbox);
    checkbox.checked = configs.logFor[checkbox.id.replace(/^logFor-/, '')];
  }
  for (const checkbox of document.querySelectorAll('legend input[type="checkbox"][id^="logFor-"]')) {
    checkbox.checked = isAllChildrenChecked(checkbox);
    checkbox.addEventListener('change', onChangeParentCheckbox);
  }
}

async function initExternalAddons() {
  let addons;
  while (true) {
    // This API call will fail if the background page is not initialized yet, so we need to retry it for a while.
    addons = await browser.runtime.sendMessage({
      type: TSTAPI.kCOMMAND_GET_ADDONS,
    });
    if (addons)
      break;
    await wait(250);
  }

  const description = document.getElementById('externalAddonPermissionsGroupDescription');
  description.insertAdjacentHTML('beforeend', browser.i18n.getMessage('config_externaladdonpermissions_description'));

  const container = document.getElementById('externalAddonPermissions');
  for (const addon of addons) {
    if (addon.id == browser.runtime.id)
      continue;
    const row = document.createElement('tr');

    const nameCell = row.appendChild(document.createElement('td'));
    const nameLabel = nameCell.appendChild(document.createElement('label'));
    nameLabel.appendChild(document.createTextNode(addon.label));
    const controlledId = `api-permissions-${encodeURIComponent(addon.id)}`;
    nameLabel.setAttribute('for', controlledId);

    const incognitoCell = row.appendChild(document.createElement('td'));
    const incognitoLabel = incognitoCell.appendChild(document.createElement('label'));
    const incognitoCheckbox = incognitoLabel.appendChild(document.createElement('input'));
    if (addon.permissions.length == 0)
      incognitoCheckbox.setAttribute('id', controlledId);
    incognitoCheckbox.setAttribute('type', 'checkbox');
    incognitoCheckbox.checked = configs.incognitoAllowedExternalAddons.includes(addon.id);
    incognitoCheckbox.addEventListener('change', () => {
      const updatedValue = new Set(configs.incognitoAllowedExternalAddons);
      if (incognitoCheckbox.checked)
        updatedValue.add(addon.id);
      else
        updatedValue.delete(addon.id);
      configs.incognitoAllowedExternalAddons = Array.from(updatedValue);
      browser.runtime.sendMessage({
        type: TSTAPI.kCOMMAND_NOTIFY_PERMISSION_CHANGED,
        id:   addon.id
      });
    });

    const permissionsCell = row.appendChild(document.createElement('td'));
    if (addon.permissions.length > 0) {
      const permissionsLabel = permissionsCell.appendChild(document.createElement('label'));
      const permissionsCheckbox = permissionsLabel.appendChild(document.createElement('input'));
      permissionsCheckbox.setAttribute('id', controlledId);
      permissionsCheckbox.setAttribute('type', 'checkbox');
      permissionsCheckbox.checked = addon.permissionsGranted;
      permissionsCheckbox.addEventListener('change', () => {
        browser.runtime.sendMessage({
          type:        TSTAPI.kCOMMAND_SET_API_PERMISSION,
          id:          addon.id,
          permissions: permissionsCheckbox.checked ? addon.permissions : addon.permissions.map(permission => `!  ${permission}`)
        });
      });
      const permissionNames = addon.permissions.map(permission => {
        try {
          return browser.i18n.getMessage(`api_requestedPermissions_type_${permission}`) || permission;
        }
        catch(_error) {
          return permission;
        }
      }).join(', ');
      permissionsLabel.appendChild(document.createTextNode(permissionNames));
    }

    container.appendChild(row);
  }
}

function initSync() {
  const section = document.querySelector('#section-devices');
  if (Sync.hasExternalProvider()) {
    section.classList.add('hidden');
    return;
  }

  section.classList.remove('hidden');

  const deviceInfoNameField = document.querySelector('#syncDeviceInfoName');
  deviceInfoNameField.addEventListener('input', () => {
    if (deviceInfoNameField.$throttling)
      clearTimeout(deviceInfoNameField.$throttling);
    deviceInfoNameField.$throttling = setTimeout(async () => {
      delete deviceInfoNameField.$throttling;
      configs.syncDeviceInfo = JSON.parse(JSON.stringify({
        ...(configs.syncDeviceInfo || await Sync.generateDeviceInfo()),
        name: deviceInfoNameField.value
      }));
    }, 250);
  });

  const deviceInfoIconRadiogroup = document.querySelector('#syncDeviceInfoIcon');
  deviceInfoIconRadiogroup.addEventListener('change', _event => {
    if (deviceInfoIconRadiogroup.$throttling)
      clearTimeout(deviceInfoIconRadiogroup.$throttling);
    deviceInfoIconRadiogroup.$throttling = setTimeout(async () => {
      delete deviceInfoIconRadiogroup.$throttling;
      const checkedRadio = deviceInfoIconRadiogroup.querySelector('input[type="radio"]:checked');
      configs.syncDeviceInfo = JSON.parse(JSON.stringify({
        ...(configs.syncDeviceInfo || await Sync.generateDeviceInfo()),
        icon: checkedRadio.value
      }));
    }, 250);
  });

  initOtherDevices();

  const otherDevices = document.querySelector('#otherDevices');
  otherDevices.addEventListener('click', event => {
    if (event.target.localName != 'button')
      return;
    const item = event.target.closest('li');
    removeOtherDevice(item.id.replace(/^otherDevice:/, ''));
  });
  otherDevices.addEventListener('keydown', event => {
    if (event.key != 'Enter' ||
        event.target.localName != 'button')
      return;
    const item = event.target.closest('li');
    removeOtherDevice(item.id.replace(/^otherDevice:/, ''));
  });
}

import('/extlib/codemirror.js').then(async () => {
  await Promise.all([
    configs.$loaded,
    import('/extlib/codemirror-mode-css.js'),
    import('/extlib/codemirror-colorpicker.js')
  ]);
  mUserStyleRulesFieldEditor = CodeMirror(mUserStyleRulesField, { // eslint-disable-line no-undef
    colorpicker: {
      mode: 'edit'
    },
    lineNumbers:  true,
    lineWrapping: true,
    mode:         'css',
    theme:        getUserStyleRulesFieldTheme()
  });
  mDarkModeMedia.addListener(async _event => {
    applyUserStyleRulesFieldTheme();
  });
  applyUserStyleRulesFieldTheme();
  window.mUserStyleRulesFieldEditor = mUserStyleRulesFieldEditor;
  mUserStyleRulesFieldEditor.setValue(loadUserStyleRules());
  mUserStyleRulesFieldEditor.on('change', reserveToSaveUserStyleRules);
  mUserStyleRulesFieldEditor.on('update', reserveToSaveUserStyleRules);
  initUserStyleImportExportButtons();
  initFileDragAndDropHandlers();
  mUserStyleRulesField.style.height = configs.userStyleRulesFieldHeight;
  (new ResizeObserver(_entries => {
    if (mUserStyleRulesField.offsetHeight > 0) // 0 while its section is hidden
      configs.userStyleRulesFieldHeight = `${mUserStyleRulesField.offsetHeight}px`;
  })).observe(mUserStyleRulesField);
});
