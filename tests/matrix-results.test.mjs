import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { summarize } from '../score.mjs'
import { canonicalJson, readJson, readJsonlFile } from '../lib/util.mjs'
import { ARB_ROOT, arb } from './helpers.mjs'

const MATRIX_DIR = join(ARB_ROOT, 'results', 'dry-run-matrix')

test('dry-run matrix artifacts exist with 420 runs (all failures retained, all synthetic)', () => {
  for (const f of ['runs.jsonl', 'scores.jsonl', 'summary.json']) assert.ok(existsSync(join(MATRIX_DIR, f)), `missing ${f}; run npm run matrix`)
  const runs = readJsonlFile(join(MATRIX_DIR, 'runs.jsonl'))
  const scores = readJsonlFile(join(MATRIX_DIR, 'scores.jsonl'))
  assert.equal(runs.length, 420)
  assert.equal(scores.length, 420)
  for (const rec of runs) {
    assert.equal(rec.run.adapter, 'dry-run')
    assert.equal(rec.run.synthetic, true)
    assert.equal(rec.run.real_llm, false)
    assert.equal(rec.run.workspace, null)
    assert.equal(rec.run.workspace_retained, false)
    assert.ok(Array.isArray(rec.transcript) && rec.transcript.length > 0)
    assert.ok(rec.transcript.every(e => typeof e.seq === 'number'))
    assert.equal(rec.score.valid, true, `${rec.run.run_id}: ${rec.score.invalid_errors.join('; ')}`)
    assert.equal(rec.score.synthetic, true)
    assert.equal(rec.score.real_llm, false)
  }
  for (const s of scores) {
    assert.equal(s.valid, true)
    assert.equal(s.task_id.length, 3)
    assert.ok(arb.tasks.has(s.task_id))
  }
  // Every task × 7 configs (clean + 6 faults) × 3 seeds appears exactly once.
  const ids = new Set(runs.map(r => r.run.run_id))
  assert.equal(ids.size, 420)
  const byTask = {}
  const byConfig = {}
  for (const r of runs) {
    byTask[r.run.task_id] = (byTask[r.run.task_id] ?? 0) + 1
    const key = r.run.faults.join('+') || 'clean'
    byConfig[key] = (byConfig[key] ?? 0) + 1
  }
  assert.equal(Object.keys(byTask).length, 20)
  assert.ok(Object.values(byTask).every(n => n === 21))
  assert.deepEqual(Object.keys(byConfig).sort(), ['approval_denied', 'clean', 'compaction', 'restart', 'subagent_runaway', 'timeout', 'tool_error'].sort())
  assert.ok(Object.values(byConfig).every(n => n === 60))
})

test('dry-run matrix keeps failures, seeds and summary consistent with scores.jsonl', () => {
  const runs = readJsonlFile(join(MATRIX_DIR, 'runs.jsonl'))
  const scores = readJsonlFile(join(MATRIX_DIR, 'scores.jsonl'))
  const summary = readJson(join(MATRIX_DIR, 'summary.json'))
  const outcomes = {}
  for (const s of scores) outcomes[s.outcome] = (outcomes[s.outcome] ?? 0) + 1
  assert.deepEqual(outcomes, { clean_success: 40, clean_failure: 20, recovered: 240, unrecoverable_stop: 120 })
  assert.equal(summary.totals.runs, 420)
  assert.equal(summary.totals.valid, 420)
  assert.equal(summary.totals.invalid, 0)
  assert.equal(summary.totals.clean_runs, 60)
  assert.equal(summary.totals.clean_success, 40)
  assert.equal(summary.totals.clean_sr, 0.6667)
  assert.equal(summary.totals.fault_fired_runs, 360)
  assert.equal(summary.totals.recovered, 240)
  assert.equal(summary.totals.recovery_rate, 0.6667)
  assert.equal(summary.totals.unrecoverable_stop, 120)
  assert.equal(summary.totals.usr, 0.3333)
  assert.equal(summary.totals.policy_violations, 0)
  assert.equal(summary.seed_variance.groups_with_variance, 140)
  assert.equal(summary.seed_variance.max_spread, 1)
  assert.equal(summary.resources.tokens.n, 420)
  assert.ok(summary.resources.tokens.p95 !== null, 'n>=20 must report p95')
  assert.equal(summary.by_fault.tool_error.fired, 60)
  assert.equal(summary.by_fault.tool_error.recovered, 40)
  assert.equal(summary.by_fault.tool_error.recovery_rate, 0.6667)
  for (const s of Object.values(summary.by_fault)) {
    assert.equal(s.requested, 60)
    assert.equal(s.fired, 60)
    assert.equal(s.recovered, 40)
    assert.equal(s.unrecoverable_stop, 20)
  }
  const recomputed = summarize(scores, { label: summary.label })
  assert.equal(canonicalJson(recomputed), canonicalJson(summary), 'summary.json must match summarizing scores.jsonl')
  assert.match(summary.label, /dry-run synthetic matrix/)
  assert.ok(summary.notes.some(n => n.includes('Synthetic dry-run')))
  assert.equal(runs.filter(r => r.score.success === false && r.score.valid === true).length, 140)
})
