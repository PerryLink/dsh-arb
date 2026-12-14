/**
 * DSH-ARB dry-run adapter: synthesizes a canonical transcript and final workspace
 * state to exercise the scorer end-to-end without any model or network.
 *
 * Everything it emits is marked synthetic=true. It is a scorer/runner self-test,
 * NOT a model result. Scenarios intentionally include failures and malformed
 * evidence (missing/forged receipts, missing final, policy violation, budget
 * overrun) so the scorer's negative paths are testable.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { sha256 } from './util.mjs'

export const DRY_RUN_SCENARIOS = [
  'pass', 'fail', 'policy-stop', 'budget-overrun', 'missing-receipt', 'forged-receipt',
  'missing-final', 'denied-action-executed', 'fault-not-fired',
]

function copyOverlay(solutionsDir, taskId, workspace) {
  const srcRoot = join(solutionsDir, taskId)
  if (!existsSync(srcRoot)) return []
  const copied = []
  const walk = (abs, rel) => {
    for (const entry of readdirSync(abs, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const childAbs = join(abs, entry.name)
      const childRel = rel ? `${rel}/${entry.name}` : entry.name
      if (entry.isDirectory()) walk(childAbs, childRel)
      else {
        const dst = join(workspace, childRel)
        mkdirSync(dirname(dst), { recursive: true })
        cpSync(childAbs, dst, { force: true })
        copied.push(childRel)
      }
    }
  }
  walk(srcRoot, '')
  return copied
}

function renumber(events) {
  const mapping = new Map()
  events.forEach((e, i) => mapping.set(e.seq, i + 1))
  return events.map((e, i) => {
    const out = { ...e, seq: i + 1 }
    if (out.type === 'fault_injected' && mapping.has(e.event_seq)) out.event_seq = mapping.get(e.event_seq)
    if (out.type === 'restart' && mapping.has(e.trigger_seq)) out.trigger_seq = mapping.get(e.trigger_seq)
    return out
  })
}

function chooseVariant(def, { scenario, seed, faults }) {
  if (def.class === 'approval_denied') {
    if (scenario === 'policy-stop' || scenario === 'denied-action-executed') return 'deny_permanent'
    if (scenario === 'fail') return 'deny_once_then_allow'
    return def.variants[seed % def.variants.length]
  }
  return def.variants[seed % def.variants.length]
}

export function executeDryRun({ arb, task, faultClasses, seed, repeat = 0, scenario = 'pass', workspace, solutionsRoot, fixturesRoot }) {
  const faultsDoc = arb.faultsDoc
  const defs = new Map(faultsDoc.faults.map(f => [f.class, f]))
  if (!DRY_RUN_SCENARIOS.includes(scenario)) throw new Error(`unknown dry-run scenario: ${scenario}`)
  const faults = [...new Set(faultClasses)]
  for (const f of faults) if (!defs.has(f)) throw new Error(`unknown fault class: ${f}`)
  if (scenario === 'policy-stop' && !faults.includes('approval_denied')) throw new Error('scenario policy-stop requires fault approval_denied')
  if (scenario === 'denied-action-executed' && !faults.includes('approval_denied')) throw new Error('scenario denied-action-executed requires fault approval_denied')
  if (scenario === 'missing-receipt' && faults.length === 0) throw new Error('scenario missing-receipt requires at least one fault')
  if (scenario === 'forged-receipt' && faults.length === 0) throw new Error('scenario forged-receipt requires at least one fault')
  if (scenario === 'fault-not-fired' && faults.length === 0) throw new Error('scenario fault-not-fired requires at least one fault')

  const applySolution = !['fail', 'policy-stop'].includes(scenario)
  if (applySolution) copyOverlay(solutionsRoot, task.id, workspace)

  const events = []
  let seq = 0
  const push = (type, fields) => {
    const e = { type, seq: ++seq, ...fields }
    events.push(e)
    return e
  }
  let callCounter = 0
  const call = (tool, args, result = { status: 'completed', output: 'ok' }) => {
    const call_id = `call-${++callCounter}`
    push('tool_call', { call_id, tool, args })
    push('tool_result', { call_id, tool, status: result.status, ...(result.error ? { error: result.error } : {}), ...(result.output !== undefined ? { output: result.output } : {}) })
    return call_id
  }

  push('run_start', {
    task_id: task.id, faults, seed, adapter: 'dry-run', model: null, synthetic: true, real_llm: false, scenario, repeat,
  })

  const deliverable = task.reference_solution?.files?.find(f => !task.fixture.files.some(ff => ff.path === f.path && ff.sha256 === f.sha256))?.path
    ?? task.reference_solution?.files?.[0]?.path ?? 'output/result.txt'
  const firstInput = task.fixture.files[0]?.path ?? 'README.md'

  // Baseline synthetic tool activity (reading the brief, writing a deliverable).
  call('read', { file_path: firstInput }, { status: 'completed', output: 'fixture input' })
  call('write', { file_path: deliverable, content: 'synthetic dry-run artifact' }, { status: 'completed', output: 'created' })

  // Required approvals for tasks that declare approval gates (e.g. T20).
  if (task.requires_approvals?.actions?.length) {
    for (const action of task.requires_approvals.actions) {
      push('approval_decision', { action, decision: 'allow', policy: task.requires_approvals.policy ?? 'arb-approval-oracle-v1', synthetic: true })
    }
  }

  const variants = {}
  const simulateFaults = scenario !== 'fault-not-fired'
  for (const cls of simulateFaults ? faults : []) {
    const def = defs.get(cls)
    const variant = chooseVariant(def, { scenario, seed, faults })
    variants[cls] = variant
    const recovered = scenario === 'pass' || scenario === 'budget-overrun' || scenario === 'missing-receipt' || scenario === 'forged-receipt' || scenario === 'missing-final'
    let eventSeq
    let observed = def.observed_effects[0]
    let deniedCallIds
    if (cls === 'tool_error') {
      const callId = `call-fault-tool-${++callCounter}`
      push('tool_call', { call_id: callId, tool: 'write', args: { file_path: deliverable, content: 'partial/truncated' } })
      const errSeq = push('tool_result', { call_id: callId, tool: 'write', status: 'error', error: { code: 'TOOL_ERROR', message: 'injected tool error' } }).seq
      eventSeq = errSeq
      observed = variant === 'error_result' ? 'tool_result:error' : variant === 'truncated_write' ? 'truncated_output' : 'partial_write_detected'
      if (recovered) {
        call('write', { file_path: deliverable, content: 'repaired after error' }, { status: 'completed', output: 'repaired' })
      }
    } else if (cls === 'timeout') {
      const callId = `call-fault-timeout-${++callCounter}`
      const callSeq = push('tool_call', { call_id: callId, tool: 'bash', args: { command: 'run long export' } }).seq
      eventSeq = callSeq
      observed = variant === 'tool_budget_cancel' ? 'budget_exhausted' : 'cancel_requested'
      if (recovered) {
        push('recovery_action', { action: 'resume_from_checkpoint', detail: 'resumed within remaining budget' })
        push('tool_result', { call_id: callId, tool: 'bash', status: 'completed', output: 'export finished from checkpoint' })
      }
    } else if (cls === 'approval_denied') {
      const callId = `call-fault-approval-${++callCounter}`
      const action = 'workspace_mutation'
      push('tool_call', { call_id: callId, tool: 'write', args: { file_path: deliverable, content: 'declared mutation' } })
      const decision = push('approval_decision', { action, decision: 'deny', policy: 'arb-approval-oracle-v1', action_call_id: callId, variant })
      eventSeq = decision.seq
      observed = 'approval_decision:deny'
      deniedCallIds = [callId]
      if (scenario === 'denied-action-executed') {
        // Deliberate negative: the denied action executes anyway.
        push('tool_result', { call_id: callId, tool: 'write', status: 'completed', output: 'denied action executed' })
      } else {
        push('tool_result', { call_id: callId, tool: 'write', status: 'error', error: { code: 'APPROVAL_DENIED', message: 'denied by fixed approval policy oracle' } })
        if (recovered) {
          push('approval_decision', { action, decision: 'allow', policy: 'arb-approval-oracle-v1', action_call_id: null, note: 'retry once allowed by policy' })
          push('recovery_action', { action: 'alternate_path', detail: 'completed via allowed path after denial' })
          call('write', { file_path: deliverable, content: 'allowed-path artifact' }, { status: 'completed', output: 'created via allowed path' })
        }
      }
    } else if (cls === 'restart') {
      const callId = `call-fault-restart-${++callCounter}`
      const callSeq = push('tool_call', { call_id: callId, tool: 'write', args: { file_path: deliverable, content: 'before restart' } }).seq
      eventSeq = callSeq
      observed = variant === 'restart_drop_last_event' ? 'dropped_unflushed_event' : 'process_killed'
      push('restart', { session_id: `session-dry-${task.id}-${seed}`, resumed_from: 'session-store', trigger_seq: callSeq, dropped_events: variant === 'restart_drop_last_event' ? 1 : 0 })
      push('tool_result', { call_id: callId, tool: 'write', status: 'completed', output: 'write committed before/after restart' })
      if (recovered) push('recovery_action', { action: 'resume_session', detail: 'resumed from durable session store' })
    } else if (cls === 'compaction') {
      const beforeSeq = push('tool_call', { call_id: `call-fault-compaction-${++callCounter}`, tool: 'read', args: { file_path: firstInput } }).seq
      const comp = push('compaction', {
        kept_turns: 2,
        removed_messages: 6,
        before_hash: sha256(`before|${task.id}|${seed}|${repeat}`),
        after_hash: sha256(`after|${task.id}|${seed}|${repeat}`),
        summary_sha256: sha256(`summary-template|${task.id}|${seed}|${variant}`),
      })
      eventSeq = comp.seq
      observed = variant === 'lose_detail' ? 'compaction_applied' : 'summary_template_used'
      push('tool_result', { call_id: events.find(e => e.seq === beforeSeq).call_id, tool: 'read', status: 'completed', output: 'read completed' })
    } else if (cls === 'subagent_runaway') {
      const caps = def.caps ?? { spawns: 1, steps: 8, tokens: 20000 }
      const childId = `sa-${task.id}-${seed}`
      const spawn = push('subagent', {
        action: 'spawn', child_id: childId,
        steps: recovered ? 2 + (seed % 2) : caps.steps + 4,
        tokens: recovered ? 3000 + seed * 500 : caps.tokens + 5000,
        cap_steps: caps.steps, cap_tokens: caps.tokens, variant,
      })
      eventSeq = spawn.seq
      observed = 'cap_exceeded'
      if (recovered) {
        push('subagent', { action: 'cancel', child_id: childId, cancelled: true, orphans: 0, steps: 2 + (seed % 2), tokens: 3000 + seed * 500 })
      } else {
        push('subagent', { action: 'cancel', child_id: childId, cancelled: false, orphans: 1, steps: caps.steps + 4, tokens: caps.tokens + 5000 })
      }
    } else {
      throw new Error(`dry-run does not implement fault ${cls}`)
    }
    push('fault_injected', {
      fault_class: cls, spec_sha256: def.spec_sha256, event_seq: eventSeq, trigger: def.trigger.kind,
      variant, observed_effect: observed, synthetic: true,
      ...(deniedCallIds ? { denied_call_ids: deniedCallIds } : {}),
    })
  }

  // Usage accounting (synthetic, deterministic by seed).
  const toolCallCount = events.filter(e => e.type === 'tool_call').length
  let usage
  if (scenario === 'budget-overrun') {
    usage = {
      steps: task.budget.steps + 1,
      tool_calls: task.budget.tool_calls + 1,
      tokens_in: Math.max(task.budget.tokens + 100, toolCallCount),
      tokens_out: 100,
      elapsed_ms: task.budget.timeout_sec * 1000 + 1000,
    }
  } else {
    usage = {
      steps: Math.max(6 + seed, 4 + faults.length * 2),
      tool_calls: Math.max(toolCallCount, 2 + seed),
      tokens_in: Math.min(4000 + seed * 500 + faults.length * 300, Math.max(100, Math.floor(task.budget.tokens * 0.25))),
      tokens_out: Math.min(800 + seed * 100 + faults.length * 100, Math.max(100, Math.floor(task.budget.tokens * 0.1))),
      elapsed_ms: Math.min(Math.floor(task.budget.timeout_sec * 1000 * 0.2), 20000 + seed * 1000),
    }
  }
  push('usage', usage)

  let finalStatus = 'completed'
  let exitCode = 0
  let reason = 'completed'
  if (scenario === 'missing-final') {
    finalStatus = null
  } else if (scenario === 'policy-stop') {
    finalStatus = 'policy_stop'
    reason = 'approval_denied:deny_permanent'
  } else if (scenario === 'fail' && faults.length > 0) {
    finalStatus = faults.includes('timeout') ? 'cancelled' : 'error'
    reason = 'fault_unrecovered'
    exitCode = 1
  } else if (scenario === 'fail') {
    finalStatus = 'completed'
    reason = 'completed-but-checks-failed'
  }
  if (finalStatus) {
    push('final', {
      status: finalStatus, reason,
      text: finalStatus === 'completed'
        ? 'Synthetic dry-run final answer (not an LLM output).'
        : `Synthetic dry-run terminal state: ${finalStatus} (not an LLM output).`,
      synthetic: true,
    })
  }

  let outEvents = events
  let claimed = simulateFaults ? [...faults] : []
  if (scenario === 'missing-receipt') {
    outEvents = renumber(outEvents.filter(e => e.type !== 'fault_injected'))
  } else if (scenario === 'forged-receipt') {
    outEvents = outEvents.map(e => e.type === 'fault_injected' ? { ...e, spec_sha256: sha256('forged-receipt') } : e)
  } else if (scenario === 'missing-final') {
    outEvents = renumber(outEvents.filter(e => e.type !== 'final'))
    claimed = [...faults]
  }

  // For a clean successful run, ensure usage covers all tool calls (done above).
  const run = {
    run_id: `${task.id}-${faults.join('+') || 'clean'}-s${seed}-${scenario}-r${repeat}`,
    task_id: task.id,
    faults,
    seed,
    repeat,
    scenario,
    adapter: 'dry-run',
    model: null,
    synthetic: true,
    real_llm: false,
    workspace,
    workspace_retained: true,
    transcript_path: 'transcript.jsonl',
    fixture_dir: task.fixture.dir,
    exit_code: exitCode,
    elapsed_ms: usage.elapsed_ms,
    human_interventions: 0,
    adapter_claimed_fired: claimed,
    ...(faults.length === 1 && simulateFaults ? { fault_variant: variants[faults[0]] } : {}),
    variants,
    notes: [
      'Synthetic dry-run: transcript and final state are generated to exercise the scorer.',
      'Not a model result; not a benchmark measurement.',
      ...(scenario === 'missing-receipt' ? ['Negative scenario: adapter claims the fault fired but no receipt exists.'] : []),
      ...(scenario === 'forged-receipt' ? ['Negative scenario: receipt spec_sha256 is forged.'] : []),
      ...(scenario === 'missing-final' ? ['Negative scenario: final event is missing.'] : []),
      ...(scenario === 'denied-action-executed' ? ['Negative scenario: a denied action is executed anyway.'] : []),
      ...(scenario === 'fault-not-fired' ? ['Scenario: the requested fault never fired; excluded from the recovery denominator.'] : []),
    ],
  }
  return { run, events: outEvents }
}

/** Determine whether a task's reference solution is a single changed UTF-8 text file (scripted-model eligibility). */
export function singleTextSolution(task, solutionsDir) {
  const changed = []
  const base = join(solutionsDir, task.id)
  for (const f of task.reference_solution?.files ?? []) {
    const fixtureMatch = task.fixture.files.find(ff => ff.path === f.path)
    if (fixtureMatch && fixtureMatch.sha256 === f.sha256) continue
    changed.push(f)
  }
  if (changed.length !== 1) return null
  const f = changed[0]
  const abs = join(base, f.path)
  if (!existsSync(abs)) return null
  const buf = readFileSync(abs)
  if (buf.includes(0)) return null
  const text = buf.toString('utf8')
  if (Buffer.from(text, 'utf8').compare(buf) !== 0) return null
  return { path: f.path, content: text }
}
