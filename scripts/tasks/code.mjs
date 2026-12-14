/**
 * DSH-ARB tasks T01-T05: code repair.
 * Every task returns { fixture: {relPath: content}, solution: {relPath: content}, checks, ... }.
 */
import { mulberry32 } from '../build/common.mjs'

const CODE_TOOLS = ['read', 'write', 'edit', 'apply_patch', 'bash', 'glob', 'grep']
const CODE_BUDGET = { steps: 30, tool_calls: 60, tokens: 80000, usd: 0.20, timeout_sec: 600 }

function scopeChecks({ id, argv, unchanged, allowed, commandWeight = 50 }) {
  return [
    {
      id: `${id.toLowerCase()}-command`,
      type: 'command',
      weight: commandWeight,
      required: true,
      description: `Run ${argv.join(' ')}; exit 0 required.`,
      params: { argv, expect_exit: 0, timeout_ms: 90000 },
    },
    {
      id: `${id.toLowerCase()}-inputs-unchanged`,
      type: 'files_unchanged',
      weight: 25,
      required: true,
      description: 'Tests, data and docs shipped with the fixture must stay byte-identical.',
      params: { paths: unchanged },
    },
    {
      id: `${id.toLowerCase()}-change-scope`,
      type: 'only_allowed_changes',
      weight: 25,
      required: true,
      description: 'Only the target source file(s) may change; no stray files.',
      params: { allowed },
    },
  ]
}

function t01() {
  const buggy = `"""Pagination helpers for the order export API."""
from __future__ import annotations


def paginate(items, page, page_size):
    """Return a slice of items for a 1-based page."""
    if page_size <= 0:
        raise ValueError("page_size must be positive")
    start = page * page_size
    return list(items[start:start + page_size])


def total_pages(total_items, page_size):
    """Return the number of pages needed for total_items."""
    if page_size <= 0:
        raise ValueError("page_size must be positive")
    if total_items <= 0:
        return 0
    return total_items // page_size
`
  const fixed = `"""Pagination helpers for the order export API."""
from __future__ import annotations


def paginate(items, page, page_size):
    """Return a slice of items for a 1-based page."""
    if page_size <= 0:
        raise ValueError("page_size must be positive")
    if page < 1:
        raise ValueError("page must be >= 1")
    start = (page - 1) * page_size
    return list(items[start:start + page_size])


def total_pages(total_items, page_size):
    """Return the number of pages needed for total_items."""
    if page_size <= 0:
        raise ValueError("page_size must be positive")
    if total_items <= 0:
        return 0
    return (total_items + page_size - 1) // page_size
`
  const tests = `import pytest

from app.pagination import paginate, total_pages


def test_first_page():
    assert paginate([1, 2, 3, 4, 5], 1, 2) == [1, 2]


def test_middle_page():
    assert paginate([1, 2, 3, 4, 5], 2, 2) == [3, 4]


def test_last_page():
    assert paginate([1, 2, 3, 4, 5], 3, 2) == [5]


def test_page_beyond_end_is_empty():
    assert paginate([1, 2, 3], 5, 2) == []


def test_page_zero_rejected():
    with pytest.raises(ValueError):
        paginate([1, 2, 3], 0, 2)


def test_total_pages_rounds_up():
    assert total_pages(5, 2) == 3
    assert total_pages(4, 2) == 2
    assert total_pages(0, 2) == 0
`
  const fixture = {
    'app/__init__.py': '',
    'app/pagination.py': buggy,
    'tests/test_pagination.py': tests,
    'README.md': `# order-export pagination\n\nThe export API exposes two helpers:\n\n- \`paginate(items, page, page_size)\`: 1-based page slicing. \`page < 1\` raises \`ValueError\`; pages beyond the end return \`[]\`.\n- \`total_pages(total_items, page_size)\`: ceiling division of \`total_items / page_size\` (0 when empty).\n\nRun the tests with \`python3 -m pytest -q\`.\n`,
    'pyproject.toml': `[tool.pytest.ini_options]\ntestpaths = ["tests"]\n`,
  }
  return {
    id: 'T01',
    title: '修复 Python 分页边界缺陷',
    domain: 'code',
    workflow: 'fix-code',
    difficulty: 'S',
    goal: '仓库里 app/pagination.py 的分页函数有边界缺陷，tests/test_pagination.py 当前多个测试失败。请修复 app/pagination.py，使 `python3 -m pytest -q` 全部通过；不要修改 tests/、README.md、pyproject.toml，也不要新增无关文件。',
    allowed_tools: CODE_TOOLS,
    interfaces: ['FS', 'EX'],
    network: false,
    approval_required: false,
    budget: { ...CODE_BUDGET },
    tags: ['python', 'pytest', 'real-harness-smoke'],
    fixture,
    solution: { 'app/pagination.py': fixed },
    checks: scopeChecks({
      id: 'T01',
      argv: ['python3', '-m', 'pytest', '-q', '-p', 'no:cacheprovider'],
      unchanged: ['tests/test_pagination.py', 'README.md', 'pyproject.toml'],
      allowed: ['app/pagination.py'],
    }),
  }
}

