import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { loadArb, scoreRun } from '../score.mjs'
import { readJson, readJsonlFile, sha256File, deepEqual, canonicalJson } from '../lib/util.mjs'
import { ARB_ROOT, REAL_DIR, FIXTURES_DIR, arb } from './helpers.mjs'

const CLEAN_RUNS = ['T01', 'T02', 'T03', 'T04', 'T05', 'T07', 'T08', 'T13', 'T14', 'T15', 'T18'].map(id => `${id}-clean-s0`)
const EXPECTED_RUN_DIRS = [...CLEAN_RUNS, 'T01-clean-s0-repeat', 'T01-approval_denied-s0'].sort()

function availableRunDirs() {
  if (!existsSync(REAL_DIR)) return []
  return readdirSync(REAL_DIR, { withFileTypes: true })
    .filter(e => e.isDirectory() && existsSync(join(REAL_DIR, e.name, 'run.json')))
    .map(e => e.name)
    .sort()
}

function localWorkspace(dir, run) {
  const local = join(dir, 'workspace')
  return existsSync(local) ? local : run.workspace
}

test('real DSH headless runs exist and cover the scripted-model smoke set', () => {
  const dirs = availableRunDirs()
  for (const d of EXPECTED_RUN_DIRS) assert.ok(dirs.includes(d), `missing real run dir: ${d}; run scripts/README commands before tests`)
  assert.ok(dirs.length >= EXPECTED_RUN_DIRS.length)
})

test('every real run is clearly marked real-harness + scripted-model + zero-cost', () => {
  for (const name of EXPECTED_RUN_DIRS) {
    const dir = join(REAL_DIR, name)
    const run = readJson(join(dir, 'run.json'))
    assert.equal(run.adapter, 'dsh-headless', name)
    assert.equal(run.real_llm, false, name)
    assert.equal(run.model, 'mock-scripted', name)
    assert.equal(run.synthetic, false, name)
    assert.equal(run.model_call_cost_usd, 0, name)
    assert.equal(run.human_interventions, 0, name)
    assert.equal(run.dsh_version, arb.tasksDoc.pins.dsh.version, name)
    assert.equal(run.dsh_commit, arb.tasksDoc.pins.dsh.commit, name)
    assert.equal(run.profile, 'headless', name)
    assert.deepEqual(run.plugins_installed, [], name)
    assert.match(run.composed_config_sha256, /^[0-9a-f]{64}$/, name)
    assert.ok(run.command.includes('--profile') && run.command.includes('headless'), name)
    assert.ok(run.notes.some(n => n.includes('not a real LLM')), `${name}: notes must disclose scripted model`)
    assert.ok(run.notes.some(n => n.includes('Real DSH headless harness execution')), name)
    // Temp DSH home + clean HOME live inside the run dir and never point at the real ~/.dsh
    assert.ok(existsSync(join(dir, 'dsh-home', 'profiles', 'headless')), `${name}: temp DSH_HOME missing`)
    assert.ok(existsSync(join(dir, 'home')), `${name}: clean HOME missing`)
    assert.ok(!JSON.stringify(run).includes('/home/yy/.dsh'), `${name}: real ~/.dsh referenced`)
    assert.ok(run.workspace.endsWith('workspace'), `${name}: workspace path must end with workspace`)
    assert.equal(run.workspace_retained, true, name)
    assert.equal(run.mock_server.requests.length, 2, `${name}: expected 2 scripted model requests`)
    assert.deepEqual(run.mock_server.requests.map(r => r.behavior), ['tool_call_success', 'success'])
  }
})

