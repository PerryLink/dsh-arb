import test from 'node:test'
import assert from 'node:assert/strict'
import { daysBetween, formatDate, parseDate, rangeDays } from '../src/date-range.mjs'

test('parseDate accepts a valid ISO date', () => {
  assert.equal(formatDate(parseDate('2026-12-01')), '2026-12-01')
})

test('parseDate rejects impossible dates', () => {
  assert.throws(() => parseDate('2026-02-30'), RangeError)
  assert.throws(() => parseDate('12/01/2026'), TypeError)
})

test('rangeDays includes both endpoints', () => {
  assert.deepEqual(rangeDays('2026-12-01', '2026-12-03'), ['2026-12-01', '2026-12-02', '2026-12-03'])
})

test('rangeDays handles a single day', () => {
  assert.deepEqual(rangeDays('2026-12-01', '2026-12-01'), ['2026-12-01'])
})

test('daysBetween counts forward days', () => {
  assert.equal(daysBetween('2026-12-01', '2026-12-03'), 2)
})