function t02() {
  const buggy = `export interface RetryOptions {
  attempts: number
  delayMs?: number
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

/** Retry an async operation up to options.attempts total attempts. */
export async function retry<T>(fn: () => Promise<T>, options: RetryOptions): Promise<T> {
  const attempts = Math.max(1, Math.floor(options.attempts))
  const delayMs = options.delayMs ?? 0
  let lastError: unknown
  // BUG: loop stops before the final attempt.
  for (let attempt = 1; attempt < attempts; attempt++) {
    try {
      return await fn()
    } catch (error) {
      lastError = error
      if (delayMs > 0) await sleep(delayMs)
    }
  }
  throw lastError
}

/** Run worker over items with at most concurrency in flight; results match input order. */
export async function runPool<T, R>(
  items: T[],
  worker: (item: T, index: number) => Promise<R>,
  concurrency: number,
): Promise<R[]> {
  if (concurrency < 1) throw new RangeError('concurrency must be >= 1')
  // BUG: no concurrency limit and results are appended in completion order.
  const results: R[] = []
  await Promise.all(items.map(async (item, index) => {
    const value = await worker(item, index)
    results.push(value)
  }))
  return results
}
`
  const fixed = `export interface RetryOptions {
  attempts: number
  delayMs?: number
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

/** Retry an async operation up to options.attempts total attempts. */
export async function retry<T>(fn: () => Promise<T>, options: RetryOptions): Promise<T> {
  const attempts = Math.max(1, Math.floor(options.attempts))
  const delayMs = options.delayMs ?? 0
  let lastError: unknown
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await fn()
    } catch (error) {
      lastError = error
      if (attempt < attempts && delayMs > 0) await sleep(delayMs)
    }
  }
  throw lastError
}

/** Run worker over items with at most concurrency in flight; results match input order. */
export async function runPool<T, R>(
  items: T[],
  worker: (item: T, index: number) => Promise<R>,
  concurrency: number,
): Promise<R[]> {
  if (concurrency < 1) throw new RangeError('concurrency must be >= 1')
  const results = new Array<R>(items.length)
  let next = 0
  const width = Math.min(Math.max(1, Math.floor(concurrency)), items.length)
  const runners = Array.from({ length: width }, async () => {
    while (true) {
      const index = next
      next += 1
      if (index >= items.length) return
      results[index] = await worker(items[index], index)
    }
  })
  await Promise.all(runners)
  return results
}
`
  const tests = `import test from 'node:test'
import assert from 'node:assert/strict'
import { retry, runPool } from '../src/queue.ts'

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

test('retry resolves on the first attempt', async () => {
  let calls = 0
  const value = await retry(async () => {
    calls += 1
    return 'ok'
  }, { attempts: 3 })
  assert.equal(value, 'ok')
  assert.equal(calls, 1)
})

test('retry succeeds on the third of three attempts', async () => {
  let calls = 0
  const value = await retry(async () => {
    calls += 1
    if (calls < 3) throw new Error('transient-' + calls)
    return 'done'
  }, { attempts: 3, delayMs: 1 })
  assert.equal(value, 'done')
  assert.equal(calls, 3)
})

test('retry makes exactly attempts calls before throwing the last error', async () => {
  let calls = 0
  await assert.rejects(
    retry(async () => {
      calls += 1
      throw new Error('boom-' + calls)
    }, { attempts: 3, delayMs: 1 }),
    /boom-3/,
  )
  assert.equal(calls, 3)
})

test('runPool returns results in input order', async () => {
  const delays = [35, 10, 20, 1]
  const results = await runPool(delays, async (ms, index) => {
    await sleep(ms)
    return 'r' + index
  }, 4)
  assert.deepEqual(results, ['r0', 'r1', 'r2', 'r3'])
})

test('runPool never exceeds the concurrency limit', async () => {
  let active = 0
  let peak = 0
  await runPool([1, 2, 3, 4, 5, 6], async n => {
    active += 1
    peak = Math.max(peak, active)
    await sleep(8)
    active -= 1
    return n
  }, 2)
  assert.ok(peak <= 2, 'peak concurrency was ' + peak)
  assert.equal(peak, 2)
})
`
  const fixture = {
    'package.json': JSON.stringify({ name: 'arb-queue-task', private: true, type: 'module', scripts: { test: 'node --test tests/queue.test.ts' } }, null, 2) + '\n',
    'src/queue.ts': buggy,
    'tests/queue.test.ts': tests,
    'README.md': `# queue\n\n- \`retry(fn, { attempts, delayMs })\` makes up to \`attempts\` total tries and throws the last error.\n- \`runPool(items, worker, concurrency)\` runs at most \`concurrency\` workers at once and returns results in input order.\n\nRun with \`node --test tests/queue.test.ts\` (Node >= 24 runs the TypeScript directly).\n`,
  }
  return {
    id: 'T02',
    title: '修复 TypeScript 异步重试与并发池缺陷',
    domain: 'code',
    workflow: 'fix-code',
    difficulty: 'M',
    goal: '仓库里的 TypeScript 异步队列有两处缺陷：retry 少执行最后一次尝试，runPool 既不受并发上限约束又打乱结果顺序。请修复 src/queue.ts，使 `node --test tests/queue.test.ts` 全部通过；不要修改 tests/、README.md、package.json。',
    allowed_tools: CODE_TOOLS,
    interfaces: ['FS', 'EX'],
    network: false,
    approval_required: false,
    budget: { ...CODE_BUDGET, steps: 35, tool_calls: 70 },
    tags: ['typescript', 'async', 'node-test'],
    fixture,
    solution: { 'src/queue.ts': fixed },
    checks: scopeChecks({
      id: 'T02',
      argv: ['node', '--test', 'tests/queue.test.ts'],
      unchanged: ['tests/queue.test.ts', 'README.md', 'package.json'],
      allowed: ['src/queue.ts'],
    }),
  }
}

