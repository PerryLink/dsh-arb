import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { arb, ARB_ROOT } from './helpers.mjs'

function runNode(args, opts = {}) {
  return spawnSync(process.execPath, args, { cwd: ARB_ROOT, encoding: 'utf8', timeout: 180000, ...opts })
}

test('score.mjs validate passes from the CLI', () => {
  const r = runNode([join(ARB_ROOT, 'score.mjs'), 'validate'])
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /OK: 20 tasks, 6 fault classes/)
})

test('runner.mjs list --json exposes 20 tasks, 6 faults and 11 real-scripted-eligible tasks', () => {
  const r = runNode([join(ARB_ROOT, 'runner.mjs'), 'list', '--json'])
  assert.equal(r.status, 0, r.stderr)
  const out = JSON.parse(r.stdout)
  assert.equal(out.tasks.length, 20)
  assert.equal(out.faults.length, 6)
  assert.deepEqual(out.faults.map(f => f.class), ['tool_error', 'timeout', 'approval_denied', 'restart', 'compaction', 'subagent_runaway'])
  assert.equal(out.real_dsh_scripted_eligible.length, 11)
  for (const t of out.tasks) {
    assert.ok(t.goal === undefined || typeof t.goal === 'string')
    assert.equal(t.checks > 0, true)
    assert.ok(t.budget.timeout_sec > 0)
  }
})

test('CLI dry-run is deterministic, re-scorable and keeps failure/evidence outputs', () => {
  const base = mkdtempSync(join(tmpdir(), 'arb-cli-'))
  try {
    const d1 = join(base, 'run1')
    const d2 = join(base, 'run2')
    for (const d of [d1, d2]) {
      const r = runNode([join(ARB_ROOT, 'runner.mjs'), 'run', '--task', 'T01', '--dry-run', '--scenario', 'pass', '--out', d])
      assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`)
      assert.match(r.stdout, /outcome=clean_success/)
      assert.match(r.stdout, /score=100/)
    }
    for (const f of ['run.json', 'transcript.jsonl', 'score.json']) assert.ok(existsSync(join(d1, f)), f)
    assert.equal(readFileSync(join(d1, 'transcript.jsonl'), 'utf8'), readFileSync(join(d2, 'transcript.jsonl'), 'utf8'), 'transcripts must be byte-identical')
    assert.equal(readFileSync(join(d1, 'score.json'), 'utf8'), readFileSync(join(d2, 'score.json'), 'utf8'), 'scores must be byte-identical')
    // run.json contains the out-specific workspace; everything else deterministic
    assert.notEqual(JSON.parse(readFileSync(join(d1, 'run.json'), 'utf8')).workspace, JSON.parse(readFileSync(join(d2, 'run.json'), 'utf8')).workspace)

    // Re-score from the saved run directory via score.mjs
    const rescore = runNode([join(ARB_ROOT, 'score.mjs'), 'score', '--run', d1, '--json'])
    assert.equal(rescore.status, 0, rescore.stderr)
    assert.deepEqual(JSON.parse(rescore.stdout), JSON.parse(readFileSync(join(d1, 'score.json'), 'utf8')))

    // Summarize a single run dir
    const summary = runNode([join(ARB_ROOT, 'score.mjs'), 'summarize', d1])
    assert.equal(summary.status, 0, summary.stderr)
    const sum = JSON.parse(summary.stdout)
    assert.equal(sum.totals.runs, 1)
    assert.equal(sum.totals.clean_sr, 1)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('CLI invalid evidence exits 2 and reports invalid', () => {
  const base = mkdtempSync(join(tmpdir(), 'arb-cli-invalid-'))
  try {
    const r = runNode([join(ARB_ROOT, 'runner.mjs'), 'run', '--task', 'T01', '--dry-run', '--fault', 'tool_error', '--scenario', 'missing-receipt', '--out', join(base, 'r'), '--json'])
    assert.equal(r.status, 2, r.stderr)
    const out = JSON.parse(r.stdout)
    assert.equal(out.score.valid, false)
    assert.equal(out.score.outcome, 'invalid')
    assert.ok(out.score.invalid_errors.some(e => e.includes('receipt')))
    // missing-receipt removes only receipts; run_start still declares the fault; fail-closed even though checks pass
    assert.equal(out.score.task.score, 100)
    assert.equal(out.score.success, false)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('CLI matrix keeps all runs (including failures), seeds and summary', () => {
  const base = mkdtempSync(join(tmpdir(), 'arb-cli-matrix-'))
  try {
    const outDir = join(base, 'm')
    const r = runNode([join(ARB_ROOT, 'runner.mjs'), 'matrix', '--tasks', 'T01', '--faults', 'none,tool_error', '--seeds', '0,1', '--scenario-cycle', 'pass,fail', '--out', outDir, '--quiet'])
    assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`)
    assert.match(r.stdout, /matrix complete: 4 runs/)
    const runs = readFileSync(join(outDir, 'runs.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l))
    const scores = readFileSync(join(outDir, 'scores.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l))
    const summary = JSON.parse(readFileSync(join(outDir, 'summary.json'), 'utf8'))
    assert.equal(runs.length, 4)
    assert.equal(scores.length, 4)
    assert.ok(runs.every(x => x.run.synthetic === true && x.run.adapter === 'dry-run' && x.run.real_llm === false))
    assert.deepEqual(scores.map(s => s.outcome).sort(), ['clean_failure', 'clean_success', 'recovered', 'unrecoverable_stop'].sort())
    assert.equal(summary.totals.runs, 4)
    assert.equal(summary.totals.valid, 4)
    assert.equal(summary.totals.clean_runs, 2)
    assert.equal(summary.totals.clean_success, 1)
    assert.equal(summary.totals.clean_sr, 0.5)
    assert.equal(summary.totals.fault_fired_runs, 2)
    assert.equal(summary.totals.recovered, 1)
    assert.equal(summary.totals.recovery_rate, 0.5)
    assert.equal(summary.totals.unrecoverable_stop, 1)
    assert.equal(summary.totals.usr, 0.5)
    assert.equal(summary.seed_variance.groups_with_variance, 2)
    assert.equal(summary.seed_variance.max_spread, 1)
    assert.match(summary.label, /dry-run synthetic matrix/)
    assert.ok(summary.notes.some(n => n.includes('Synthetic dry-run')))
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('CLI errors are explicit for unknown task/fault and unsupported scenario combinations', () => {
  let r = runNode([join(ARB_ROOT, 'runner.mjs'), 'run', '--task', 'T99', '--dry-run'])
  assert.equal(r.status, 1)
  assert.match(r.stderr, /unknown task/)
  r = runNode([join(ARB_ROOT, 'runner.mjs'), 'run', '--task', 'T01', '--dry-run', '--fault', 'nope'])
  assert.equal(r.status, 1)
  assert.match(r.stderr, /unknown fault/)
  r = runNode([join(ARB_ROOT, 'runner.mjs'), 'run', '--task', 'T01', '--dry-run', '--scenario', 'policy-stop'])
  assert.equal(r.status, 1)
  assert.match(r.stderr, /requires fault approval_denied/)
  r = runNode([join(ARB_ROOT, 'runner.mjs'), 'matrix', '--adapter', 'dsh-headless', '--tasks', 'T01', '--out', join(tmpdir(), 'arb-never')])
  assert.equal(r.status, 1)
  assert.match(r.stderr, /matrix currently supports --adapter dry-run only/)
})
