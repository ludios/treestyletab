Working todo and handover for the code quality work that the user asked for on 2026-12-26 ("megacook the tree style tab"). Delete this file when the work is finished, moving what stays useful to other notes.

# What the user decided

- Fix the bugs found by trying `tsc` and more lint rules, then more linting, then type checking of the existing JavaScript (`checkJs` and JSDoc). As separate commits. No conversion to `.ts`, no splitting of giant functions in the fork only (rebase conflicts with upstream, which made 345 commits to `background/`, `sidebar/` and `common/` from June to December 2026).
- Replace all of ESLint with oxlint.
- Keep this file up to date, because the session may be compacted often.

# Todo

- [x] Dropped links (0e99c6b18), re-collapsing after a drag (3b9a3a640, 690a21c07). Checked in Firefox with synthetic drag events: scripts in `/tmp/tst-quality/ff/` (`frame.sh FILE` runs a script in the sidebar, `chrome.sh FILE` in browser chrome, `drop5.js`, `hover.js`).
- [x] The other bugs aren't worth fixing here: see `Upstream bugs found but not fixed.md`.
- [ ] oxlint instead of ESLint, in `webextensions/` and `tests/`, with AGENTS.md, Makefiles, package.json, package-lock.json.
- [ ] Rules that find bugs, turned on.
- [ ] `make typecheck` with `// @ts-check` on the files that are clean.
- [ ] Run all the tests, `review-commits`, update README.md's list of changes.

# How to work

- `/tmp/tst-quality/commit.sh MSGFILE FILE...` commits the given files' changes through the index with the trailers (the message file has only the subject and body).
- The fork's rule: a commit that changes code gets `review-commits`; do it once at the end for the whole range (start: 6fb5bcc90).
- `/tmp/tst-quality/ox/` has the npm oxlint 1.99 and @stylistic/eslint-plugin 6.1. The `oxlint` on PATH (1.94, from Nix) is native only: no JS plugins.

# Findings

- `origin/trunk` was 106 commits ahead of `prime`'s base on 2026-12-26 (4.5.3), and still had the first two bugs. Not rebased: not asked for.
- `tsc` (TypeScript 7.1, 0.4 s) with `checkJs`, not strict: about 2100 errors in our code. Typing `configs` from its defaults (`/** @type {Configs & typeof defaults} */`) removes about 800. The spread of `Object.fromEntries()` for obsolete keys gives the defaults an index signature that hides unknown keys, so cast it to `{}`: that found the obsolete configs above. `background/migration.js` reads obsolete keys on purpose.
- ESLint rules not worth turning on: `eqeqeq` (1246 findings), `no-param-reassign` (263), typescript-eslint's `no-floating-promises` (610), `no-shadow` (133), `consistent-return` (162); `no-fallthrough`, `no-func-assign`, `no-setter-return` object to deliberate idioms.
- 49 of the 61 rules that ESLint recommends had no findings.
