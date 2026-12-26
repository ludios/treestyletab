/*
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
*/

// Disallows to import missing files, and needlessly long paths like
// "./../common/common.js". Oxlint has no rule for them, and its other rules
// for imports silently ignore files which are not found.

import fs from 'node:fs';
import path from 'node:path';

// absolute paths in the addon start from here
const ROOT = path.resolve(import.meta.dirname, '../..');

const REAL_ROOT = fs.realpathSync.native(ROOT);

// Compared with the real path, because a path with wrong upper/lower cases is
// found on Windows and macOS but not in the XPI.
function isExistingFile(filePath) {
  try {
    return fs.statSync(filePath).isFile() &&
      path.relative(REAL_ROOT, fs.realpathSync.native(filePath)) == path.relative(ROOT, filePath);
  }
  catch(_error) {
    return false;
  }
}

function getShortestPath(source) {
  const normalized = path.posix.normalize(source);
  return /^[./]/.test(normalized) ? normalized : `./${normalized}`;
}

export default {
  meta: {
    type: 'problem',
    docs: {
      description: 'Disallow to import missing files, or files with needlessly long paths',
    },
    schema: [],
  },
  create(context) {
    function check({ source }) {
      if (typeof source?.value != 'string')
        return;

      if (!/^[./]/.test(source.value)) {
        context.report({ node: source, message: `'${source.value}' must start with '/' or '.', or browsers can't find it.` });
        return;
      }

      const filePath = source.value.startsWith('/') ?
        path.join(ROOT, source.value) :
        path.resolve(path.dirname(context.filename), source.value);
      if (!isExistingFile(filePath))
        context.report({ node: source, message: `'${source.value}' is not found.` });

      const shortestPath = getShortestPath(source.value);
      if (shortestPath != source.value)
        context.report({ node: source, message: `'${source.value}' should be '${shortestPath}'.` });
    }

    return {
      ImportDeclaration:      check,
      ImportExpression:       check,
      ExportAllDeclaration:   check,
      ExportNamedDeclaration: check,
    };
  },
};
