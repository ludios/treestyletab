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
const isObsolete  = key => key in configs.$default && !isAvailable(key);

const inputs = Array.from(
  read('options/options.html').replace(/<!--.*?-->/gs, '').matchAll(/<(?:input|select|textarea)\b[^>]*>/g),
  ([tag]) => Object.fromEntries(Array.from(tag.matchAll(/\s([-a-z]+)="([^"]*)"/g), ([, name, value]) => [name, value]))
);

export function testInputsInOptions() {
  assert.ok(inputs.length > 100);
  assert.deepStrictEqual(inputs.filter(input => 'data-config-key' in input && !isAvailable(input['data-config-key'])), []);
  assert.deepStrictEqual(inputs.filter(input => isObsolete(input.id) || isObsolete(input.name)), []);
}

export function testRadioButtonsInOptionsAreGrouped() {
  const radios = inputs.filter(input => input.type == 'radio' && 'data-config-key' in input && 'name' in input);
  assert.ok(radios.length > 10);
  assert.deepStrictEqual(radios.filter(input => !input.name.startsWith(input['data-config-key'])), []);
}

export function testItemsOfBrowserActionMenu() {
  const keys = Array.from(read('background/browser-action-menu.js').matchAll(/\bkey: +'([^']+)'/g), ([, key]) => key);
  assert.ok(keys.length > 100);
  assert.deepStrictEqual(keys.filter(key => !isAvailable(key)), []);
}
