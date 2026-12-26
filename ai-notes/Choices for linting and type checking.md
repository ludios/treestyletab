Decided on 2026-12-26 with the user: oxlint replaces all of ESLint; `tsc` checks the JavaScript as it is; no conversion to `.ts`, and no splitting of the giant functions, because upstream changes the same files all the time (345 commits to `background/`, `sidebar/` and `common/` from June to December 2026), so each rebase would conflict.

# oxlint

- Rules that aren't worth turning on, with their numbers of findings: `eqeqeq` 1246, `no-floating-promises` 610 (needs types), `no-param-reassign` 263, `consistent-return` 162, `no-shadow` 133. `no-func-assign`, `no-setter-return` and `no-fallthrough` report what upstream does on purpose.
- `npm` is blocked on this machine, and `pnpm` doesn't write `package-lock.json`, so after changing `package.json`, that file needs another way to be updated. On 2026-12-26 a throwaway script made the entries from the registry's metadata. What `pnpm import && pnpm install --frozen-lockfile` doesn't notice, but `npm ci` would: the registry lists `optionalDependencies` under `dependencies` too, which npm leaves out; builds for other platforms need `"optional": true`; optional packages need entries for their own dependencies.

# tsc

- Of the 107 files, 50 have `// @ts-check`. What keeps errors in the others, most frequent first: `{ foo } = {}` parameters (annotate the function with `@param {{ foo?: string }} [options]`), properties set on functions, `new Promise(resolve => resolve())` without a type, functions reassigned by `EventUtils.wrapWithErrorHandler()`, setters that return a value.
- `strict` is off: it would report every value that can be null.
- The defaults of obsolete configs are cast to `{}` in `common/common.js`: without that, `Object.fromEntries()` gives all configs an index signature, and no unknown name is reported.
- knip must be 6 or later: knip 5 crashes with TypeScript 7.
