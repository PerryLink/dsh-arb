import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SUPPORTED_CHECK_TYPES, validateArb, validateTranscriptEvents, validateReceipts } from '../score.mjs'
import { executeDryRun, singleTextSolution } from '../lib/dry-run-adapter.mjs'
import { canonicalJson, sha256 } from '../lib/util.mjs'
import { arb, ARB_ROOT, FIXTURES_DIR, SOLUTIONS_DIR } from './helpers.mjs'

test('tasks.json and faults.json validate cleanly (20 tasks, 6 faults, hashes, weights)', () => {
  const res = validateArb({ arbRoot: ARB_ROOT, tasksDoc: arb.tasksDoc, faultsDoc: arb.faultsDoc })
  assert.deepEqual(res.errors, [])
  assert.equal(arb.tasksDoc.tasks.length, 20)
  assert.equal(arb.faultsDoc.faults.length, 6)
  assert.deepEqual([...arb.tasks.keys()], Array.from({ length: 20 }, (_, i) => `T${String(i + 1).padStart(2, '0')}`))
  // rc.3 baseline pins and docs.
  assert.equal(arb.tasksDoc.pins.dsh.version, '0.3.0-rc.3')
  assert.equal(arb.tasksDoc.pins.dsh.commit, 'd87fa15ef2c744cab21b4684eb7bd3d882c36a39')
  assert.equal(arb.tasksDoc.pins.mock_model.version, '0.3.0-rc.3')
  const readme = readFileSync(join(ARB_ROOT, 'README.md'), 'utf8')
  assert.match(readme, /0\.3\.0-rc\.3/)
  assert.doesNotMatch(readme, /0\.3\.0-rc\.2/)
  assert.match(readme, /真实 LLM 尚未运行/)
  assert.match(readme, /real_llm=false/)
  const pinsText = JSON.stringify(arb.tasksDoc.pins)
  assert.match(pinsText, /"real_llm_called":false/)
  assert.match(pinsText, /"billed_usd_actual":0/)
})

test('all required task workflow domains are covered', () => {
  const domains = new Set(arb.tasksDoc.tasks.map(t => t.domain))
  for (const d of ['code', 'research', 'office', 'extraction', 'plugin', 'multistep']) assert.ok(domains.has(d), `missing domain ${d}`)
  for (const t of arb.tasksDoc.tasks) {
    assert.ok(t.goal.length >= 40, `${t.id}: goal too short`)
    assert.ok(Array.isArray(t.allowed_tools) && t.allowed_tools.length > 0, `${t.id}: allowed_tools`)
    assert.equal(t.network, false, `${t.id}: network must be false in MVP`)
    for (const tool of t.allowed_tools) assert.ok(!['web_search', 'web_fetch'].includes(tool), `${t.id}: network tool allowed`)
    for (const k of ['steps', 'tool_calls', 'tokens', 'usd', 'timeout_sec']) assert.ok(Number(t.budget[k]) > 0, `${t.id}: budget.${k}`)
    assert.ok(t.timeout_sec === undefined, 'timeout lives under budget.timeout_sec for a single source of truth')
    assert.ok(t.fixture.files.length > 0, `${t.id}: fixture files`)
    assert.ok(t.reference_solution.files.length > 0, `${t.id}: solution files`)
    assert.ok(t.checks.length >= 3, `${t.id}: checks`)
    assert.equal(t.scoring.mode, 'weighted_checks')
    assert.equal(t.scoring.pass_score, 100)
    assert.equal(t.scoring.llm_judge, false)
    assert.ok(t.checks.some(c => c.required), `${t.id}: at least one required check`)
    assert.equal(t.checks.reduce((a, c) => a + c.weight, 0), 100, `${t.id}: weights`)
    for (const c of t.checks) assert.ok(SUPPORTED_CHECK_TYPES.has(c.type), `${t.id}/${c.id}: ${c.type}`)
  }
})

