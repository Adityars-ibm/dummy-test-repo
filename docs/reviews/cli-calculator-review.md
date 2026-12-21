# Review: CLI Calculator Core & Safe Expression Parser (revision 2)

I reviewed the supplied diff against the spec by reading it only. I didn't execute it or check out the repo, so I haven't run `node --test`. The findings below come from tracing the code by hand.

**Verdict: the patch is close, but I wouldn't merge it as it stands.** The grammar, precedence, unary handling and acceptance tests 1–34 all trace correctly. There is one real functional bug in the CLI (F1) and one in the engine's range handling (F2). There are also several test and documentation gaps against the Definition of Done.

## Bugs

### F1 (high): the `bin` entry silently does nothing
In [`src/cli.js`](src/cli.js), the entry guard is `process.argv[1].endsWith('cli.js')`.

- `package.json` declares `"bin": { "calc": "src/cli.js" }`. When npm links it, the process is started as `.../node_modules/.bin/calc`. Node resolves `argv[1]` to an absolute path but does not follow symlinks, so it ends in `calc`, not `cli.js`.
- The guard is false, so `calc 1+2` prints nothing and exits 0.
- The guard can also fire wrongly. Importing any other file whose name ends in `cli.js` (for example `mycli.js`) would trigger it.

Suggested fix: compare real paths.
```js
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const isMain = process.argv[1] &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
```
Alternatively, move the side-effecting code into a separate `bin/calc.js` and keep `cli.js` as a pure `run()` export. That also matches the spec's "CLI is I/O only".

Add a test that runs the CLI through a symlink, and one that imports `run` and checks nothing executes.

### F2 (medium): out-of-range values can leak through as a wrong finite result
In [`src/engine/evaluate.js`](src/engine/evaluate.js), only `*` and `/` check for non-finite results per node. `+`, `-` and number literals don't. The tokenizer uses `parseFloat`, so a literal of about 310 or more digits becomes `Infinity` (the 1000-character limit allows this).

- `1/(<400 digits>)` gives `right = Infinity`, which is not zero. The result is `1/Infinity = 0`, which is finite, so the engine returns `0` instead of `RangeError_`.
- `1/(A+A)`, where `A` is a literal around 1.7e308, behaves the same way.
- Other combinations (for example `Inf - Inf`) end up as `NaN` or `Infinity` and are caught only by the final check in `evaluate()`.

Suggested fix: guard every node, not only `*` and `/`. For example, check `Number.isFinite` inside `evalNode` for `NumberLiteral`, `+` and `-`, or wrap `evalNode` so each return value is checked. Alternatively, reject non-finite literals in the tokenizer. Add tests such as `1/` followed by 400 digits, and a 400-digit literal on its own.

### F3 (low): `-0` can leak from the engine
Inputs like `-0`, `0*-1` and `0/-5` return `-0`.

- The CLI prints `"0"` because `String(-0)` is `"0"`, so users don't see it.
- Library callers using `assert.equal`, `Object.is` or `JSON`-style checks will see `-0`.
- Either normalise the final result (`result === 0 ? 0 : result`) or document the behaviour. A test would pin it down either way.

### F4 (low): the tokenizer's whitespace handling is broader than the spec
`/\s/` accepts NBSP, U+2028 and U+FEFF. Spec §8 says "only the characters `0-9 . + - * / ( )` and whitespace". That is arguably fine, but make it explicit by using `' \t\n\r'` or by documenting the choice.

### F5 (low): minor consistency issues
- `tokenize(nonString)` throws `SyntaxError_`, while the spec says `TypeError_` for non-string input. This is reachable only because `tokenize`, `parse` and `evaluate` are re-exported from `index.js`.
- `evalNode` has no `default` case. An unknown node type returns `undefined`, which the final check then reports as a misleading `RangeError_`.
- `Object.is(right, -0) || Object.is(right, +0)` is redundant, because `right === 0` already covers both.
- The CLI calls `process.exit(exitCode)` straight after `stdout.write`. That can truncate output when stdout is a pipe. Prefer `process.exitCode = run(...)`.
- The non-`CalcError` branch in `run()` returns exit code 1. Spec §7 reserves 1 for `CalcError`, so an internal bug is reported like a user error. Consider a distinct code, or re-throw.

