Working todo and handover for the code quality work that the user asked for on 2026-12-26 ("megacook the tree style tab"). Delete this file when the work is finished, moving what stays useful to other notes.

# What the user decided

- Fix the bugs found by trying `tsc` and more lint rules, then more linting, then type checking of the existing JavaScript (`checkJs` and JSDoc). As separate commits. No conversion to `.ts`, no splitting of giant functions in the fork only (rebase conflicts with upstream, which made 345 commits to `background/`, `sidebar/` and `common/` from June to December 2026).
- Replace all of ESLint with oxlint.
- Keep this file up to date, because the session may be compacted often.

# Todo

- [x] Everything up to 39ef0631605d, its test run (only the known failure) and its reviews; the fixes for what the reviews found, up to 0a4c5e4ad5ce.
- [ ] All the tests on 88b331629cca, in `/tmp/tst-quality/test3` (`tabs.log`, `sync.log`, `api.log`; started through `rejoin`). Later commits only change docs and comments.
- [ ] Put the results into AGENTS.md ("Run all the tests after any change"), delete this file, tell the user.

# How to work

- `/tmp/tst-quality/commit.sh MSGFILE FILE...` commits the given files' changes through the index with the trailers (the message file has only the subject and body).
- The fork's rule: a commit that changes code gets `review-commits`; do it once at the end for the whole range (start: 6fb5bcc907fc).

# Findings

- `origin/trunk` was 106 commits ahead of `prime`'s base on 2026-12-26 (4.5.3), and still had the first two bugs. Not rebased: not asked for.
- `tsc` (TypeScript 7.1, 0.4 s) with `checkJs`, not strict: about 2100 errors in our code. Typing `configs` from its defaults (`/** @type {Configs & typeof defaults} */`) removes about 800. The spread of `Object.fromEntries()` for obsolete keys gives the defaults an index signature that hides unknown keys, so cast it to `{}`: that found the obsolete configs above. `background/migration.js` reads obsolete keys on purpose.
- ESLint rules not worth turning on: `eqeqeq` (1246 findings), `no-param-reassign` (263), typescript-eslint's `no-floating-promises` (610), `no-shadow` (133), `consistent-return` (162); `no-fallthrough`, `no-func-assign`, `no-setter-return` object to deliberate idioms.
- 49 of the 61 rules that ESLint recommends had no findings.
