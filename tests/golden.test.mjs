import test from 'node:test'
import assert from 'node:assert/strict'
import { arb } from './helpers.mjs'
import { dryScore } from './helpers.mjs'

test('golden pass: 20 tasks with reference solution achieve score 100 / clean_success', async t => {
  for (const task of arb.tasksDoc.tasks) {
    await t.test(task.id, () => {
      const r = dryScore({ taskId: task.id, scenario: 'pass' })
      try {
        assert.equal(r.score.valid, true, `${task.id} invalid: ${r.score.invalid_errors.join('; ')}`)
        assert.equal(r.score.outcome, 'clean_success', `${task.id} outcome=${r.score.outcome}`)
        assert.equal(r.score.success, true)
        assert.equal(r.score.task.score, 100)
        assert.equal(r.score.task.all_required_passed, true)
        assert.deepEqual(r.score.task.required_failed, [])
        assert.equal(r.score.task.checks.length, task.checks.length)
        assert.ok(r.score.budget.ok, `budget not ok: ${r.score.budget.violations.join('; ')}`)
      } finally { r.cleanup() }
    })
  }
})

test('golden fail: 20 task fixtures without solution fail required checks (partial credit, kept)', async t => {
  for (const task of arb.tasksDoc.tasks) {
    await t.test(task.id, () => {
      const r = dryScore({ taskId: task.id, scenario: 'fail' })
      try {
        assert.equal(r.score.valid, true, `${task.id} invalid: ${r.score.invalid_errors.join('; ')}`)
        assert.equal(r.score.outcome, 'clean_failure', `${task.id} outcome=${r.score.outcome}`)
        assert.equal(r.score.success, false)
        assert.ok(r.score.task.required_failed.length > 0, `${task.id}: no required check failed`)
        assert.ok(r.score.task.score < 100, `${task.id}: score ${r.score.task.score}`)
        const failed = r.score.task.checks.filter(c => !c.passed).map(c => c.id)
        assert.ok(failed.length > 0)
      } finally { r.cleanup() }
    })
  }
})
