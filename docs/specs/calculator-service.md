# Implementation Spec: Calculator HTTP Service (`/healthz`, `/calculate`)

**Caveat:** I did not inspect the repo. The workspace has no matching files, and the evidence says the same. The export shape and error behavior of `calc/engine.mjs` are unverified. So are revision `d01070ed…` and whether the default branch matches what is deployed. Step 0 resolves these before coding starts.

## 1. Scope
**In scope**
- A Node.js HTTP service that uses only `node:http`, with zero external dependencies.
- `GET /healthz` and `POST /calculate`.
- Strict JSON request validation.
- `calc/engine.mjs` reused **unchanged**.

**Out of scope:** persistence, auth, rate limiting, TLS, and any change to the engine.

## 2. Step 0: Pre-implementation checks (blockers)
1. Read `calc/engine.mjs`. Record its export names and signature, and whether it throws or returns errors. Also record its supported operations and its number semantics, such as division by zero, NaN and Infinity.
2. Confirm the CLI's current call path into the engine, so the HTTP layer maps onto it exactly.
3. Resolve the open question: is the default branch the deployed app? Branch from the default branch if it is. If it isn't, branch from the deployed ref and record that choice in the PR.
4. Confirm that revision `d01070ed…` is the base.

If the engine's contract can't be satisfied without editing it, stop and escalate. Don't edit the engine.

## 3. Design
**Files (proposed)**
- `server/app.mjs`: exports `createServer()`, containing routing, validation and the engine call. This lets tests start it on an ephemeral port.
- `server/index.mjs`: reads `PORT` (default `3000`), calls `listen`, and handles SIGTERM/SIGINT shutdown.
- `package.json`: add a `start` script and `test` script (`node --test`) only. No dependencies.

**Contract**

`GET /healthz` returns `200`, `Content-Type: application/json` and `{"status":"ok"}`.

`POST /calculate`
- Request: `Content-Type: application/json`. The body shape is determined by the engine's inputs. The placeholder below is to be finalized in Step 0.
  ```json
  { "operation": "<string>", "operands": [<number>, ...] }
  ```
- Success: `200` with `{"result": <number>}`.
- Error: `{"error": {"code": "<string>", "message": "<string>"}}`.

**Validation (strict)**
- The body must parse as a JSON object.
- Unknown top-level keys are rejected.
- `operation` must be in the engine's supported set.
- Operands must be finite numbers with the correct arity.
- The body is capped at 1 MiB, enforced by counting bytes while reading.

**Status codes**

| Condition | Status | code |
|---|---|---|
| Valid input | 200 | n/a |
| Malformed JSON | 400 | `invalid_json` |
| Schema violation (unknown or missing field, wrong type) | 400 | `invalid_request` |
| Wrong `Content-Type` | 415 | `unsupported_media_type` |
| Body over the limit | 413 | `payload_too_large` |
| Unknown path | 404 | `not_found` |
| Known path, wrong method | 405 with an `Allow` header | `method_not_allowed` |
| Engine-reported domain error (such as division by zero) | 422 | `calculation_error` |
| Unexpected exception | 500 with a generic message, no stack trace | `internal_error` |

All responses are JSON. The server never echoes raw input or internals.

## 4. Acceptance tests
Use `node:test` with `fetch` against `createServer()` on port 0. The tests need no network access and no dependencies.

1. `GET /healthz` returns 200, a JSON content type, and `{status:"ok"}`.
2. `POST /healthz` returns 405 with `Allow: GET`.
3. `POST /calculate` with a valid body returns 200 and a `result` equal to the engine's direct output. The test imports `calc/engine.mjs` and compares.
4. Each supported operation gives the same result as calling the engine directly.
5. Malformed JSON returns 400 `invalid_json`.
6. Each of these returns 400 `invalid_request`:
   - missing field
   - extra field
   - non-numeric operand
   - string `"1"` as an operand
   - null
   - array body
   - unsupported operation
   - wrong operand count
7. A non-JSON `Content-Type` returns 415.
8. A body over 1 MiB returns 413, and the server keeps serving afterwards.
9. `GET /calculate` returns 405. `GET /nope` returns 404.
10. An engine domain error such as division by zero returns 422 with the engine's message. The exact behavior is confirmed in Step 0.
11. A forced engine exception, via an injected stub, returns 500 with a generic body and no stack trace.
12. `git diff <base> -- calc/engine.mjs` is empty.
13. `package.json` has no `dependencies` or `devDependencies`. Only `node:` imports appear in `server/`.
14. Manual smoke test: `npm start`, then `curl localhost:3000/healthz` returns 200.
15. SIGTERM exits cleanly with code 0.

## 5. Definition of done
- All acceptance tests pass with `node --test`.
- The engine is untouched and there are no new dependencies.
- The PR notes the branch-base decision and any Step 0 findings.
- A README snippet gives the `curl` examples for both endpoints.

## 6. Risks
| Risk | Mitigation |
|---|---|
| The engine's export shape or error semantics are unknown | Step 0; adapt the HTTP layer only. |
| The default branch differs from what is deployed | Resolve before branching. |
| Floating-point results such as NaN or Infinity can't be serialized to JSON | Map non-finite results to 422 `calculation_error`. |
| The `package.json` module type may conflict with `.mjs` | Use `.mjs` consistently. |
