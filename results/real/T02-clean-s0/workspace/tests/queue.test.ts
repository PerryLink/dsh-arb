import test from 'node:test'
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
