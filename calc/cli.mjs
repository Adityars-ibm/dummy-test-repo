#!/usr/bin/env node
import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { CalcError, evaluate } from './engine.mjs'

export function runCli(argv, io = { stdout: process.stdout, stderr: process.stderr }) {
  const args = [...argv]
  let json = false
  if (args[0] === '--json') {
    json = true
    args.shift()
  }
  if (args.length !== 1) {
    io.stderr.write('Usage: calc [--json] "<expression>"\n')
    return 2
  }
  try {
    const expression = args[0]
    const result = evaluate(expression)
    if (json) {
      io.stdout.write(`${JSON.stringify({ expression, result })}\n`)
    } else {
      io.stdout.write(`${result}\n`)
    }
    return 0
  } catch (err) {
    if (err instanceof CalcError) {
      io.stderr.write(
        json
          ? `${JSON.stringify({ error: err.code, message: err.message, position: err.position })}\n`
          : `Error (${err.code}): ${err.message}\n`,
      )
      return 1
    }
    io.stderr.write('Error (internal_error): Unexpected calculation error\n')
    return 1
  }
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
  process.exitCode = runCli(process.argv.slice(2))
}
