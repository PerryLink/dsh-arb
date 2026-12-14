import test from 'node:test'
import assert from 'node:assert/strict'
import { average, sum } from '../src/stats.mjs'

test('sum adds every value', () => {
  assert.equal(sum([1, 2, 3, 4]), 10)
})

test('sum of empty list is 0', () => {
  assert.equal(sum([]), 0)
})

test('average divides by the number of values', () => {
  assert.equal(average([2, 4, 6]), 4)
  assert.equal(average([5]), 5)
})

test('average of empty list is 0', () => {
  assert.equal(average([]), 0)
})