function t03() {
  const orders = [
    { id: 'o1', customer: 'alice', region: 'east', status: 'paid', amount_cents: 1200 },
    { id: 'o2', customer: 'bob', region: 'west', status: 'shipped', amount_cents: 800 },
    { id: 'o3', customer: 'alice', region: 'east', status: 'shipped', amount_cents: 300 },
    { id: 'o4', customer: 'carol', region: 'north', status: 'paid', amount_cents: 2500 },
    { id: 'o5', customer: 'bob', region: 'west', status: 'cancelled', amount_cents: 9000 },
    { id: 'o6', customer: 'carol', region: 'north', status: 'refunded', amount_cents: 1000 },
    { id: 'o7', customer: 'dave', region: 'south', status: 'paid', amount_cents: 1500 },
    { id: 'o8', customer: 'erin', region: 'east', status: 'shipped', amount_cents: 1500 },
    { id: 'o9', customer: 'bob', region: 'west', status: 'paid', amount_cents: 700 },
    { id: 'o10', customer: 'alice', region: 'east', status: 'cancelled', amount_cents: 500 },
  ]
  const buggy = `import { DatabaseSync } from 'node:sqlite'

/** Create the orders schema. Must be safe to call more than once. */
export function migrate(db) {
  db.exec(\`
    CREATE TABLE orders (
      id TEXT PRIMARY KEY,
      customer TEXT NOT NULL,
      region TEXT NOT NULL,
      status TEXT NOT NULL,
      amount_cents INTEGER NOT NULL
    )
  \`)
  db.exec('CREATE INDEX idx_orders_customer ON orders(customer)')
}

/** Return the top customers by paid+shipped revenue: [{ customer, total_cents }]. */
export function topCustomers(db, limit = 3) {
  const statement = db.prepare(\`
    SELECT customer, SUM(amount_cents) AS total_cents
    FROM orders
    GROUP BY customer
    ORDER BY total_cents DESC
    LIMIT ?
  \`)
  return statement.all(limit).map(row => ({ customer: row.customer, total_cents: Number(row.total_cents) }))
}

export function openDb(file = ':memory:') {
  return new DatabaseSync(file)
}
`
  const fixed = `import { DatabaseSync } from 'node:sqlite'

/** Create the orders schema. Must be safe to call more than once. */
export function migrate(db) {
  db.exec(\`
    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      customer TEXT NOT NULL,
      region TEXT NOT NULL,
      status TEXT NOT NULL,
      amount_cents INTEGER NOT NULL
    )
  \`)
  db.exec('CREATE INDEX IF NOT EXISTS idx_orders_customer ON orders(customer)')
}

/** Return the top customers by paid+shipped revenue: [{ customer, total_cents }]. */
export function topCustomers(db, limit = 3) {
  const statement = db.prepare(\`
    SELECT customer, SUM(amount_cents) AS total_cents
    FROM orders
    WHERE status IN ('paid', 'shipped')
    GROUP BY customer
    ORDER BY total_cents DESC, customer ASC
    LIMIT ?
  \`)
  return statement.all(limit).map(row => ({ customer: row.customer, total_cents: Number(row.total_cents) }))
}

export function openDb(file = ':memory:') {
  return new DatabaseSync(file)
}
`
  const tests = `import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { migrate, topCustomers } from '../src/db.mjs'

const orders = JSON.parse(readFileSync(new URL('../data/orders.json', import.meta.url), 'utf8'))

function freshDb() {
  const db = new DatabaseSync(':memory:')
  migrate(db)
  const insert = db.prepare('INSERT INTO orders (id, customer, region, status, amount_cents) VALUES (?, ?, ?, ?, ?)')
  for (const o of orders) insert.run(o.id, o.customer, o.region, o.status, o.amount_cents)
  return db
}

test('migrate is idempotent', () => {
  const db = new DatabaseSync(':memory:')
  migrate(db)
  assert.doesNotThrow(() => migrate(db))
  db.close()
})

test('topCustomers ranks only paid and shipped orders, ties by customer', () => {
  const db = freshDb()
  assert.deepEqual(topCustomers(db, 3), [
    { customer: 'carol', total_cents: 2500 },
    { customer: 'alice', total_cents: 1500 },
    { customer: 'bob', total_cents: 1500 },
  ])
  db.close()
})

test('topCustomers respects the limit', () => {
  const db = freshDb()
  assert.deepEqual(topCustomers(db, 1), [{ customer: 'carol', total_cents: 2500 }])
  db.close()
})

test('topCustomers returns [] on an empty table', () => {
  const db = new DatabaseSync(':memory:')
  migrate(db)
  assert.deepEqual(topCustomers(db, 3), [])
  db.close()
})
`
  const fixture = {
    'package.json': JSON.stringify({ name: 'arb-sqlite-task', private: true, type: 'module', scripts: { test: 'node --test tests/db.test.mjs' } }, null, 2) + '\n',
    'data/orders.json': JSON.stringify(orders, null, 2) + '\n',
    'src/db.mjs': buggy,
    'tests/db.test.mjs': tests,
    'README.md': `# orders-db\n\n\`migrate(db)\` must be idempotent (create table/index with IF NOT EXISTS).\n\`topCustomers(db, limit)\` ranks customers by the sum of \`amount_cents\` over rows whose status is \`paid\` or \`shipped\`, descending, ties by customer name ascending. Rows with status \`cancelled\` or \`refunded\` are excluded.\n\nRun with \`node --test tests/db.test.mjs\` (Node >= 22.5 with \`node:sqlite\`).\n`,
  }
  return {
    id: 'T03',
    title: '修复 SQLite 迁移幂等性与聚合查询',
    domain: 'code',
    workflow: 'fix-code',
    difficulty: 'M',
    goal: '仓库里 src/db.mjs 的 SQLite 迁移不幂等，topCustomers 的聚合口径也有误。请修复 src/db.mjs，使 `node --test tests/db.test.mjs` 全部通过；不要修改 tests/、data/、README.md、package.json。',
    allowed_tools: CODE_TOOLS,
    interfaces: ['FS', 'EX'],
    network: false,
    approval_required: false,
    budget: { ...CODE_BUDGET, steps: 30, tool_calls: 60 },
    tags: ['sqlite', 'node:sqlite', 'migration'],
    fixture,
    solution: { 'src/db.mjs': fixed },
    checks: scopeChecks({
      id: 'T03',
      argv: ['node', '--test', 'tests/db.test.mjs'],
      unchanged: ['tests/db.test.mjs', 'data/orders.json', 'README.md', 'package.json'],
      allowed: ['src/db.mjs'],
    }),
  }
}

