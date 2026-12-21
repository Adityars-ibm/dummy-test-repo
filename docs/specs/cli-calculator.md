# Implementation Spec: CLI Calculator Core & Safe Expression Parser

**Run:** `run-06fb4439-9620-4df6-959b-52cc2d94e3f9` · **Stage:** spec · **Revision:** 2

**Status of evidence:** The repo (`Adityars-ibm/dummy-test-repo` @ `d01070e`) has not been inspected. Its layout, `package.json` and test tooling are unverified. This spec makes no assumptions about existing files. Confirm the layout before implementation.

## 1. Goal

Build a zero-dependency Node.js (22+) calculator engine. It uses a pure recursive-descent parser, with **no `eval()` or `Function()`**. A thin CLI wrapper calls the engine and the engine has unit tests.

## 2. Scope

**In scope**
- Operators: `+ - * /`, parentheses, and unary `+` and `-`.
- Decimal numbers, such as `3.14`, `.5` and `2.`. Scientific notation (`1e3`) is out of scope for v1.
- Whitespace is ignored.
- Typed errors with a character position.
- A CLI entry point: `node src/cli.js "<expr>"`.
- Tests using the built-in `node:test` and `node:assert` modules.

**Out of scope (to prevent scope creep)**
- Scientific functions such as `sin`, `log` and `sqrt`.
- The `^` and `%` operators.
- Variables, constants and a REPL.
- Any runtime dependency.

## 3. Branching

The default branch is treated as the deployed application. All work goes on a feature branch, for example `feat/calculator-core`, and reaches the default branch through a PR. Never commit directly to the default branch.

## 4. Proposed Layout

Adjust this to match the repo once it has been inspected.

```
src/engine/tokenizer.js   # tokenize(str) -> Token[]
src/engine/parser.js      # parse(tokens) -> AST
src/engine/evaluate.js    # evaluate(ast) -> number
src/engine/index.js       # calculate(str) -> number
src/engine/errors.js      # CalcError subclasses
src/cli.js                # I/O only, no logic
test/engine.test.js
test/cli.test.js
package.json              # "test": "node --test"
```

## 5. Grammar

```
expr    := term (('+' | '-') term)*
term    := unary (('*' | '/') unary)*
unary   := ('+' | '-') unary | primary
primary := NUMBER | '(' expr ')'
```

- `*` and `/` bind tighter than `+` and `-`.
- `+` and `-` are left-associative.
- Unary minus binds tighter than `*`. So `-2*3` is `-6`, and `2*-3` is `-6`.

## 6. Public API

- `calculate(input: string): number`. It is pure, has no I/O and keeps no global state.
- Errors extend `CalcError` and carry `{ code, position }`.
  - `SyntaxError_`: bad token, unbalanced parentheses, unexpected end, or an empty input.
  - `DivisionByZeroError`: the divisor is `0` or `-0`.
  - `RangeError_`: the result is `NaN` or `±Infinity`. This is a safety net.
  - `TypeError_`: the input is not a string.

## 7. CLI Behaviour

- It joins `argv[2..]` into one expression.
- On success it prints the result to stdout and exits with code 0.
- On a `CalcError` it prints `Error: <message> (at position N)` to stderr and exits with code 1.
- With no arguments it prints a usage line to stderr and exits with code 2.
- It never echoes a stack trace for expected errors.

## 8. Security and Robustness Requirements

- The code contains no `eval`, no `new Function` and no `vm`. A test greps `src/` to enforce this.
- The tokenizer accepts only the characters `0-9 . + - * / ( )` and whitespace.
- Reject an input longer than 1000 characters.
- Reject a nesting depth above 100 with a `CalcError`, not a stack overflow.
- Input such as `process.exit()`, `require('fs')` or `constructor` must fail to tokenize and never execute.

## 9. Acceptance Tests

| # | Input | Expected |
|---|---|---|
| 1 | `1+2` | `3` |
| 2 | `5-8` | `-3` |
| 3 | `4*2.5` | `10` |
| 4 | `9/3` | `3` |
| 5 | `2+3*4` | `14` (precedence) |
| 6 | `(2+3)*4` | `20` |
| 7 | `10-4-3` | `3` (left-associative) |
| 8 | `100/10/2` | `5` (left-associative) |
| 9 | `-5+2` | `-3` |
| 10 | `2*-3` | `-6` |
| 11 | `--4` | `4` |
| 12 | `+7` | `7` |
| 13 | `((1+2)*(3+4))` | `21` |
| 14 | `  1 +   2 ` | `3` (whitespace) |
| 15 | `.5+.5` | `1` |
| 16 | `0.1+0.2` | `0.30000000000000004`. The engine does no rounding. The CLI may format to 12 significant digits, and this decision must be documented. |
| 17 | `1/0` | `DivisionByZeroError` |
| 18 | `1/(2-2)` | `DivisionByZeroError` |
| 19 | `0/5` | `0` |
| 20 | `` or `   ` | `SyntaxError_` (empty) |
| 21 | `2+` | `SyntaxError_` (unexpected end) |
| 22 | `*3` | `SyntaxError_` |
| 23 | `(1+2` | `SyntaxError_` (unclosed) |
| 24 | `1+2)` | `SyntaxError_` (unmatched) |
| 25 | `()` | `SyntaxError_` |
| 26 | `1 2` | `SyntaxError_` (adjacent numbers) |
| 27 | `1..2` or `1.2.3` | `SyntaxError_` |
| 28 | `2 ^ 3`, `sin(1)`, `1e3` | `SyntaxError_` (out of scope) |
| 29 | `process.exit()` or `require('fs')` | `SyntaxError_`, with no side effects |
| 30 | `(` repeated 101 times | `CalcError`, not a stack overflow |
| 31 | A string of 1001 characters | `CalcError` |
| 32 | `calculate(null)` or `calculate(5)` | `TypeError_` |
| 33 | `1e308*10` is unreachable, so use `99999999999999999999*99999999999999999999*…` until the result overflows | `RangeError_` |
| 34 | Errors carry the right `position`, for example `2+x` gives `position: 2`. | |

**CLI tests** (spawn `node src/cli.js`)
- `"1+2"` gives stdout `3` and exit code 0.
- `1 + 2` as separate args gives `3`.
- `"1/0"` gives stderr containing `Error`, exit code 1 and no stack trace.
- No arguments gives exit code 2 and a usage message.

**Static test**
- No file under `src/` matches `/\b(eval|Function|vm)\b\s*\(/`.

## 10. Definition of Done

- All acceptance tests pass with `node --test` on Node 22+.
- The engine has no runtime dependencies. `package.json` has an empty or absent `dependencies` field.
- The engine is importable without side effects, and the CLI contains no parsing logic.
- A README section documents usage, the supported grammar and the error codes.
- The work is submitted as a PR from a feature branch, and the default branch is untouched.

## 11. Risks and Mitigations

| Risk | Mitigation |
|---|---|
| Scope creep to scientific functions | The out-of-scope list is enforced by tests 28 and 29. |
| Float precision surprises | Document the behaviour. The engine does no rounding. The CLI formats the output (test 16). |
| Stack overflow on deep nesting | Depth limit of 100 (test 30). |
| Unary and precedence bugs | Tests 5–12. |
| Unverified repo structure | Inspect the repo and adapt the layout in §4 before coding. |

## 12. Open Items for the Manager

1. Confirm the CLI output formatting policy (raw JS number or 12 significant digits).
2. Confirm the repo's module system (ESM or CJS) and any existing test tooling.
3. Confirm the feature branch name.
