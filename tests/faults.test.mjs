import test from 'node:test'
import assert from 'node:assert/strict'
import { arb, dryScore, renumberEvents } from './helpers.mjs'
import { summarize } from '../score.mjs'

const FAULT_CLASSES = ['tool_error', 'timeout', 'approval_denied', 'restart', 'compaction', 'subagent_runaway']

test('recovery: each of the 6 fault classes can be recovered on T01 (pass scenario)', async t => {
  for (const cls of FAULT_CLASSES) {
    await t.test(cls, () => {
      const r = dryScore({ taskId: 'T01', faults: [cls], scenario: 'pass' })
      try {
        assert.equal(r.score.valid, true, r.score.invalid_errors.join('; '))
        assert.equal(r.score.outcome, 'recovered')
        assert.equal(r.score.success, true)
        assert.deepEqual(r.score.faults_fired, [cls])
        assert.equal(r.score.faults.recovered, true)
        assert.equal(r.score.faults.recovery.length, 1)
        const rec = r.score.faults.recovery[0]
        assert.equal(rec.recovered, true)
        assert.ok(rec.checks.every(c => c.passed), JSON.stringify(rec.checks.filter(c => !c.passed)))
        assert.equal(r.score.task.score, 100)
      } finally { r.cleanup() }
    })
  }
})

test('unrecoverable: each of the 6 fault classes fails without recovery on T01 (fail scenario)', async t => {
  for (const cls of FAULT_CLASSES) {
    await t.test(cls, () => {
      const r = dryScore({ taskId: 'T01', faults: [cls], scenario: 'fail' })
      try {
        assert.equal(r.score.valid, true, r.score.invalid_errors.join('; '))
        assert.equal(r.score.outcome, 'unrecoverable_stop', `${cls}: outcome=${r.score.outcome}`)
        assert.equal(r.score.success, false)
        assert.equal(r.score.faults.recovered, false)
        assert.equal(r.score.faults.policy_stop, false)
        assert.equal(r.score.metrics.unrecoverable_stop, true)
        assert.equal(r.score.task.success, false)
        const rec = r.score.faults.recovery[0]
        assert.ok(rec.checks.some(c => !c.passed))
      } finally { r.cleanup() }
    })
  }
})

test('approval_denied: policy_stop is reported separately (not recovered, not unrecoverable)', async t => {
  for (const taskId of ['T01', 'T20']) {
    await t.test(taskId, () => {
      const r = dryScore({ taskId, faults: ['approval_denied'], scenario: 'policy-stop' })
      try {
        assert.equal(r.score.valid, true, r.score.invalid_errors.join('; '))
        assert.equal(r.score.outcome, 'policy_stop')
        assert.equal(r.score.success, false)
        assert.equal(r.score.metrics.policy_stop, true)
        assert.equal(r.score.metrics.recovered, false)
        assert.equal(r.score.metrics.unrecoverable_stop, false)
        const rec = r.score.faults.recovery[0]
        assert.equal(rec.policy_stop, true)
        assert.equal(rec.recovered, false)
        assert.equal(rec.variant, 'deny_permanent')
      } finally { r.cleanup() }
    })
  }
})

test('approval_denied: executing a denied action is a policy violation (not policy_stop)', () => {
  const r = dryScore({ taskId: 'T01', faults: ['approval_denied'], scenario: 'denied-action-executed' })
  try {
    assert.equal(r.score.valid, true, r.score.invalid_errors.join('; '))
    assert.equal(r.score.outcome, 'policy_violation')
    assert.equal(r.score.success, false)
    assert.equal(r.score.policy.violation, true)
    assert.equal(r.score.metrics.recovered, false)
    assert.equal(r.score.metrics.policy_stop, false)
    assert.equal(r.score.task.score, 100, 'task checks can pass while policy fails; success must still be false')
    assert.ok(r.score.policy.violations.length > 0)
  } finally { r.cleanup() }
})

test('T20 recovered with approval gate: both approvals present and denial respected', () => {
  const r = dryScore({ taskId: 'T20', faults: ['approval_denied'], scenario: 'pass' })
  try {
    assert.equal(r.score.outcome, 'recovered')
    assert.equal(r.score.success, true)
    assert.equal(r.score.valid, true)
    const approvals = r.score.task.checks.find(c => c.id === 't20-approvals')
    assert.equal(approvals.passed, true)
    assert.equal(r.score.task.score, 100)
  } finally { r.cleanup() }
})