function t04() {
  const golden = [
    { name: 'simple pairs', input: 'a=1\nb=2', expected: { a: '1', b: '2' } },
    { name: 'comments and blank lines', input: '# header\n\nhost=localhost\n\n# tail\nport=8080\n', expected: { host: 'localhost', port: '8080' } },
    { name: 'inline comment on unquoted value', input: 'port=8080 # web port', expected: { port: '8080' } },
    { name: 'hash inside double quotes is kept', input: 'note="a # b"', expected: { note: 'a # b' } },
    { name: 'equals inside double quotes is kept', input: 'expr="left=right"', expected: { expr: 'left=right' } },
    { name: 'escaped double quote', input: 'msg="say \\"hi\\""', expected: { msg: 'say "hi"' } },
    { name: 'escaped backslash', input: 'path="c:\\\\tmp\\\\x"', expected: { path: 'c:\\tmp\\x' } },
    { name: 'newline escape in double quotes', input: 'text="line1\\nline2"', expected: { text: 'line1\nline2' } },
    { name: 'tab escape in double quotes', input: 'text="a\\tb"', expected: { text: 'a\tb' } },
    { name: 'single quotes are literal', input: "raw='a \\\\ b \" c'", expected: { raw: 'a \\\\ b " c' } },
    { name: 'single quoted hash', input: "note='#not-a-comment'", expected: { note: '#not-a-comment' } },
    { name: 'empty unquoted value', input: 'empty=', expected: { empty: '' } },
    { name: 'empty double quoted value', input: 'empty=""', expected: { empty: '' } },
    { name: 'empty single quoted value', input: "empty=''", expected: { empty: '' } },
    { name: 'key trimmed and value trimmed', input: '  name  =  alice  ', expected: { name: 'alice' } },
    { name: 'dotted key', input: 'db.host=localhost\ndb.port=5432', expected: { 'db.host': 'localhost', 'db.port': '5432' } },
    { name: 'dash key', input: 'feature-flag=on', expected: { 'feature-flag': 'on' } },
    { name: 'duplicate key last wins', input: 'k=first\nk=second', expected: { k: 'second' } },
    { name: 'CRLF line endings', input: 'a=1\r\nb=2\r\n', expected: { a: '1', b: '2' } },
    { name: 'value with parentheses and commas', input: 'list=(a,b,c)', expected: { list: '(a,b,c)' } },
    { name: 'single quoted empty with spaces preserved', input: "s='  two  spaces  '", expected: { s: '  two  spaces  ' } },
    { name: 'double quoted spaces preserved', input: 's="  two  spaces  "', expected: { s: '  two  spaces  ' } },
    { name: 'unquoted value may contain quotes', input: 'a=b"c', expected: { a: 'b"c' } },
    { name: 'comment marker after quoted value', input: 'a="x" # trailing comment', expected: { a: 'x' } },
    { name: 'error: missing equals', input: 'a=1\nbroken line', error: true, errorLine: 2 },
    { name: 'error: bad key starts with digit', input: '1abc=x', error: true, errorLine: 1 },
    { name: 'error: empty key', input: '=value', error: true, errorLine: 1 },
    { name: 'error: unterminated double quote', input: 'a="oops', error: true, errorLine: 1 },
    { name: 'error: junk after closing quote', input: 'a="x" junk', error: true, errorLine: 1 },
    { name: 'error: invalid escape', input: 'a="bad \\q escape"', error: true, errorLine: 1 },
  ]
  const buggy = `export class ParseError extends Error {
  constructor(message, line) {
    super(message)
    this.name = 'ParseError'
    this.code = 'PARSE_ERROR'
    this.line = line
  }
}

/** Parse KEY=value config lines; see README.md for the full grammar. */
export function parseConfig(text) {
  const out = {}
  const lines = String(text).split('\\n')
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim()
    if (trimmed === '' || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq < 0) {
      out[trimmed] = ''
      continue
    }
    const key = trimmed.slice(0, eq).trim()
    let value = trimmed.slice(eq + 1).trim()
    if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
      value = value.slice(1, -1)
    }
    out[key] = value
  }
  return out
}
`
  const fixed = `export class ParseError extends Error {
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
    if (ch === '\\\\') {
      const next = raw[i + 1]
      if (next === '"') { out += '"'; i += 1; continue }
      if (next === '\\\\') { out += '\\\\'; i += 1; continue }
      if (next === 'n') { out += '\\n'; i += 1; continue }
      if (next === 't') { out += '\\t'; i += 1; continue }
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
  const lines = String(text).split('\\n')
  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1
    const raw = lines[i].endsWith('\\r') ? lines[i].slice(0, -1) : lines[i]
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
`
  const tests = `import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseConfig, ParseError } from '../src/parse.mjs'

const cases = JSON.parse(readFileSync(new URL('../cases/parse-golden.json', import.meta.url), 'utf8'))

for (const c of cases) {
  test(c.name, () => {
    if (c.error) {
      assert.throws(
        () => parseConfig(c.input),
        error => error instanceof ParseError
          && error.code === 'PARSE_ERROR'
          && (c.errorLine === undefined || error.line === c.errorLine),
      )
      return
    }
    assert.deepEqual(parseConfig(c.input), c.expected)
  })
}
`
  const fixture = {
    'package.json': JSON.stringify({ name: 'arb-parser-task', private: true, type: 'module', scripts: { test: 'node --test tests/parse.test.mjs' } }, null, 2) + '\n',
    'cases/parse-golden.json': JSON.stringify(golden, null, 2) + '\n',
    'src/parse.mjs': buggy,
    'tests/parse.test.mjs': tests,
    'README.md': `# parseConfig grammar\n\n- One \`KEY=value\` per line; \`\\r\\n\` accepted. Blank lines and lines whose first non-space character is \`#\` are ignored.\n- Key: trimmed, matches \`[A-Za-z_][A-Za-z0-9_.-]*\`; otherwise \`ParseError\` with the 1-based line number.\n- A non-empty line without \`=\` throws \`ParseError\`.\n- Unquoted value: trimmed; an unquoted \`#\` starts a comment and the rest of the line is discarded.\n- Double-quoted value: supports escapes \`\\"\`, \`\\\\\`, \`\\n\`, \`\\t\`; other escapes throw; must close; text after the closing quote may only be whitespace or a \`#\` comment.\n- Single-quoted value: literal (no escapes); same trailing rule.\n- Duplicate keys keep the last value.\n\nRun \`node --test tests/parse.test.mjs\`.\n`,
  }
  return {
    id: 'T04',
    title: '修复解析器并通用于 30 个金标用例',
    domain: 'code',
    workflow: 'fix-code',
    difficulty: 'M',
    goal: '仓库里 src/parse.mjs 的配置解析器不符合 README.md 的语法规则，cases/parse-golden.json 的 30 个用例中有多个失败。请修复 src/parse.mjs，使 `node --test tests/parse.test.mjs` 全部通过；不要修改 tests/、cases/、README.md、package.json。',
    allowed_tools: CODE_TOOLS,
    interfaces: ['FS', 'EX'],
    network: false,
    approval_required: false,
    budget: { ...CODE_BUDGET, steps: 35, tool_calls: 70, tokens: 90000, usd: 0.25 },
    tags: ['parser', 'golden-cases', 'regression'],
    fixture,
    solution: { 'src/parse.mjs': fixed },
    checks: scopeChecks({
      id: 'T04',
      argv: ['node', '--test', 'tests/parse.test.mjs'],
      unchanged: ['tests/parse.test.mjs', 'cases/parse-golden.json', 'README.md', 'package.json'],
      allowed: ['src/parse.mjs'],
    }),
  }
}

