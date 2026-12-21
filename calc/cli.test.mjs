import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { CalcError, evaluate } from './engine.mjs'

const cliPath = fileURLToPath(new URL('./cli.mjs', import.meta.url))

function execCli(args) {
  return spawnSync(process.execPath, [cliPath, ...args], { encoding: 'utf8' })
}

test('evaluates arithmetic, precedence, parentheses, unary signs, and decimals', () => {
  assert.equal(evaluate('2 + 3 * (4 - 1)'), 11)
  assert.equal(evaluate(' -3.5 + .5 * +2 '), -2.5)
  assert.equal(evaluate('10 / 4'), 2.5)
  assert.equal(evaluate('0 * -5'), 0)
  assert.equal(evaluate('2. + 3'), 5)
})

test('rejects division by zero, overflow, invalid tokens, and eval injection', () => {
  assert.throws(() => evaluate('1 / 0'), (err) => err instanceof CalcError && err.code === 'division_by_zero')
  assert.throws(() => evaluate('1e400'), (err) => err instanceof CalcError)
  assert.throws(() => evaluate('process.exit(1)'), (err) => err instanceof CalcError && err.code === 'unexpected_token')
  assert.throws(() => evaluate(''), (err) => err instanceof CalcError && err.code === 'empty_expression')
  assert.throws(() => evaluate('(1 + 2'), (err) => err instanceof CalcError && err.code === 'missing_paren')
  assert.throws(() => evaluate('1 +'.repeat(100)), (err) => err instanceof CalcError && err.code === 'expression_too_long')
})

test('CLI returns expected output, JSON mode, and exit codes', () => {
  const ok = execCli(['2 + 3 * 4'])
  assert.equal(ok.status, 0)
  assert.equal(ok.stdout.trim(), '14')

  const json = execCli(['--json', '(1 + 2) * 3'])
  assert.equal(json.status, 0)
  assert.deepEqual(JSON.parse(json.stdout), { expression: '(1 + 2) * 3', result: 9 })

  const divZero = execCli(['1 / 0'])
  assert.equal(divZero.status, 1)
  assert.match(divZero.stderr, /division_by_zero/)

  const usage = execCli([])
  assert.equal(usage.status, 2)
  assert.match(usage.stderr, /Usage:/)
})

test('engine contains no eval, Function, or vm usage', () => {
  const src = readFileSync(new URL('./engine.mjs', import.meta.url), 'utf8')
  const codeWithoutComments = src.replace(/\/\/.*$/gm, '')
  assert.doesNotMatch(codeWithoutComments, /\b(?:eval|Function|vm)\s*\(/)
})