## Missing or weak tests

1. **Boundary tests are missing.** Test 30 only checks 101 nested parentheses. Add 100 nested parentheses succeeding. Test 31 only checks 1001 characters. Add exactly 1000 characters succeeding.
2. **Position coverage is thin.** Spec test 34 is tested only for `2+x` (a tokenizer error). Add position assertions for parser errors:
   - `1 2` → 2
   - `(1+2` → 4
   - `1+2)` → 3
   - `2+` → 2
   - `()` → 1
   - `1/0` → the operator position
3. **Unary and precedence edge cases are untested.**
   - `-2*3`, `-(2+3)`, `2/-4`, `2--3`, `1+-+2`
   - `1(2)` and `(1)(2)`, which should fail because implicit multiplication isn't supported
   - `2.`, which is valid
4. **Unary chains aren't depth-limited.** Up to 999 `-` characters recurse without a limit. That is fine for the stack today, but add a test so a future change to the 1000-character limit doesn't create a stack-overflow path.
5. **Test 29 doesn't assert "no side effects".** It only checks the error type. Consider asserting that `process.exit` isn't called, or just drop the claim from the test name.
6. **The static test is easy to bypass.** The regex `/\b(eval|Function|vm)\b\s*\(/` misses:
   - `new Function` without a call
   - `import vm from 'node:vm'`
   - `globalThis['eval']`
   - `child_process`

   Add checks for `node:vm`, `vm`, `child_process` and `new Function`. It also scans only `.js` files.
7. **CLI tests are thin.**
   - The stack-trace check looks for the substrings `at evalNode` and `at calculate`. Use `!/^\s+at /m.test(stderr)` instead.
   - There is no CLI test for a syntax error (exit 1 plus `(at position N)`).
   - There is no test for `0.1+0.2` output (see D2).
   - There is no test for an empty-string argument (`""`).
   - There is no test for the symlink or `bin` path (F1).
8. **Tests depend on the working directory.** `path.resolve('src/cli.js')` and `path.resolve('src')` only work when run from the repo root. Use `fileURLToPath(new URL('../src/cli.js', import.meta.url))`. Add a `timeout` to `spawnSync`.

## Spec and Definition of Done gaps

- **D1:** The README lists the error class names but not the `code` strings (`SYNTAX_ERROR`, `DIVISION_BY_ZERO`, `RANGE_ERROR`, `TYPE_ERROR`). The spec's DoD requires the error codes to be documented.
- **D2:** Spec test 16 says the float-formatting decision "must be documented", and the README doesn't mention it. The CLI prints raw `String(result)`, so `0.1+0.2` prints `0.30000000000000004`. Document this, or implement the 12-significant-digit option. Open item 1 in the spec is still unresolved.
- **D3:** `package.json` has no `"engines": { "node": ">=22" }`, although Node 22+ is a stated requirement.
- **D4:** The README shell examples don't say that expressions containing `*` or `(` need quoting. For example, `node src/cli.js 1 + 2 * 3` unquoted is glob-expanded by the shell.
- **D5:** The diff shows every file as `new file`, including `README.md` and `package.json`. The spec says the repo layout was never inspected. Confirm the base branch really has none of these files, or the patch will conflict. Also confirm the work is on a feature branch and not the default branch.
- **D6 (nit):** `src/cli.js` is committed as mode 100644 although it has a shebang. npm sets the bit on install, so this only matters for direct execution. There is also no `.gitignore`.

## What checks out

- The grammar, left-associativity, unary-minus precedence (`2*-3`, `--4`) and the empty-parentheses and unmatched-parenthesis errors are all correct.
- There is no `eval`, `Function` or `vm` in `src/`.
- Test 33's input (26 factors of about 1e20) does overflow at a `*` node, and its length is under 1000, so the test is valid.
- Test 31's input is exactly 1001 characters.

## Suggested priority

1. Fix F1 and F2, with tests.
2. Add the boundary, position and unary tests.
3. Close D1–D3 and D5.
4. Handle the low-severity items as time allows.
