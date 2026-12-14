import test from 'node:test'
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