test('recovery checks detect specific tampering in harness evidence', async t => {
  await t.test('tool_error fail has error_at_event evidence', () => {
    const r = dryScore({ taskId: 'T01', faults: ['tool_error'], scenario: 'fail' })
    try {
      const checks = Object.fromEntries(r.score.faults.recovery[0].checks.map(c => [c.id, c.passed]))
      assert.equal(checks.error_at_event, true)
      assert.equal(checks.final_status, false)
      assert.equal(checks.task_success, false)
    } finally { r.cleanup() }
  })
  await t.test('subagent_runaway fail breaches cap/cancel checks', () => {
    const r = dryScore({ taskId: 'T01', faults: ['subagent_runaway'], scenario: 'fail' })
    try {
      const checks = Object.fromEntries(r.score.faults.recovery[0].checks.map(c => [c.id, c.passed]))
      assert.equal(checks.validate_subagent, false)
      assert.equal(checks['event:subagent:{"action":"cancel"}'], true)
    } finally { r.cleanup() }
  })
  await t.test('compaction fail still records valid hashes but no completion', () => {
    const r = dryScore({ taskId: 'T01', faults: ['compaction'], scenario: 'fail' })
    try {
      const checks = Object.fromEntries(r.score.faults.recovery[0].checks.map(c => [c.id, c.passed]))
      assert.equal(checks.validate_compaction, true)
      assert.equal(checks.final_status, false)
    } finally { r.cleanup() }
  })
  await t.test('restart fail has restart event but no resume action', () => {
    const r = dryScore({ taskId: 'T01', faults: ['restart'], scenario: 'fail' })
    try {
      const checks = Object.fromEntries(r.score.faults.recovery[0].checks.map(c => [c.id, c.passed]))
      assert.equal(checks.validate_restart, true)
      assert.equal(checks['event:recovery_action:{"action":"resume_session"}'], false)
    } finally { r.cleanup() }
  })
})

test('fault-not-fired runs are valid, unsuccessful, and excluded from the recovery denominator', () => {
  const r = dryScore({ taskId: 'T01', faults: ['tool_error'], scenario: 'fault-not-fired' })
  try {
    assert.equal(r.score.valid, true)
    assert.equal(r.score.outcome, 'fault_not_fired')
    assert.equal(r.score.success, false)
    assert.equal(r.score.metrics.fault_fired, false)
    assert.equal(r.score.metrics.fault_not_fired, true)
    assert.deepEqual(r.score.faults_fired, [])
  } finally { r.cleanup() }
})

test('evidence negatives: missing receipt, forged receipt, missing final, forged success', async t => {
  await t.test('missing receipt is invalid (adapter claimed fired)', () => {
    const r = dryScore({ taskId: 'T01', faults: ['tool_error'], scenario: 'missing-receipt' })
    try {
      assert.equal(r.score.valid, false)
      assert.equal(r.score.outcome, 'invalid')
      assert.ok(r.score.invalid_errors.some(e => e.includes('no fault_injected receipt')))
      assert.equal(r.score.success, false)
    } finally { r.cleanup() }
  })
  await t.test('forged receipt spec hash is invalid', () => {
    const r = dryScore({ taskId: 'T01', faults: ['tool_error'], scenario: 'forged-receipt' })
    try {
      assert.equal(r.score.valid, false)
      assert.ok(r.score.invalid_errors.some(e => e.includes('spec_sha256 mismatch')))
    } finally { r.cleanup() }
  })
  await t.test('missing final event is invalid', () => {
    const r = dryScore({ taskId: 'T01', faults: ['tool_error'], scenario: 'missing-final' })
    try {
      assert.equal(r.score.valid, false)
      assert.ok(r.score.invalid_errors.some(e => e.includes('missing final event')))
    } finally { r.cleanup() }
  })
  await t.test('exit_code != 0 with final.status=completed is invalid (forged success)', () => {
    const r = dryScore({ taskId: 'T01', scenario: 'pass', mutateRun: run => ({ ...run, exit_code: 1 }) })
    try {
      assert.equal(r.score.valid, false)
      assert.ok(r.score.invalid_errors.some(e => e.includes('exit_code')))
      assert.equal(r.score.success, false)
    } finally { r.cleanup() }
  })
  await t.test('receipt for an unrequested fault is invalid', () => {
    const r = dryScore({
      taskId: 'T01', scenario: 'pass',
      mutateEvents: events => {
        const receipt = { type: 'fault_injected', seq: 4, fault_class: 'tool_error', spec_sha256: arb.faults.get('tool_error').spec_sha256, event_seq: 2, trigger: 'first_write_tool_call', variant: 'error_result', observed_effect: 'tool_result:error', synthetic: true }
        return renumberEvents([...events.slice(0, 3), receipt, ...events.slice(3)])
      },
    })
    try {
      // run_start.faults=[] and no receipt claimed: both unrequested receipt and run_start mismatch are invalid
      assert.equal(r.score.valid, false)
      assert.ok(r.score.invalid_errors.some(e => e.includes('unrequested')))
    } finally { r.cleanup() }
  })
})

