/*
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
*/

// Reports instances of EventListenerManager which are never dispatched or
// never listened to. They are looked up only by their name in the entire addon.
// This does the same as the rule of webextensions-lib-event-listener-manager,
// but that one scans all directories up to three levels above from itself.

import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..');
const SOURCE_DIRECTORIES = ['background', 'common', 'options', 'resources', 'sidebar'];

const mDispatchedNames = new Set();
const mListenedNames = new Set();

for (const directory of SOURCE_DIRECTORIES) {
  for (const name of fs.readdirSync(path.join(ROOT, directory), { recursive: true })) {
    if (!/\.m?js$/.test(name))
      continue;
    const source = fs.readFileSync(path.join(ROOT, directory, name), 'utf8');
    for (const [, instance, method] of source.matchAll(/([\w$]+)\.(dispatch|addListener|addEventListener)\s*\(/g)) {
      (method == 'dispatch' ? mDispatchedNames : mListenedNames).add(instance);
    }
  }
}

// "a" of "a", and "b" of "a.b"
function getLastName(node) {
  return node.type == 'MemberExpression' ? node.property.name : node.name;
}

function getAssignedName(node) {
  let parent = node.parent;
  if (parent.type == 'LogicalExpression' ||
      parent.type == 'ConditionalExpression')
    parent = parent.parent;
  switch (parent.type) {
    case 'VariableDeclarator':
      return parent.id.name;
    case 'AssignmentExpression':
      return getLastName(parent.left);
    case 'PropertyDefinition':
      return parent.key.name;
    default:
      return null;
  }
}

export default {
  meta: {
    type: 'problem',
    docs: {
      description: 'Disallow instances of EventListenerManager which are never dispatched or listened to',
    },
    schema: [],
  },
  create(context) {
    return {
      NewExpression(node) {
        if (node.callee.name != 'EventListenerManager')
          return;
        const name = getAssignedName(node);
        if (name && !mDispatchedNames.has(name))
          context.report({ node, message: `EventListenerManager '${name}' is never dispatched.` });
        else if (name && !mListenedNames.has(name))
          context.report({ node, message: `EventListenerManager '${name}' is never listened to.` });
      },
      CallExpression(node) {
        if (node.callee.type != 'MemberExpression' ||
            node.callee.property.name != 'dispatch')
          return;
        const name = getLastName(node.callee.object);
        if (name && !mListenedNames.has(name))
          context.report({ node, message: `dispatch is called on '${name}' but it is never listened to anywhere.` });
      },
    };
  },
};