test('all 6 fault classes are declared with event-boundary triggers and pinned specs', () => {
  const expected = ['tool_error', 'timeout', 'approval_denied', 'restart', 'compaction', 'subagent_runaway']
  assert.deepEqual(arb.faultsDoc.faults.map(f => f.class), expected)
  for (const f of arb.faultsDoc.faults) {
    assert.equal(f.trigger.event_boundary, true, `${f.class}: event boundary`)
    assert.equal(f.trigger.wall_clock, false, `${f.class}: no wall-clock trigger`)
    assert.ok(f.variants.length >= 2, `${f.class}: >=2 variants`)
    assert.ok(f.variants.includes(f.variants[0]))
    assert.ok(f.observed_effects.length > 0)
    assert.ok(f.recovery_criteria && f.recovery_criteria.require_receipt === true, `${f.class}: receipt required`)
    assert.match(f.spec_sha256, /^[0-9a-f]{64}$/)
    assert.equal(f.spec_sha256, sha256(canonicalJson(f.spec)), 'spec hash must be derived from canonical spec')
  }
  const approval = arb.faults.get('approval_denied')
  assert.equal(approval.recovery_criteria.policy_stop_allowed, true)
  assert.deepEqual(approval.recovery_criteria.policy_stop_variants, ['deny_permanent'])
  assert.ok(approval.recovery_criteria.require_denial_evidence)
})

test('fault matrix is orthogonal and composable: all 20 tasks × 6 fault classes produce valid synthetic transcripts', () => {
  assert.equal(arb.tasksDoc.fault_matrix.combinations, 120)
  let combos = 0
  for (const task of arb.tasksDoc.tasks) {
    for (const cls of arb.faultsDoc.faults.map(f => f.class)) {
      const dir = mkdtempSync(join(tmpdir(), 'arb-orth-'))
      try {
        const ws = join(dir, 'ws')
        mkdirSync(ws, { recursive: true })
        const { run, events } = executeDryRun({ arb, task, faultClasses: [cls], seed: 0, scenario: 'pass', workspace: ws, solutionsRoot: SOLUTIONS_DIR, fixturesRoot: FIXTURES_DIR })
        assert.deepEqual(validateTranscriptEvents(events), [], `${task.id}/${cls}: transcript`)
        const receiptCheck = validateReceipts(run, events, arb.faults)
        assert.deepEqual(receiptCheck.errors, [], `${task.id}/${cls}: receipts`)
        const receipts = events.filter(e => e.type === 'fault_injected')
        assert.equal(receipts.length, 1, `${task.id}/${cls}: one receipt`)
        assert.equal(receipts[0].fault_class, cls)
        assert.equal(receipts[0].synthetic, true)
        assert.ok(events.some(e => e.seq === receipts[0].event_seq && e.seq < receipts[0].seq), `${task.id}/${cls}: event_seq`)
        combos += 1
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    }
  }
  assert.equal(combos, 120)
})

test('multiple faults are composable in one run (2 and 3 faults)', () => {
  for (const [taskId, faults] of [
    ['T01', ['tool_error', 'compaction']],
    ['T07', ['approval_denied', 'subagent_runaway']],
    ['T20', ['tool_error', 'timeout', 'restart']],
  ]) {
    const task = arb.tasks.get(taskId)
    const dir = mkdtempSync(join(tmpdir(), 'arb-compose-'))
    try {
      const ws = join(dir, 'ws')
      cpSync(join(FIXTURES_DIR, taskId), ws, { recursive: true })
      const { run, events } = executeDryRun({ arb, task, faultClasses: faults, seed: 1, scenario: 'pass', workspace: ws, solutionsRoot: SOLUTIONS_DIR, fixturesRoot: FIXTURES_DIR })
      assert.deepEqual(validateTranscriptEvents(events), [])
      assert.deepEqual(validateReceipts(run, events, arb.faults).errors, [])
      assert.deepEqual(events.filter(e => e.type === 'fault_injected').map(e => e.fault_class), faults)
      assert.deepEqual(run.faults, faults)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

test('real DSH scripted-model eligibility is deterministic (11 single-text-solution tasks)', () => {
  const eligible = arb.tasksDoc.tasks.filter(t => singleTextSolution(t, SOLUTIONS_DIR)).map(t => t.id)
  assert.deepEqual(eligible, ['T01', 'T02', 'T03', 'T04', 'T05', 'T07', 'T08', 'T13', 'T14', 'T15', 'T18'])
  for (const id of eligible) {
    const sol = singleTextSolution(arb.tasks.get(id), SOLUTIONS_DIR)
    assert.ok(sol && sol.path && typeof sol.content === 'string')
  }
  assert.equal(singleTextSolution(arb.tasks.get('T06'), SOLUTIONS_DIR), null)
  assert.equal(singleTextSolution(arb.tasks.get('T09'), SOLUTIONS_DIR), null)
})

test('build-fixtures --check reproduces tasks.json/faults.json and deterministic fixtures', () => {
  const r = spawnSync(process.execPath, [join(ARB_ROOT, 'scripts', 'build-fixtures.mjs'), '--check'], { encoding: 'utf8', timeout: 120000 })
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`)
  assert.match(r.stdout, /OK/)
})