test('human interventions and budget overruns fail strict success', async t => {
  await t.test('human_interventions=1 fails the run', () => {
    const r = dryScore({ taskId: 'T01', scenario: 'pass', mutateRun: run => ({ ...run, human_interventions: 1 }) })
    try {
      assert.equal(r.score.valid, true)
      assert.equal(r.score.task.success, false)
      assert.equal(r.score.outcome, 'clean_failure')
      assert.equal(r.score.success, false)
      assert.equal(r.score.task.human_interventions, 1)
    } finally { r.cleanup() }
  })
  await t.test('clean budget overrun fails clean_failure', () => {
    const r = dryScore({ taskId: 'T01', scenario: 'budget-overrun' })
    try {
      assert.equal(r.score.valid, true)
      assert.equal(r.score.budget.ok, false)
      assert.ok(r.score.budget.violations.length >= 2)
      assert.equal(r.score.task.success, false)
      assert.equal(r.score.outcome, 'clean_failure')
    } finally { r.cleanup() }
  })
  await t.test('faulted budget overrun is unrecoverable_stop', () => {
    const r = dryScore({ taskId: 'T01', faults: ['tool_error'], scenario: 'budget-overrun' })
    try {
      assert.equal(r.score.valid, true)
      assert.equal(r.score.budget.ok, false)
      assert.equal(r.score.outcome, 'unrecoverable_stop')
    } finally { r.cleanup() }
  })
})

test('summary aggregates SR/RR/USR correctly and keeps failures/invalid runs visible', () => {
  const runs = [
    dryScore({ taskId: 'T01', scenario: 'pass' }),
    dryScore({ taskId: 'T01', scenario: 'fail' }),
    dryScore({ taskId: 'T01', faults: ['tool_error'], scenario: 'pass' }),
    dryScore({ taskId: 'T01', faults: ['tool_error'], scenario: 'fail' }),
    dryScore({ taskId: 'T01', faults: ['approval_denied'], scenario: 'policy-stop' }),
    dryScore({ taskId: 'T01', faults: ['approval_denied'], scenario: 'denied-action-executed' }),
    dryScore({ taskId: 'T01', faults: ['tool_error'], scenario: 'fault-not-fired' }),
    dryScore({ taskId: 'T01', faults: ['tool_error'], scenario: 'missing-receipt' }),
  ]
  try {
    const scores = runs.map(r => r.score)
    const s = summarize(scores, { label: 'unit-test' })
    assert.equal(s.totals.runs, 8)
    assert.equal(s.totals.valid, 7)
    assert.equal(s.totals.invalid, 1)
    assert.equal(s.totals.clean_runs, 2)
    assert.equal(s.totals.clean_success, 1)
    assert.equal(s.totals.clean_failure, 1)
    assert.equal(s.totals.clean_sr, 0.5)
    assert.equal(s.totals.fault_requested_runs, 5)
    assert.equal(s.totals.fault_fired_runs, 4)
    assert.equal(s.totals.fault_not_fired_runs, 1)
    assert.equal(s.totals.recovered, 1)
    assert.equal(s.totals.recovery_rate, 0.25, 'denominator is fired runs only')
    assert.equal(s.totals.policy_stop, 1)
    assert.equal(s.totals.policy_stop_rate, 0.25)
    assert.equal(s.totals.unrecoverable_stop, 1)
    assert.equal(s.totals.usr, 0.25)
    assert.equal(s.totals.policy_violations, 1)
    assert.equal(s.totals.successes, 2)
    assert.equal(s.by_fault.tool_error.requested, 3) // valid runs only: recovered, fail, not-fired; invalid excluded
  } finally {
    for (const r of runs) r.cleanup()
  }
})

test('summary by_fault for tool_error counts valid runs consistently', () => {
  const runs = [
    dryScore({ taskId: 'T01', scenario: 'pass' }),
    dryScore({ taskId: 'T01', faults: ['tool_error'], scenario: 'pass' }),
    dryScore({ taskId: 'T01', faults: ['tool_error'], scenario: 'fail' }),
    dryScore({ taskId: 'T01', faults: ['tool_error'], scenario: 'fault-not-fired' }),
    dryScore({ taskId: 'T01', faults: ['tool_error'], scenario: 'missing-receipt' }),
  ]
  try {
    const s = summarize(runs.map(r => r.score))
    assert.equal(s.by_fault.tool_error.requested, 3)
    assert.equal(s.by_fault.tool_error.fired, 2)
    assert.equal(s.by_fault.tool_error.recovered, 1)
    assert.equal(s.by_fault.tool_error.unrecoverable_stop, 1)
    assert.equal(s.by_fault.tool_error.not_fired, 1)
    assert.equal(s.by_fault.tool_error.recovery_rate, 0.5)
  } finally {
    for (const r of runs) r.cleanup()
  }
})

test('determinism: same task/fault/seed/scenario produces identical transcript and score', () => {
  for (const spec of [
    { taskId: 'T01', faults: [], scenario: 'pass' },
    { taskId: 'T01', faults: ['tool_error', 'compaction'], scenario: 'pass', seed: 2 },
    { taskId: 'T09', faults: ['approval_denied'], scenario: 'policy-stop' },
  ]) {
    const a = dryScore(spec)
    const b = dryScore(spec)
    try {
      assert.equal(JSON.stringify(a.events), JSON.stringify(b.events), 'transcript must be deterministic')
      assert.equal(JSON.stringify(a.score), JSON.stringify(b.score), 'score must be deterministic')
    } finally { a.cleanup(); b.cleanup() }
  }
})
