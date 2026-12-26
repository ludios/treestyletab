/*
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
*/

// Names of configs written as strings, which "make typecheck" can't check.
// Options.js ignores inputs for configs which don't exist, without any error.
import assert from 'assert';
import fs from 'fs';
import '../lib/environment.js';

const { configs } = await import('../../../webextensions/common/common.js');

const read = path => fs.readFileSync(new URL(`../../../webextensions/${path}`, import.meta.url), 'utf8');

// The default of an obsolete config is null. Configs with inputs or menu items always have non-null ones.
const isAvailable = key => (configs.$default[key] ?? null) !== null;

// inputs handled by options/init.js, not by Options.js
const isSpecialInput = input => /^(logFor-|syncDeviceInfo|userStyleRules-|searchField$)|PermissionGranted/.test(input.id || input.name);

const inputs = Array.from(
  read('options/options.html').replace(/<!--.*?-->/gs, '').matchAll(/<(?:input|select|textarea)\b[^>]*>/g),
  ([tag]) => Object.fromEntries(Array.from(tag.matchAll(/\s([-a-z]+)="([^"]*)"/g), ([, name, value]) => [name, value]))
);

export function testInputsInOptions() {
  assert.ok(inputs.length > 100);
  assert.deepStrictEqual(inputs.filter(input => {
    const key = input['data-config-key'] || input['data-drag-behavior-key'] || (input.type == 'radio' ? input.name : input.id);
    return !isAvailable(key) && !isSpecialInput(input);
  }), []);
  assert.deepStrictEqual(inputs.filter(input => 'data-related-config-key' in input && !isAvailable(input['data-related-config-key'])), []);
}

// A radio button with a wrong name isn't in the group of the others.
export function testRadioButtonsInOptionsAreGrouped() {
  const radios = inputs.filter(input => input.type == 'radio');
  const groups = Array.from(new Set(radios.map(radio => radio.name)), name => radios.filter(radio => radio.name == name));
  assert.ok(groups.length > 5);
  assert.deepStrictEqual(groups.filter(group => group.length == 1 || new Set(group.map(radio => radio['data-config-key'])).size > 1), []);
}

export function testItemsOfBrowserActionMenu() {
  const keys = Array.from(read('background/browser-action-menu.js').matchAll(/\b(?:key: +|createParentTabOperationItems\()'([^']+)'/g), ([, key]) => key);
  assert.ok(keys.length > 100);
  assert.deepStrictEqual(keys.filter(key => !isAvailable(key)), []);
}
