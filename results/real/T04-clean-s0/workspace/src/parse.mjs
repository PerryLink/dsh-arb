export class ParseError extends Error {
  constructor(message, line) {
    super(message)
    this.name = 'ParseError'
    this.code = 'PARSE_ERROR'
    this.line = line
  }
}

const KEY_RE = /^[A-Za-z_][A-Za-z0-9_.-]*$/

function parseDoubleQuoted(raw, line) {
  let out = ''
  for (let i = 1; i < raw.length; i++) {
    const ch = raw[i]
    if (ch === '"') {
      const rest = raw.slice(i + 1).trim()
      if (rest !== '' && !rest.startsWith('#')) throw new ParseError('unexpected characters after closing quote', line)
      return out
    }
    if (ch === '\\') {
      const next = raw[i + 1]
      if (next === '"') { out += '"'; i += 1; continue }
      if (next === '\\') { out += '\\'; i += 1; continue }
      if (next === 'n') { out += '\n'; i += 1; continue }
      if (next === 't') { out += '\t'; i += 1; continue }
      throw new ParseError('invalid escape sequence', line)
    }
    out += ch
  }
  throw new ParseError('unterminated double-quoted value', line)
}

function parseSingleQuoted(raw, line) {
  const end = raw.indexOf("'", 1)
  if (end < 0) throw new ParseError('unterminated single-quoted value', line)
  const rest = raw.slice(end + 1).trim()
  if (rest !== '' && !rest.startsWith('#')) throw new ParseError('unexpected characters after closing quote', line)
  return raw.slice(1, end)
}

function parseValue(raw, line) {
  const value = raw.trim()
  if (value.startsWith('"')) return parseDoubleQuoted(value, line)
  if (value.startsWith("'")) return parseSingleQuoted(value, line)
  const hash = value.indexOf('#')
  const unquoted = (hash >= 0 ? value.slice(0, hash) : value).trim()
  return unquoted
}

/** Parse KEY=value config lines; see README.md for the full grammar. */
export function parseConfig(text) {
  const out = {}
  const lines = String(text).split('\n')
  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1
    const raw = lines[i].endsWith('\r') ? lines[i].slice(0, -1) : lines[i]
    const trimmed = raw.trim()
    if (trimmed === '' || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq < 0) throw new ParseError('missing "="', lineNo)
    const key = trimmed.slice(0, eq).trim()
    if (!KEY_RE.test(key)) throw new ParseError('invalid key', lineNo)
    out[key] = parseValue(trimmed.slice(eq + 1), lineNo)
  }
  return out
}