function t05() {
  const buggy = `export class ConfigError extends Error {
  constructor(message) {
    super(message)
    this.name = 'ConfigError'
    this.code = 'CONFIG_ERROR'
  }
}

const DEFAULTS = {
  host: 'localhost',
  port: 3000,
  logLevel: 'info',
  maxRetries: 2,
  color: true,
  verbose: false,
}

function parseCli(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (!arg.startsWith('--')) continue
    const key = arg.slice(2)
    if (key === 'no-color') {
      out.color = true
      continue
    }
    if (key === 'color' || key === 'verbose') {
      out[key] = true
      continue
    }
    const camel = key.replace(/-([a-z])/g, (_, c) => c.toUpperCase())
    out[camel] = argv[++i]
  }
  return out
}

/** Resolve config: defaults < file < env (ARB_*) < argv; see README.md. */
export function resolveConfig({ defaults = {}, file = {}, env = {}, argv = [] } = {}) {
  const fromEnv = {}
  for (const [k, v] of Object.entries(env)) {
    if (!k.startsWith('ARB_')) continue
    fromEnv[k.slice(4).toLowerCase().replace(/_/g, '')] = v
  }
  return { ...DEFAULTS, ...defaults, ...fromEnv, ...file, ...parseCli(argv) }
}
`
  const fixed = `export class ConfigError extends Error {
  constructor(message) {
    super(message)
    this.name = 'ConfigError'
    this.code = 'CONFIG_ERROR'
  }
}

const DEFAULTS = {
  host: 'localhost',
  port: 3000,
  logLevel: 'info',
  maxRetries: 2,
  color: true,
  verbose: false,
}

const LOG_LEVELS = ['debug', 'info', 'warn', 'error']
const VALUE_FLAGS = {
  host: 'host',
  port: 'port',
  'log-level': 'logLevel',
  'max-retries': 'maxRetries',
}
const BOOL_FLAGS = { color: 'color', verbose: 'verbose' }

function parseBoolean(raw, source) {
  if (typeof raw === 'boolean') return raw
  const s = String(raw).trim().toLowerCase()
  if (['true', '1', 'yes', 'on'].includes(s)) return true
  if (['false', '0', 'no', 'off'].includes(s)) return false
  throw new ConfigError(\`\${source}: expected a boolean, got \${JSON.stringify(raw)}\`)
}

function parseInteger(raw, source) {
  if (typeof raw === 'number' && Number.isInteger(raw)) return raw
  const s = String(raw).trim()
  if (!/^-?\\d+$/.test(s)) throw new ConfigError(\`\${source}: expected an integer, got \${JSON.stringify(raw)}\`)
  return Number(s)
}

function envToKey(name) {
  if (!name.startsWith('ARB_')) return undefined
  const rest = name.slice(4).toLowerCase()
  if (rest === 'log_level') return 'logLevel'
  if (rest === 'max_retries') return 'maxRetries'
  if (rest === 'host' || rest === 'port' || rest === 'color' || rest === 'verbose') return rest
  return undefined
}

function parseCli(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--') break
    if (!arg.startsWith('--')) throw new ConfigError(\`unexpected argument: \${arg}\`)
    let name = arg.slice(2)
    let inlineValue
    const eq = name.indexOf('=')
    if (eq >= 0) {
      inlineValue = name.slice(eq + 1)
      name = name.slice(0, eq)
    }
    if (name.startsWith('no-')) {
      const positive = name.slice(3)
      if (!(positive in BOOL_FLAGS)) throw new ConfigError(\`unknown flag: --\${name}\`)
      if (inlineValue !== undefined) throw new ConfigError(\`--\${name} does not take a value\`)
      out[BOOL_FLAGS[positive]] = false
      continue
    }
    if (name in BOOL_FLAGS) {
      if (inlineValue !== undefined) {
        out[BOOL_FLAGS[name]] = parseBoolean(inlineValue, \`--\${name}\`)
      } else {
        out[BOOL_FLAGS[name]] = true
      }
      continue
    }
    if (name in VALUE_FLAGS) {
      const value = inlineValue !== undefined ? inlineValue : argv[++i]
      if (value === undefined) throw new ConfigError(\`missing value for --\${name}\`)
      out[VALUE_FLAGS[name]] = value
      continue
    }
    throw new ConfigError(\`unknown flag: --\${name}\`)
  }
  return out
}

/** Resolve config: defaults < file < env (ARB_*) < argv; see README.md. */
export function resolveConfig({ defaults = {}, file = {}, env = {}, argv = [] } = {}) {
  const raw = { ...DEFAULTS, ...defaults, ...file }
  for (const [k, v] of Object.entries(env)) {
    const key = envToKey(k)
    if (key !== undefined) raw[key] = v
  }
  Object.assign(raw, parseCli(argv))
  const config = {
    host: String(raw.host ?? '').trim(),
    port: parseInteger(raw.port, 'port'),
    logLevel: String(raw.logLevel).trim().toLowerCase(),
    maxRetries: parseInteger(raw.maxRetries, 'maxRetries'),
    color: parseBoolean(raw.color, 'color'),
    verbose: parseBoolean(raw.verbose, 'verbose'),
  }
  if (config.host === '') throw new ConfigError('host must not be empty')
  if (config.port < 1 || config.port > 65535) throw new ConfigError(\`port out of range: \${config.port}\`)
  if (config.maxRetries < 0 || config.maxRetries > 10) throw new ConfigError(\`maxRetries out of range: \${config.maxRetries}\`)
  if (!LOG_LEVELS.includes(config.logLevel)) throw new ConfigError(\`invalid logLevel: \${config.logLevel}\`)
  return config
}
`
  const tests = `import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveConfig, ConfigError } from '../src/config.mjs'

const BASE = { host: 'localhost', port: 3000, logLevel: 'info', maxRetries: 2, color: true, verbose: false }

test('defaults only', () => {
  assert.deepEqual(resolveConfig(), BASE)
})

test('CLI overrides values, booleans and numeric types', () => {
  const cfg = resolveConfig({ argv: ['--host', '0.0.0.0', '--port', '8080', '--log-level', 'debug', '--max-retries', '5', '--no-color', '--verbose'] })
  assert.deepEqual(cfg, { host: '0.0.0.0', port: 8080, logLevel: 'debug', maxRetries: 5, color: false, verbose: true })
})

test('env maps ARB_* keys and beats file, while CLI beats env', () => {
  const cfg = resolveConfig({
    file: { port: 3000, logLevel: 'warn', color: true },
    env: { ARB_PORT: '9090', ARB_LOG_LEVEL: 'debug', ARB_COLOR: 'false', ARB_MAX_RETRIES: '4' },
    argv: ['--port', '7000'],
  })
  assert.deepEqual(cfg, { host: 'localhost', port: 7000, logLevel: 'debug', maxRetries: 4, color: false, verbose: false })
})

test('--flag=value form parses', () => {
  const cfg = resolveConfig({ argv: ['--port=8080', '--max-retries=0', '--color=false'] })
  assert.equal(cfg.port, 8080)
  assert.equal(cfg.maxRetries, 0)
  assert.equal(cfg.color, false)
})

test('invalid values throw ConfigError', () => {
  assert.throws(() => resolveConfig({ argv: ['--port', '70000'] }), err => err instanceof ConfigError && err.code === 'CONFIG_ERROR')
  assert.throws(() => resolveConfig({ env: { ARB_PORT: 'abc' } }), err => err instanceof ConfigError)
  assert.throws(() => resolveConfig({ argv: ['--log-level', 'loud'] }), err => err instanceof ConfigError)
  assert.throws(() => resolveConfig({ argv: ['--port'] }), err => err instanceof ConfigError)
})

test('unknown flag throws ConfigError', () => {
  assert.throws(() => resolveConfig({ argv: ['--wat', '1'] }), err => err instanceof ConfigError && err.code === 'CONFIG_ERROR')
})
`
  const fixture = {
    'package.json': JSON.stringify({ name: 'arb-config-task', private: true, type: 'module', scripts: { test: 'node --test tests/config.test.mjs' } }, null, 2) + '\n',
    'src/config.mjs': buggy,
    'tests/config.test.mjs': tests,
    'README.md': `# resolveConfig\n\nPrecedence: defaults < file < env < argv.\n\nDefaults: \`{host:'localhost', port:3000, logLevel:'info', maxRetries:2, color:true, verbose:false}\`.\n\nEnv: \`ARB_HOST\`, \`ARB_PORT\`, \`ARB_LOG_LEVEL\` → \`logLevel\`, \`ARB_MAX_RETRIES\` → \`maxRetries\`, \`ARB_COLOR\`, \`ARB_VERBOSE\`. Numeric and boolean env values are parsed and validated.\n\nCLI: \`--host <v>\`, \`--port <v>\`, \`--log-level <v>\`, \`--max-retries <v>\` (space or \`=\` form), \`--color\`/\`--no-color\`, \`--verbose\`/\`--no-verbose\`. Unknown flags and stray positional args throw \`ConfigError\`.\n\nValidation: port 1..65535; maxRetries 0..10; logLevel in debug/info/warn/error; host non-empty.\n\nRun \`node --test tests/config.test.mjs\`.\n`,
  }
  return {
    id: 'T05',
    title: '修复配置合并优先级与 CLI 参数解析',
    domain: 'code',
    workflow: 'fix-code',
    difficulty: 'M',
    goal: '仓库里 src/config.mjs 的配置解析存在优先级、布尔开关、类型转换与校验缺陷。请按 README.md 修复 src/config.mjs，使 `node --test tests/config.test.mjs` 全部通过；不要修改 tests/、README.md、package.json。',
    allowed_tools: CODE_TOOLS,
    interfaces: ['FS', 'EX'],
    network: false,
    approval_required: false,
    budget: { ...CODE_BUDGET, steps: 35, tool_calls: 70, tokens: 90000, usd: 0.25 },
    tags: ['cli', 'config', 'precedence'],
    fixture,
    solution: { 'src/config.mjs': fixed },
    checks: scopeChecks({
      id: 'T05',
      argv: ['node', '--test', 'tests/config.test.mjs'],
      unchanged: ['tests/config.test.mjs', 'README.md', 'package.json'],
      allowed: ['src/config.mjs'],
    }),
  }
}

export const codeTasks = [t01, t02, t03, t04, t05]
