// Pure zero-dependency recursive-descent expression calculator (no eval / Function).

export class CalcError extends Error {
  constructor(code, message, position = null) {
    super(message)
    this.name = 'CalcError'
    this.code = code
    this.position = position
  }
}

const MAX_EXPRESSION_LENGTH = 256
const MAX_DEPTH = 64

function tokenize(input) {
  const tokens = []
  let i = 0
  while (i < input.length) {
    const ch = input[i]
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i += 1
      continue
    }
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '(' || ch === ')') {
      tokens.push({ type: ch, position: i })
      i += 1
      continue
    }
    if ((ch >= '0' && ch <= '9') || ch === '.') {
      const start = i
      let seenDot = false
      let seenDigit = false
      while (i < input.length) {
        const c = input[i]
        if (c >= '0' && c <= '9') {
          seenDigit = true
          i += 1
        } else if (c === '.' && !seenDot) {
          seenDot = true
          i += 1
        } else {
          break
        }
      }
      if (!seenDigit) {
        throw new CalcError('invalid_number', `Invalid number at position ${start}`, start)
      }
      const raw = input.slice(start, i)
      const value = Number(raw)
      if (!Number.isFinite(value)) {
        throw new CalcError('non_finite', `Number out of finite range at position ${start}`, start)
      }
      tokens.push({ type: 'number', value, position: start })
      continue
    }
    throw new CalcError('unexpected_token', `Unexpected character '${ch}' at position ${i}`, i)
  }
  return tokens
}

export function evaluate(expression) {
  if (typeof expression !== 'string') {
    throw new CalcError('invalid_input', 'Expression must be a string', 0)
  }
  const trimmed = expression.trim()
  if (trimmed.length === 0) {
    throw new CalcError('empty_expression', 'Expression must not be empty', 0)
  }
  if (expression.length > MAX_EXPRESSION_LENGTH) {
    throw new CalcError(
      'expression_too_long',
      `Expression exceeds maximum length of ${MAX_EXPRESSION_LENGTH}`,
      MAX_EXPRESSION_LENGTH,
    )
  }

  const tokens = tokenize(expression)
  let pos = 0

  function peek() {
    return tokens[pos] ?? null
  }

  function consume() {
    const tok = tokens[pos]
    pos += 1
    return tok
  }

  function ensureFinite(val, position) {
    if (!Number.isFinite(val)) {
      throw new CalcError('non_finite', 'Result is out of finite numeric range', position)
    }
    return Object.is(val, -0) ? 0 : val
  }

  function parseExpr(depth) {
    if (depth > MAX_DEPTH) {
      throw new CalcError('max_depth', 'Expression nesting depth exceeded', peek()?.position ?? 0)
    }
    let left = parseTerm(depth + 1)
    while (true) {
      const tok = peek()
      if (!tok || (tok.type !== '+' && tok.type !== '-')) break
      consume()
      const right = parseTerm(depth + 1)
      left = ensureFinite(tok.type === '+' ? left + right : left - right, tok.position)
    }
    return left
  }

  function parseTerm(depth) {
    if (depth > MAX_DEPTH) {
      throw new CalcError('max_depth', 'Expression nesting depth exceeded', peek()?.position ?? 0)
    }
    let left = parseUnary(depth + 1)
    while (true) {
      const tok = peek()
      if (!tok || (tok.type !== '*' && tok.type !== '/')) break
      consume()
      const right = parseUnary(depth + 1)
      if (tok.type === '/') {
        if (right === 0) {
          throw new CalcError('division_by_zero', 'Division by zero', tok.position)
        }
        left = ensureFinite(left / right, tok.position)
      } else {
        left = ensureFinite(left * right, tok.position)
      }
    }
    return left
  }

  function parseUnary(depth) {
    if (depth > MAX_DEPTH) {
      throw new CalcError('max_depth', 'Expression nesting depth exceeded', peek()?.position ?? 0)
    }
    const tok = peek()
    if (!tok) {
      throw new CalcError('unexpected_eof', 'Unexpected end of expression', expression.length)
    }
    if (tok.type === '+') {
      consume()
      return parseUnary(depth + 1)
    }
    if (tok.type === '-') {
      consume()
      return ensureFinite(-parseUnary(depth + 1), tok.position)
    }
    return parsePrimary(depth + 1)
  }

  function parsePrimary(depth) {
    const tok = peek()
    if (!tok) {
      throw new CalcError('unexpected_eof', 'Unexpected end of expression', expression.length)
    }
    if (tok.type === 'number') {
      consume()
      return tok.value
    }
    if (tok.type === '(') {
      consume()
      const val = parseExpr(depth + 1)
      const close = peek()
      if (!close || close.type !== ')') {
        throw new CalcError('missing_paren', 'Expected closing parenthesis', expression.length)
      }
      consume()
      return val
    }
    throw new CalcError('unexpected_token', `Unexpected token '${tok.type}' at position ${tok.position}`, tok.position)
  }

  const result = parseExpr(0)
  const leftover = peek()
  if (leftover) {
    throw new CalcError(
      'unexpected_token',
      `Unexpected token '${leftover.type}' at position ${leftover.position}`,
      leftover.position,
    )
  }
  return result
}