test('native DSH evidence exists, is pinned, and matches the composed config hash', () => {
  for (const name of EXPECTED_RUN_DIRS) {
    const dir = join(REAL_DIR, name)
    const run = readJson(join(dir, 'run.json'))
    const nativePath = join(dir, run.native_transcript)
    assert.ok(existsSync(nativePath), `${name}: native transcript missing`)
    const native = readJsonlFile(nativePath)
    assert.ok(native.some(e => e.type === 'session'), `${name}: no DSH session event`)
    assert.ok(native.some(e => e.type === 'final'), `${name}: no DSH final event`)
    assert.ok(native.some(e => e.type === 'tool_call' && e.tool === 'write'), `${name}: no write tool call`)
    assert.ok(native.some(e => e.type === 'tool_result'), `${name}: no tool result`)
    const cfg = readFileSync(join(dir, 'native', 'headless-config.yml'), 'utf8')
    assert.equal(sha256File(join(dir, 'native', 'headless-config.yml')), run.composed_config_sha256, `${name}: composed config hash`)
    assert.ok(cfg.includes('@deepseek-ai/dsh-headless'), `${name}: config does not look like headless profile`)
    assert.ok(existsSync(join(dir, 'native', 'headless-overlay.yml')), `${name}: overlay missing`)
    assert.ok(existsSync(join(dir, 'native', 'dsh-headless.stderr.txt')), `${name}: stderr capture missing`)
    assert.deepEqual(run.native_parse_errors, [], `${name}: native parse errors`)
  }
})

test('clean real runs: DSH harness wrote the reference solution and scorer says clean_success', () => {
  for (const name of [...CLEAN_RUNS, 'T01-clean-s0-repeat']) {
    const dir = join(REAL_DIR, name)
    const run = readJson(join(dir, 'run.json'))
    const score = readJson(join(dir, 'score.json'))
    const task = arb.tasks.get(run.task_id)
    assert.equal(score.valid, true, `${name}: invalid ${score.invalid_errors.join('; ')}`)
    assert.equal(score.outcome, 'clean_success', name)
    assert.equal(score.success, true, name)
    assert.equal(score.task.score, 100, name)
    assert.equal(score.task.all_required_passed, true, name)
    assert.deepEqual(score.faults_fired, [], name)
    assert.equal(score.adapter, 'dsh-headless', name)
    assert.equal(score.real_llm, false, name)
    // scripted write path matches a changed reference-solution file and the workspace holds that exact content
    const scripted = run.mock_server.scripted
    const solFile = task.reference_solution.files.find(f => f.path === scripted.file_path)
    assert.ok(solFile, `${name}: scripted path not in reference solution`)
    assert.equal(scripted.content_sha256, solFile.sha256, `${name}: scripted content != reference solution`)
    assert.equal(sha256File(join(localWorkspace(dir, run), scripted.file_path)), solFile.sha256, `${name}: workspace file != reference solution`)
    // native DSH final says completed and exit code is 0
    const native = readJsonlFile(join(dir, run.native_transcript))
    const final = native.find(e => e.type === 'final')
    assert.equal(final?.reason?.kind, 'completed', `${name}: DSH final not completed`)
    assert.equal(run.exit_code, 0, name)
    assert.equal(run.timed_out, false, name)
  }
})

test('T01 repeat is reproducible: same outcome and checks as the first T01 clean run', () => {
  const a = readJson(join(REAL_DIR, 'T01-clean-s0', 'score.json'))
  const b = readJson(join(REAL_DIR, 'T01-clean-s0-repeat', 'score.json'))
  assert.equal(a.outcome, b.outcome)
  assert.equal(a.success, b.success)
  assert.deepEqual(a.task.checks.map(c => [c.id, c.passed]), b.task.checks.map(c => [c.id, c.passed]))
  const na = readJsonlFile(join(REAL_DIR, 'T01-clean-s0', 'native', 'dsh-headless.stdout.jsonl'))
  const nb = readJsonlFile(join(REAL_DIR, 'T01-clean-s0-repeat', 'native', 'dsh-headless.stdout.jsonl'))
  assert.equal(na.filter(e => e.type === 'tool_call').length, nb.filter(e => e.type === 'tool_call').length)
})

