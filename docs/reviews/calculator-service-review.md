# Review: Calculator HTTP Service patch

**Verdict:** Advisory only. Request changes before merge.

I ran nothing and wrote nothing. The workspace is empty, apart from `.bob/`, so `calc/engine.mjs`, revision `d01070ed` and the test run are all unverified. This review reads the patch against the spec and nothing else.

The structure is good. It uses `node:http` only, builds routes with `Object.hasOwn` to avoid prototype lookups, and checks operation names with `hasOwn` as well. A `__proto__` key in the body is rejected as an unknown field. The status-code table is implemented faithfully.

## High: spec blockers and correctness

1. **Step 0 is still open, and the code hard-codes guesses.**
   - The patch assumes `engine.calculate(op, ...operands)`, the operation names and arity (`add`, `subtract`, `multiply`, `divide`, all binary), and that domain errors are a `RangeError` or an error named `CalculationError`.
   - If the engine's real export differs, `defaultCalculate` is `undefined`. The server starts normally and every valid request returns 500. `/healthz` stays green, so a broken deploy looks healthy.
   - Fix: fail fast at startup, for example `if (typeof defaultCalculate !== 'function') throw …`. Better still, derive the supported operations from the engine if it exposes them.

2. **`err instanceof RangeError` is too broad.**
   - The JS runtime also throws `RangeError` for stack overflow, an invalid array length, `toFixed` digits and similar cases.
   - Those would return 422 with `String(err.message)`. That leaks internals, which breaks the "never echoes internals" rule.
   - Fix: match only the engine's real error class or code once Step 0 identifies it. If the engine throws a plain `Error('Division by zero')`, the real engine gives 500 and spec test 10 fails.

3. **Domain-error tests never touch the real engine.**
   - Tests 10 and "non-finite result" use stubs that throw a `RangeError` or return `Infinity`. Nothing checks that real `divide(1, 0)` maps to 422.
   - Add a test that calls the real engine with `[1, 0]`. Also add one for overflow, such as `multiply` with `1e200` and `1e200`.

4. **Unexpected 500s are silently swallowed.**
   - `handle(...).catch(() => …)` discards the error and nothing is logged. An operator sees only a generic 500.
   - Fix: log `err.stack` server-side with `console.error`. Keep the client body generic.

5. **A malformed request URL gives 500.**
   - `new URL(req.url, 'http://localhost')` throws on inputs such as `//`. The async rejection is caught and returned as `internal_error`.
   - Wrap the parse and return 400 `invalid_request`.
   - Protocol-relative targets such as `//evil/healthz` are parsed with `evil` as the host and `/healthz` as the path, so they route to the health handler. Parse only `req.url.split('?')[0]`, or reject targets that don't start with a single `/`.

## Medium

6. **`readBody` does not stop an oversized upload.**
   - After the limit is crossed it keeps draining the entire stream and replies 413 only at the end. The "1 MiB cap" bounds memory but not bandwidth or time.
   - Fix: check `Content-Length` up front and reply 413 with `Connection: close`. For chunked bodies, reply 413 and call `req.destroy()` once the limit is exceeded.

7. **Graceful shutdown can hang.**
   - `server.close()` waits for in-flight requests with no force-exit timer. A stuck request or keep-alive socket means SIGTERM never exits.
   - Fix: add an `unref`'d timer, for example 5–10 s, that calls `process.exit(1)` or `closeAllConnections()`.
   - The SIGTERM test has no timeout, so a regression would hang CI instead of failing.

8. **The SIGTERM test builds the script path with `new URL(...).pathname`.** That string is percent-encoded and breaks on paths with spaces or on Windows. Use `fileURLToPath`.

9. **`package.json` is a new file.**
   - The task is to evolve an existing CLI. If a `package.json` already exists, this patch conflicts with it or overwrites its scripts and name. Merge into it rather than recreating it.
   - Add `"engines": {"node": ">=18.17"}` or similar. The code uses `Object.hasOwn`, `closeAllConnections` and the built-in `fetch`. `node --test` with no arguments also behaves differently across Node versions. Note that it would pick up any CLI tests too.

10. **`PORT` parsing is lax.** An empty `PORT` becomes `Number('') === 0`, which silently picks a random port. `abc` gives `NaN`, and `listen` throws with a stack trace. Validate it, and add a `server.on('error')` handler for `EADDRINUSE`.

## Low

11. Node's built-in 400 for malformed HTTP is plain text. That conflicts with "all responses are JSON". A `clientError` handler would fix it.
12. `HEAD` and `OPTIONS` on `/healthz` return 405. That is acceptable, but probes sometimes use `HEAD`. Decide deliberately and document it.
13. The test "server/ imports only `node:`" matches single-line static imports only. It misses multi-line imports, dynamic `import()` and `require`. The spec's acceptance test 12, that the engine diff is empty, is only a README note. Automate it in CI, or accept that it is a manual check.
14. `assert.doesNotMatch(text, /…|\bat\s/)` is a weak check for leaked stack traces. Assert that the body deep-equals the exact generic error object.

## Missing tests to add

- Missing `Content-Type` header, and `application/json; charset=utf-8` (should be accepted). Also `application/jsonx` (should get 415).
- A body of exactly 1 MiB (accepted, so a 400 for bad JSON rather than 413). A 413 sent via `Content-Length`.
- Empty body (400 `invalid_json`).
- Operand `1e999`, which parses to `Infinity` (400).
- `operands` that is not an array.
- `operation` set to `"constructor"`, `"toString"` or `"__proto__"` (400).
- A body with a `__proto__` key (400).
- Duplicate keys in the body.
- Malformed target such as `//`, once item 5 is fixed.
- Real-engine divide by zero, and overflow to `Infinity` (422).
- A SIGINT test, and a test that SIGTERM exits with in-flight keep-alive connections open.

## Suggested priority

Fix items 1–5 before merge. They are all small changes in `server/app.mjs`. Items 6–9 are worth doing in the same PR. Items 10–14 can be follow-ups. Once Step 0 is done, remove the "ASSUMPTION" comments and the README section on assumptions, and replace them with the verified facts.
