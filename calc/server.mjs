import { createServer } from 'node:http'
import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { CalcError, evaluate } from './engine.mjs'

if (typeof evaluate !== 'function') {
  throw new Error('calc/engine.mjs must export an evaluate() function')
}

const MAX_BODY_BYTES = 4096
const STARTED_AT = Date.now()

function sendJson(res, status, payload, extraHeaders = {}) {
  if (res.writableEnded || res.destroyed) return
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
    ...extraHeaders,
  })
  res.end(body)
}

function readJsonBody(req) {
  const rawLength = req.headers['content-length']
  if (rawLength !== undefined) {
    const len = Number(rawLength)
    if (!Number.isInteger(len) || len < 0 || len > MAX_BODY_BYTES) {
      return Promise.reject({ status: 413, error: 'payload_too_large', message: `Body exceeds ${MAX_BODY_BYTES} bytes.` })
    }
  }
  return new Promise((resolve, reject) => {
    const chunks = []
    let bytes = 0
    let done = false

    function fail(err) {
      if (done) return
      done = true
      reject(err)
    }

    req.on('data', (chunk) => {
      if (done) return
      bytes += chunk.byteLength
      if (bytes > MAX_BODY_BYTES) {
        req.pause()
        fail({ status: 413, error: 'payload_too_large', message: `Body exceeds ${MAX_BODY_BYTES} bytes.` })
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('error', () => fail({ status: 400, error: 'invalid_request', message: 'Failed to read request body.' }))
    req.on('end', () => {
      if (done) return
      done = true
      const text = Buffer.concat(chunks).toString('utf8')
      if (!text.trim()) {
        reject({ status: 400, error: 'invalid_json', message: 'Request body must not be empty.' })
        return
      }
      try {
        resolve(JSON.parse(text))
      } catch {
        reject({ status: 400, error: 'invalid_json', message: 'Request body must be valid JSON.' })
      }
    })
  })
}

function isJsonContentType(header) {
  if (typeof header !== 'string') return false
  const mediaType = header.split(';')[0].trim().toLowerCase()
  return mediaType === 'application/json'
}

export function createCalculatorServer() {
  const server = createServer(async (req, res) => {
    const rawUrl = req.url ?? ''
    if (!rawUrl.startsWith('/') || rawUrl.startsWith('//')) {
      sendJson(res, 400, { error: 'invalid_request', message: 'Malformed request target.' })
      return
    }
    let pathname
    try {
      pathname = new URL(rawUrl, 'http://localhost').pathname
    } catch {
      sendJson(res, 400, { error: 'invalid_request', message: 'Malformed request target.' })
      return
    }

    const method = req.method ?? 'GET'
    if (pathname === '/healthz') {
      if (method !== 'GET') {
        sendJson(res, 405, { error: 'method_not_allowed' }, { Allow: 'GET' })
        return
      }
      sendJson(res, 200, {
        status: 'ok',
        uptimeSeconds: Math.round((Date.now() - STARTED_AT) / 1000),
      })
      return
    }

    if (pathname === '/calculate') {
      if (method !== 'POST') {
        sendJson(res, 405, { error: 'method_not_allowed' }, { Allow: 'POST' })
        return
      }
      if (!isJsonContentType(req.headers['content-type'])) {
        sendJson(res, 415, { error: 'unsupported_media_type', message: 'Content-Type must be application/json.' })
        return
      }
      try {
        const body = await readJsonBody(req)
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          sendJson(res, 400, { error: 'invalid_request', message: 'Body must be a JSON object.' })
          return
        }
        const keys = Object.keys(body)
        if (keys.length !== 1 || keys[0] !== 'expression' || typeof body.expression !== 'string') {
          sendJson(res, 400, {
            error: 'invalid_request',
            message: 'Body must contain only a string "expression" field.',
          })
          return
        }
        const result = evaluate(body.expression)
        sendJson(res, 200, { expression: body.expression, result })
      } catch (err) {
        if (err instanceof CalcError) {
          sendJson(res, 422, { error: err.code, message: err.message, position: err.position })
          return
        }
        if (err && typeof err === 'object' && typeof err.status === 'number' && typeof err.error === 'string') {
          sendJson(res, err.status, { error: err.error, message: err.message })
          return
        }
        console.error('Unexpected calculator server error:', err)
        sendJson(res, 500, { error: 'internal_error', message: 'Unexpected server error.' })
      }
      return
    }

    sendJson(res, 404, { error: 'not_found' })
  })

  server.on('clientError', (_err, socket) => {
    if (socket.writable) {
      const body = JSON.stringify({ error: 'invalid_request', message: 'Malformed HTTP request.' })
      socket.end(
        `HTTP/1.1 400 Bad Request\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`,
      )
    }
  })

  return server
}

function parsePort(raw) {
  if (raw === undefined) return 8080
  if (!/^\d+$/.test(raw.trim())) {
    throw new Error(`Invalid PORT: "${raw}"`)
  }
  const port = Number(raw.trim())
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`PORT out of range (1-65535): ${port}`)
  }
  return port
}

function isDirectEntry() {
  if (!process.argv[1]) return false
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (isDirectEntry()) {
  const port = parsePort(process.env.PORT)
  const host = process.env.HOST?.trim() || '127.0.0.1'
  const server = createCalculatorServer()
  server.on('error', (err) => {
    console.error('Server failed to start:', err.message)
    process.exit(1)
  })
  server.listen(port, host, () => {
    console.log(JSON.stringify({ event: 'calculator_service_listening', url: `http://${host}:${port}` }))
  })
  const shutdown = () => {
    const forceTimer = setTimeout(() => {
      server.closeAllConnections?.()
      process.exit(1)
    }, 5000)
    forceTimer.unref()
    server.close(() => {
      clearTimeout(forceTimer)
      process.exit(0)
    })
  }
  process.once('SIGTERM', shutdown)
  process.once('SIGINT', shutdown)
}
