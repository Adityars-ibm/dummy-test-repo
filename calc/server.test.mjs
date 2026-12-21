import test from 'node:test'
import assert from 'node:assert/strict'
import { createCalculatorServer } from './server.mjs'

async function withServer(fn) {
  const server = createCalculatorServer()
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  const base = `http://127.0.0.1:${port}`
  try {
    await fn(base)
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
}

test('GET /healthz returns ok and uptimeSeconds', async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/healthz`)
    assert.equal(res.status, 200)
    const body = await res.json()
    assert.equal(body.status, 'ok')
    assert.equal(typeof body.uptimeSeconds, 'number')

    const post = await fetch(`${base}/healthz`, { method: 'POST' })
    assert.equal(post.status, 405)
  })
})

test('POST /calculate evaluates valid expressions using real engine', async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/calculate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ expression: '2 + 3 * (4 - 1)' }),
    })
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), { expression: '2 + 3 * (4 - 1)', result: 11 })
  })
})

test('POST /calculate maps real engine domain errors to 422', async () => {
  await withServer(async (base) => {
    const divZero = await fetch(`${base}/calculate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expression: '1 / 0' }),
    })
    assert.equal(divZero.status, 422)
    assert.equal((await divZero.json()).error, 'division_by_zero')

    const overflow = await fetch(`${base}/calculate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expression: '1e400' }),
    })
    assert.equal(overflow.status, 422)
  })
})

test('POST /calculate enforces content-type, schema, size cap, and target validation', async () => {
  await withServer(async (base) => {
    const wrongType = await fetch(`${base}/calculate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/jsonx' },
      body: '{}',
    })
    assert.equal(wrongType.status, 415)

    const empty = await fetch(`${base}/calculate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '',
    })
    assert.equal(empty.status, 400)

    const extraKey = await fetch(`${base}/calculate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"expression":"1+1","__proto__":{}}',
    })
    assert.equal(extraKey.status, 400)

    const huge = await fetch(`${base}/calculate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expression: '1+'.repeat(2500) + '1' }),
    })
    assert.equal(huge.status, 413)

    const missing = await fetch(`${base}/nope`)
    assert.equal(missing.status, 404)
  })
})
