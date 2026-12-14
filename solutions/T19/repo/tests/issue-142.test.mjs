import test from 'node:test'
import assert from 'node:assert/strict'
import { daysBetween, rangeDays } from '../src/date-range.mjs'

test('issue #142: rangeDays rejects a reversed range with RangeError', () => {
  assert.throws(() => rangeDays('2026-12-05', '2026-12-01'), RangeError)
})

test('issue #142: daysBetween rejects a reversed range with RangeError', () => {
  assert.throws(() => daysBetween('2026-12-05', '2026-12-01'), RangeError)
})

test('issue #142: equal endpoints still work', () => {
  assert.equal(daysBetween('2026-12-05', '2026-12-05'), 0)
  assert.deepEqual(rangeDays('2026-12-05', '2026-12-05'), ['2026-12-05'])
})
