/*
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
*/

// Types for "make typecheck": what TST adds to objects of the browser, and what
// @types/firefox-webext-browser doesn't know yet.

import type { Tab as TSTTab, TabGroup as TSTTabGroup } from './common/TreeItem.js';

declare global {
  namespace browser.tabs {
    interface Tab {
      $TST:            TSTTab;
      type?:           'tab';
      groupId?:        number;
      splitViewId?:    number;
      successorTabId?: number;
      reindexedBy?:    string;
    }
  }

  namespace browser.tabGroups {
    interface TabGroup {
      $TST:  TSTTabGroup;
      type?: 'group';
    }
  }

  namespace browser.contextualIdentities {
    function getSupportedColors(): Promise<any[]>;
    function getSupportedIcons(): Promise<any[]>;
  }

  // We set and read many properties of our own on elements, so unknown
  // properties (and so misspelled ones too) of elements, documents, windows and
  // events aren't reported.
  interface EventTarget {
    [key: string]: any;
  }
  interface Event {
    [key: string]: any;
  }

  // We rely on these conversions to strings.
  interface Element {
    setAttribute(qualifiedName: string, value: any): void;
  }
  function parseInt(value: number, radix?: number): number;
}
