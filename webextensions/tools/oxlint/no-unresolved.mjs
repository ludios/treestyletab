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

const mFilesInDirectory = new Map();

// Names are looked up in the list of files, because a path with wrong
// upper/lower cases is found on Windows and macOS but not in the XPI.
function isExistingFile(filePath) {
  const directory = path.dirname(filePath);
  if (!mFilesInDirectory.has(directory))
    mFilesInDirectory.set(directory, new Set(fs.existsSync(directory) ? fs.readdirSync(directory) : []));
  return mFilesInDirectory.get(directory).has(path.basename(filePath));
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
      if (typeof source?.value != 'string' ||
          !/^[./]/.test(source.value))
        return;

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