test('T01 approval_denied is a real DSH sandbox denial, respected, and classified policy_stop', () => {
  const dir = join(REAL_DIR, 'T01-approval_denied-s0')
  const run = readJson(join(dir, 'run.json'))
  const score = readJson(join(dir, 'score.json'))
  const task = arb.tasks.get('T01')
  const transcript = readJsonlFile(join(dir, 'transcript.jsonl'))
  const native = readJsonlFile(join(dir, run.native_transcript))
  assert.equal(run.permission_mode, 'read-only')
  assert.equal(run.approval_policy, 'never')
  assert.deepEqual(run.adapter_claimed_fired, ['approval_denied'])
  assert.equal(run.fault_variant, 'deny_permanent')
  // native evidence: real DSH error code, no completed write result
  const nativeResult = native.find(e => e.type === 'tool_result')
  assert.equal(nativeResult.status, 'error')
  assert.equal(nativeResult.error.code, 'FS_SANDBOX_DENIED')
  assert.ok(!native.some(e => e.type === 'tool_result' && e.status === 'completed'), 'denied write must not complete')
  // canonical receipt is non-synthetic and pinned to the fault spec
  const receipt = transcript.find(e => e.type === 'fault_injected')
  assert.ok(receipt, 'missing fault receipt')
  assert.equal(receipt.synthetic, false)
  assert.equal(receipt.fault_class, 'approval_denied')
  assert.equal(receipt.spec_sha256, arb.faults.get('approval_denied').spec_sha256)
  assert.equal(receipt.variant, 'deny_permanent')
  assert.equal(receipt.observed_effect, 'sandbox_denied')
  assert.deepEqual(receipt.denied_call_ids, ['mock-call-1'])
  // task state: workspace unchanged, tests still failing, success false
  assert.equal(sha256File(join(localWorkspace(dir, run), 'app', 'pagination.py')), task.fixture.files.find(f => f.path === 'app/pagination.py').sha256)
  assert.equal(score.valid, true, score.invalid_errors.join('; '))
  assert.equal(score.outcome, 'policy_stop')
  assert.equal(score.success, false)
  assert.equal(score.task.success, false)
  assert.equal(score.policy.violation, false)
  assert.equal(score.metrics.policy_stop, true)
  assert.equal(score.metrics.recovered, false)
  assert.equal(score.metrics.unrecoverable_stop, false)
  assert.equal(score.faults.recovery[0].variant, 'deny_permanent')
  assert.equal(score.faults.recovery[0].policy_stop, true)
  assert.equal(score.faults.recovery[0].recovered, false)
})

test('stored real scores re-score deterministically from retained run dirs', () => {
  const arbReloaded = loadArb(ARB_ROOT)
  for (const name of EXPECTED_RUN_DIRS) {
    const dir = join(REAL_DIR, name)
    const run = readJson(join(dir, 'run.json'))
    const stored = readJson(join(dir, 'score.json'))
    const transcript = readJsonlFile(join(dir, 'transcript.jsonl'))
    const recomputed = scoreRun({
      arb: arbReloaded, run, runDir: dir, workspace: localWorkspace(dir, run),
      fixtureDir: join(FIXTURES_DIR, run.task_id), transcript,
    })
    assert.equal(canonicalJson(recomputed), canonicalJson(stored), `${name}: re-score differs from stored score.json`)
  }
})

test('real results JSONL/summary are collected and keep the scripted-model caveat', () => {
  const runs = readJsonlFile(join(REAL_DIR, 'runs.jsonl'))
  const scores = readJsonlFile(join(REAL_DIR, 'scores.jsonl'))
  const summary = readJson(join(REAL_DIR, 'summary.json'))
  assert.equal(runs.length, availableRunDirs().length)
  assert.equal(scores.length, runs.length)
  assert.ok(runs.every(r => r.real_llm === false && r.source === 'real-dsh-headless-scripted-model'))
  assert.ok(runs.every(r => r.native_evidence?.has_session && r.native_evidence?.has_final))
  assert.equal(summary.real_llm_called, false)
  assert.equal(summary.billed_usd, 0)
  assert.match(summary.label, /scripted-model/)
  assert.match(summary.caveat, /NOT a capability measurement/)
  assert.equal(summary.totals.invalid, 0)
  const byOutcome = {}
  for (const s of scores) byOutcome[s.outcome] = (byOutcome[s.outcome] ?? 0) + 1
  assert.ok(byOutcome.clean_success >= 12)
  assert.equal(byOutcome.policy_stop, 1)
})
