/*
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
*/

// Our own rules for oxlint. See ".oxlintrc.json" in the top directory.

import indentInParens from './indent-in-parens.mjs';
import noDeadEventListener from './no-dead-event-listener.mjs';
import noUnresolved from './no-unresolved.mjs';

export default {
  meta:  { name: 'tst' },
  rules: {
    'indent-in-parens':       indentInParens,
    'no-dead-event-listener': noDeadEventListener,
    'no-unresolved':          noUnresolved,
  },
};
