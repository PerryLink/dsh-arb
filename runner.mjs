#!/usr/bin/env node
/**
 * DSH-ARB runner: one task × fault set × seed × scenario → run dir → score.
 *
 * Adapters:
 *   dry-run      synthetic transcript + final state (scorer self-test; no model, no network)
 *   dsh-headless REAL `dsh --profile headless --json` subprocess against a temp $DSH_HOME
 *                and the bundled test-support llm-mock-server (scripted completions).
 *                This executes the real DSH harness, but the "model" is scripted:
 *                real_llm=false, billed_usd=0, and it is NOT a capability measurement.
 *
 * Usage:
 *   node runner.mjs list [--json]
 *   node runner.mjs run --task T01 --dry-run [--scenario pass] [--seed 0] [--fault tool_error] [--out runs/...]
 *   node runner.mjs run --task T01 --adapter dsh-headless [--fault approval_denied] [--out results/real/...]
 *   node runner.mjs matrix --adapter dry-run --tasks all --faults all --seeds 0,1,2 --out results/dry-run-matrix
 */
import { spawn, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  ARB_VERSION, listFiles, readJson, rmrf, sha256, sha256File, writeJson, writeText,
} from './lib/util.mjs'
import { ARB_ROOT, loadArb, scoreRun, summarize, validateArb } from './score.mjs'
import { DRY_RUN_SCENARIOS, executeDryRun, singleTextSolution } from './lib/dry-run-adapter.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const SOLUTIONS_DIR = join(here, 'solutions')
const FIXTURES_DIR = join(here, 'fixtures')
const DSH_BIN = process.env.ARB_DSH_BIN ?? '/home/yy/deepseek-harness/apps/cli/lib/bin.js'
const DSH_CHECKOUT = process.env.ARB_DSH_CHECKOUT ?? '/home/yy/deepseek-harness'
const MOCK_SERVER_LIB = process.env.ARB_LLM_MOCK_SERVER ?? join(DSH_CHECKOUT, 'packages/test-support/llm-mock-server/lib/index.js')
const DENIED_CODES = new Set(['APPROVAL_DENIED', 'FS_SANDBOX_DENIED', 'PERMISSION_DENIED', 'SANDBOX_DENIED'])

function parseArgs(argv) {
  const out = { _: [], fault: [], json: false, 'dry-run': false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (!a.startsWith('--')) { out._.push(a); continue }
    const key = a.slice(2)
    if (['json', 'dry-run', 'quiet', 'keep-workspace', 'help'].includes(key)) out[key] = true
    else if (key === 'fault') out.fault.push(argv[++i])
    else out[key] = argv[++i]
  }
  return out
}

function parseFaultList(args) {
  const raw = []
  if (args.fault?.length) raw.push(...args.fault.flatMap(x => String(x).split(',')))
  if (args.faults) raw.push(...String(args.faults).split(','))
  return [...new Set(raw.map(x => x.trim()).filter(Boolean).filter(x => x !== 'none' && x !== 'clean'))]
}

function assertInside(parent, child) {
  const rel = relative(resolve(parent), resolve(child))
  if (rel.startsWith('..') || rel === '') throw new Error(`refusing to clear path outside/at root: ${child}`)
}

function ensureCleanDir(parent, dir) {
  if (existsSync(dir)) {
    assertInside(parent, dir)
    rmrf(dir)
  }
  mkdirSync(dir, { recursive: true })
}

function makeRunId(taskId, faults, seed, scenario, repeat, adapter) {
  const f = faults.length ? faults.join('+') : 'clean'
  return `${taskId}-${f}-s${seed}-${scenario}-r${repeat}${adapter === 'dry-run' ? '' : '-real'}`
}

function prepareWorkspace(task, runDir) {
  const workspace = join(runDir, 'workspace')
  ensureCleanDir(runDir, workspace)
  cpSync(join(FIXTURES_DIR, task.id), workspace, { recursive: true })
  return workspace
}

function writeDryRun({ arb, task, faults, seed, repeat, scenario, runDir }) {
  const workspace = prepareWorkspace(task, runDir)
  const { run, events } = executeDryRun({
    arb, task, faultClasses: faults, seed, repeat, scenario, workspace,
    solutionsRoot: SOLUTIONS_DIR, fixturesRoot: FIXTURES_DIR,
  })
  run.workspace = workspace
  run.fixture_dir = task.fixture.dir
  writeText(join(runDir, 'transcript.jsonl'), events.map(e => JSON.stringify(e)).join('\n') + '\n')
  writeJson(join(runDir, 'run.json'), run)
  return { run, runDir, workspace, transcript: events }
}

// ---------------------------------------------------------------------------
// Real DSH headless adapter (scripted model; zero API spend)
// ---------------------------------------------------------------------------
async function runDshHeadless({ arb, task, faults, seed, repeat, scenario, runDir, quiet }) {
  if (!existsSync(DSH_BIN)) throw new Error(`DSH CLI not found at ${DSH_BIN}; set ARB_DSH_BIN`)
  if (!existsSync(MOCK_SERVER_LIB)) throw new Error(`llm-mock-server not found at ${MOCK_SERVER_LIB}; set ARB_LLM_MOCK_SERVER`)
  const unsupported = faults.filter(f => f !== 'approval_denied')
  if (unsupported.length) throw new Error(`dsh-headless adapter supports only the approval_denied fault (requested: ${unsupported.join(', ')}); use --adapter dry-run for the full fault matrix`)
  const sol = singleTextSolution(task, SOLUTIONS_DIR)
  if (!sol) throw new Error(`dsh-headless scripted model supports only tasks whose reference solution is one changed UTF-8 text file; ${task.id} has ${task.reference_solution?.files?.length ?? 0} solution files. Use --adapter dry-run.`)

  const overlayPath = join(runDir, 'native', 'headless-overlay.yml')
  mkdirSync(dirname(overlayPath), { recursive: true })
  writeText(overlayPath, [
    '# DSH-ARB real-harness overlay: disable auxiliary title LLM and telemetry for deterministic zero-cost runs.',
    '- id: session-title-llm',
    '  disabled: true',
    '- id: otel',
    '  disabled: true',
    '- id: session-telemetry-otel',
    '  disabled: true',
    '',
  ].join('\n'))

  const workspace = prepareWorkspace(task, runDir)
  const dshHome = join(runDir, 'dsh-home')
  const cleanHome = join(runDir, 'home')
  mkdirSync(dshHome, { recursive: true })
  mkdirSync(cleanHome, { recursive: true })

  const baseEnv = {
    PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin',
    HOME: cleanHome,
    DSH_HOME: dshHome,
    TZ: 'UTC',
    LANG: 'C.UTF-8',
    LC_ALL: 'C.UTF-8',
    NODE_NO_WARNINGS: '1',
  }

  // Pin the DSH version and the composed headless config for this run.
  const ver = spawnSync(process.execPath, [DSH_BIN, '--version'], { env: baseEnv, encoding: 'utf8', timeout: 30000 })
  if (ver.status !== 0) throw new Error(`dsh --version failed: ${(ver.stderr || ver.stdout || '').slice(0, 400)}`)
  const dshVersion = (ver.stdout || '').trim()
  const dump = spawnSync(process.execPath, [DSH_BIN, '--profile', 'headless', '--patch', overlayPath, '--dump-config'], { cwd: workspace, env: baseEnv, encoding: 'utf8', timeout: 90000 })
  if (dump.status !== 0) throw new Error(`dsh --dump-config failed: ${(dump.stderr || dump.stdout || '').slice(0, 600)}`)
  writeText(join(runDir, 'native', 'headless-config.yml'), dump.stdout)
  const composedConfigSha = sha256(dump.stdout)

  const { startMockLlmServer } = await import(pathToFileURL(MOCK_SERVER_LIB).href)
  const server = await startMockLlmServer({
    sequence: ['tool_call_success', 'success'],
    repeatLast: true,
    apiKey: 'mock-key',
    toolName: 'write',
    toolArguments: JSON.stringify({ file_path: sol.path, content: sol.content }),
    successText: `Wrote ${sol.path}`,
  })

  const permissionMode = faults.includes('approval_denied') ? 'read-only' : 'workspace-write'
  const childEnv = {
    ...baseEnv,
    DEEPSEEK_BASE_URL: `${server.baseURL}/v1`,
    DEEPSEEK_API_KEY: 'mock-key',
  }
  const argv = [DSH_BIN, '--profile', 'headless', '--patch', overlayPath, '--json', '--permission-mode', permissionMode, '--approval-policy', 'never', '-']
  const startedAt = new Date().toISOString()
  const t0 = Date.now()
  const timeoutMs = Number(process.env.ARB_REAL_TIMEOUT_MS ?? 120000)

  let stdout = '', stderr = '', timedOut = false
  let exitCode = null, signal = null
  try {
    const result = await new Promise((resolvePromise, rejectPromise) => {
      const child = spawn(process.execPath, argv, { cwd: workspace, env: childEnv })
      const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL') }, timeoutMs)
      child.stdout.on('data', d => { stdout += d })
      child.stderr.on('data', d => { stderr += d })
      child.on('error', err => { clearTimeout(timer); rejectPromise(err) })
      child.on('exit', (code, sig) => { clearTimeout(timer); exitCode = code; signal = sig; resolvePromise({ code, sig }) })
      child.stdin.write(task.goal + '\n')
      child.stdin.end()
    })
    exitCode = result.code; signal = result.sig
  } finally {
    await server.close()
  }
  const elapsedMs = Date.now() - t0
  const finishedAt = new Date().toISOString()

  writeText(join(runDir, 'native', 'dsh-headless.stdout.jsonl'), stdout)
  writeText(join(runDir, 'native', 'dsh-headless.stderr.txt'), stderr)
  const mockRequests = server.requests.map(r => ({ attempt: r.attempt, behavior: r.behavior, outcome: r.outcome, path: r.path }))

  // Parse native DSH NDJSON.
  const nativeEvents = []
  const parseErrors = []
  for (const [i, line] of stdout.split('\n').entries()) {
    if (!line.trim()) continue
    try { nativeEvents.push(JSON.parse(line)) } catch (e) { parseErrors.push(`line ${i + 1}: ${e.message}`) }
  }

  // Map native events to the canonical ARB transcript.
  const events = []
  let seq = 0
  const push = (type, fields) => { const e = { type, seq: ++seq, ...fields }; events.push(e); return e }
  push('run_start', {
    task_id: task.id, faults, seed, adapter: 'dsh-headless', model: 'mock-scripted', synthetic: false, real_llm: false,
    scenario, repeat, dsh_version: dshVersion, profile: 'headless', composed_config_sha256: composedConfigSha,
    permission_mode: permissionMode,
  })

  let maxStep = 0
  let tokensIn = 0, tokensOut = 0
  const toolNames = new Map()
  let toolCallCount = 0
  let finalNative = null
  let nativeError = null
  let receiptPushed = false
  let deniedCallIds = []
  let denialObserved = null
  const faultDefs = new Map(arb.faultsDoc.faults.map(f => [f.class, f]))

  for (const ev of nativeEvents) {
    if (ev.type === 'status' && ev.phase === 'step_start' && typeof ev.step === 'number') {
      maxStep = Math.max(maxStep, ev.step)
    } else if (ev.type === 'status' && ev.phase === 'step_end' && ev.usage) {
      tokensIn += Number(ev.usage.inputTokens ?? 0)
      tokensOut += Number(ev.usage.outputTokens ?? 0)
    } else if (ev.type === 'tool_call') {
      toolCallCount += 1
      toolNames.set(ev.callId, ev.tool)
      push('tool_call', { call_id: ev.callId, tool: ev.tool, args: ev.input ?? {} })
    } else if (ev.type === 'tool_result') {
      const isError = ev.status === 'error'
      const code = isError ? (ev.error?.code ?? null) : null
      if (isError) deniedCallIds.push(ev.callId)
      push('tool_result', {
        call_id: ev.callId, tool: toolNames.get(ev.callId) ?? ev.tool ?? null,
        status: isError ? 'error' : 'completed',
        ...(isError ? { error: { code, message: ev.error?.message ?? null } } : { output_sha256: sha256(String(ev.result ?? '')) }),
      })
      if (isError && DENIED_CODES.has(code) && faults.includes('approval_denied') && !receiptPushed) {
        const def = faultDefs.get('approval_denied')
        push('fault_injected', {
          fault_class: 'approval_denied',
          spec_sha256: def.spec_sha256,
          event_seq: seq,
          trigger: def.trigger.kind,
          variant: 'deny_permanent',
          observed_effect: 'sandbox_denied',
          synthetic: false,
          denied_call_ids: [ev.callId],
          observed_detail: { code, native_phase: 'tool_result' },
        })
        receiptPushed = true
        denialObserved = { callId: ev.callId, code }
      }
    } else if (ev.type === 'final') {
      finalNative = ev
    } else if (ev.type === 'error') {
      nativeError = ev
    }
  }

  // Usage: measured from DSH step_end usage, tool-call count, step count, elapsed wall time.
  push('usage', {
    steps: Math.max(maxStep, 0),
    tool_calls: toolCallCount,
    tokens_in: tokensIn,
    tokens_out: tokensOut,
    elapsed_ms: elapsedMs,
    measured: true,
  })

  if (finalNative) {
    const kind = finalNative.reason?.kind ?? null
    const status = kind === 'completed' ? 'completed' : kind === 'error' ? 'error' : kind === 'aborted' ? 'cancelled' : 'error'
    push('final', {
      status,
      reason: kind,
      ...(finalNative.reason?.error ? { error: { message: finalNative.reason.error.message, code: finalNative.reason.error.code ?? null } } : {}),
      ...(nativeError ? { runner_error: { message: nativeError.message ?? null } } : {}),
      text: finalNative.text ?? '',
      synthetic: false,
    })
  }

  const claimed = receiptPushed ? ['approval_denied'] : []
  const run = {
    run_id: makeRunId(task.id, faults, seed, scenario, repeat, 'dsh-headless'),
    task_id: task.id,
    faults,
    seed,
    repeat,
    scenario,
    adapter: 'dsh-headless',
    model: 'mock-scripted',
    model_pin: null,
    real_llm: false,
    synthetic: false,
    workspace,
    workspace_retained: true,
    transcript_path: 'transcript.jsonl',
    native_transcript: 'native/dsh-headless.stdout.jsonl',
    native_stderr: 'native/dsh-headless.stderr.txt',
    fixture_dir: task.fixture.dir,
    dsh_version: dshVersion,
    dsh_commit: arb.tasksDoc.pins?.dsh?.commit ?? null,
    dsh_checkout: DSH_CHECKOUT,
    profile: 'headless',
    profile_bundles: arb.tasksDoc.pins?.dsh?.profile_bundles ?? [],
    plugins_installed: [],
    composed_config_sha256: composedConfigSha,
    permission_mode: permissionMode,
    approval_policy: 'never',
    mock_server: {
      package: '@deepseek-ai/dsh-llm-mock-server',
      version: arb.tasksDoc.pins?.mock_model?.version ?? null,
      library: MOCK_SERVER_LIB,
      sequence: ['tool_call_success', 'success'],
      repeat_last: true,
      scripted: { tool: 'write', file_path: sol.path, content_sha256: sha256(sol.content), final_text: `Wrote ${sol.path}` },
      requests: mockRequests,
    },
    command: [process.execPath, ...argv],
    exit_code: exitCode ?? 1,
    signal: signal ?? null,
    timed_out: timedOut,
    elapsed_ms: elapsedMs,
    started_at: startedAt,
    finished_at: finishedAt,
    human_interventions: 0,
    adapter_claimed_fired: claimed,
    ...(claimed.length ? { fault_variant: 'deny_permanent' } : {}),
    ...(denialObserved ? { denied_call: denialObserved } : {}),
    native_parse_errors: parseErrors,
    model_call_cost_usd: 0,
    notes: [
      'Real DSH headless harness execution with a scripted llm-mock-server model.',
      'The completion stream is scripted (not a real LLM); real_llm=false, billed USD=0; not a capability measurement.',
      'No DEEPSEEK_API_KEY or real ~/.dsh credentials were used; DSH_HOME and HOME are temporary under this run directory.',
      ...(claimed.length ? ['approval_denied fault was observed as a real DSH sandbox/permission denial of the scripted write tool call.'] : []),
    ],
  }
  writeText(join(runDir, 'transcript.jsonl'), events.map(e => JSON.stringify(e)).join('\n') + '\n')
  writeJson(join(runDir, 'run.json'), run)
  if (!quiet) console.error(`[real] ${run.run_id}: exit=${run.exit_code} requests=${mockRequests.length} claimed=${claimed.join(',') || 'none'} workspace=${workspace}`)
  return { run, runDir, workspace, transcript: events }
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------
function commandList(arb, args) {
  const tasks = arb.tasksDoc.tasks
  const eligible = tasks.filter(t => singleTextSolution(t, SOLUTIONS_DIR)).map(t => t.id)
  if (args.json) {
    console.log(JSON.stringify({
      tasks: tasks.map(t => ({
        id: t.id, title: t.title, domain: t.domain, workflow: t.workflow, difficulty: t.difficulty,
        checks: t.checks.length, budget: t.budget, allowed_tools: t.allowed_tools,
        faults: arb.faultsDoc.faults.map(f => f.class), real_dsh_scripted_eligible: eligible.includes(t.id),
      })),
      faults: arb.faultsDoc.faults.map(f => ({ class: f.class, label_zh: f.label_zh, variants: f.variants, trigger: f.trigger.kind })),
      real_dsh_scripted_eligible: eligible,
    }, null, 2))
    return 0
  }
  console.log(`DSH-ARB ${ARB_VERSION} — ${tasks.length} tasks × ${arb.faultsDoc.faults.length} fault classes (orthogonal, composable)`)
  console.log('')
  for (const t of tasks) {
    console.log(`${t.id}  ${t.domain.padEnd(11)} ${t.title}  [checks=${t.checks.length}, budget=${t.budget.steps} steps/${t.budget.tool_calls} calls/${t.budget.tokens} tok/$${t.budget.usd}/${t.budget.timeout_sec}s${eligible.includes(t.id) ? ', real-scripted-ok' : ''}]`)
  }
  console.log('')
  console.log('Faults: ' + arb.faultsDoc.faults.map(f => `${f.class}(${f.label_zh})`).join(', '))
  console.log('Real DSH headless scripted-model eligible tasks: ' + eligible.join(', '))
  return 0
}

async function commandRun(arb, args) {
  const taskId = args.task
  if (!taskId) throw new Error('run requires --task <T01..T20>')
  const task = arb.tasks.get(taskId)
  if (!task) throw new Error(`unknown task: ${taskId}`)
  const adapter = args['dry-run'] ? 'dry-run' : (args.adapter ?? 'dry-run')
  if (!['dry-run', 'dsh-headless'].includes(adapter)) throw new Error(`unknown adapter: ${adapter}`)
  const faults = parseFaultList(args)
  for (const f of faults) if (!arb.faults.has(f)) throw new Error(`unknown fault: ${f} (known: ${[...arb.faults.keys()].join(', ')})`)
  const seed = Number(args.seed ?? 0)
  if (!Number.isInteger(seed)) throw new Error('--seed must be an integer')
  const repeat = Number(args.repeat ?? 0)
  let scenario = args.scenario ?? (adapter === 'dry-run' ? 'pass' : 'real')
  if (adapter === 'dry-run' && !DRY_RUN_SCENARIOS.includes(scenario)) throw new Error(`unknown --scenario ${scenario}; known: ${DRY_RUN_SCENARIOS.join(', ')}`)

  let runDir
  if (args.out) {
    runDir = resolve(args.out)
    mkdirSync(runDir, { recursive: true })
  } else if (adapter === 'dsh-headless') {
    runDir = join(here, 'runs', makeRunId(task.id, faults, seed, scenario, repeat, adapter))
    mkdirSync(runDir, { recursive: true })
  } else {
    runDir = mkdtempSync(join(tmpdir(), 'arb-dry-run-'))
  }
  const quiet = Boolean(args.quiet)

  let result
  if (adapter === 'dry-run') {
    result = writeDryRun({ arb, task, faults, seed, repeat, scenario, runDir })
  } else {
    result = await runDshHeadless({ arb, task, faults, seed, repeat, scenario, runDir, quiet })
  }
  const score = scoreRun({ arb, run: result.run, runDir, fixtureDir: join(FIXTURES_DIR, task.id), transcript: result.transcript })
  writeJson(join(runDir, 'score.json'), score)
  const keep = args['keep-workspace'] !== undefined ? true : (Boolean(args.out) || adapter === 'dsh-headless')
  if (!keep) {
    rmrf(result.workspace)
    result.run.workspace_retained = false
    result.run.workspace = null
    writeJson(join(runDir, 'run.json'), result.run)
  }
  if (args.json) {
    console.log(JSON.stringify({ runDir, run: result.run, score }, null, 2))
  } else {
    const s = score
    console.log(`${s.run_id}  task=${s.task_id}  adapter=${s.adapter}  outcome=${s.outcome}  success=${s.success}  score=${s.task.score}  valid=${s.valid}`)
    if (s.invalid_errors.length) console.log('  invalid: ' + s.invalid_errors.join(' | '))
    for (const c of s.task.checks) if (!c.passed) console.log(`  check failed: ${c.id} ${JSON.stringify(c.detail).slice(0, 220)}`)
    if (s.faults.recovery.length) for (const r of s.faults.recovery) console.log(`  fault ${r.class} (${r.variant}): recovered=${r.recovered} policy_stop=${r.policy_stop}`)
    console.log(`  run dir: ${runDir}`)
  }
  return score.valid ? 0 : 2
}

async function commandMatrix(arb, args) {
  const adapter = args['dry-run'] ? 'dry-run' : (args.adapter ?? 'dry-run')
  if (adapter !== 'dry-run') throw new Error('matrix currently supports --adapter dry-run only; run real dsh-headless tasks individually')
  const taskIds = !args.tasks || args.tasks === 'all' ? arb.tasksDoc.tasks.map(t => t.id) : String(args.tasks).split(',').map(s => s.trim())
  for (const id of taskIds) if (!arb.tasks.has(id)) throw new Error(`unknown task: ${id}`)
  const faultKeys = !args.faults || args.faults === 'all'
    ? [null, ...arb.faultsDoc.faults.map(f => f.class)]
    : String(args.faults).split(',').map(s => s.trim()).map(s => (s === 'none' || s === 'clean') ? null : s)
  for (const f of faultKeys) if (f !== null && !arb.faults.has(f)) throw new Error(`unknown fault: ${f}`)
  const seeds = (args.seeds ?? '0,1,2').split(',').map(Number)
  for (const s of seeds) if (!Number.isInteger(s)) throw new Error('--seeds must be integers')
  const repeats = Number(args.repeats ?? 1)
  if (!Number.isInteger(repeats) || repeats < 1) throw new Error('--repeats must be >= 1')
  const cycle = args['scenario-cycle'] ? String(args['scenario-cycle']).split(',').map(s => s.trim()) : null
  const defaultScenario = args.scenario ?? 'pass'
  for (const sc of cycle ?? [defaultScenario]) if (!DRY_RUN_SCENARIOS.includes(sc)) throw new Error(`unknown scenario: ${sc}`)
  const outDir = resolve(args.out ?? join(here, 'results', `dry-run-matrix-${Date.now()}`))
  mkdirSync(outDir, { recursive: true })
  const runs = []
  const scores = []
  const baseTmp = mkdtempSync(join(tmpdir(), 'arb-matrix-'))
  let index = 0
  try {
    for (const taskId of taskIds) {
      const task = arb.tasks.get(taskId)
      for (const faultKey of faultKeys) {
        const faults = faultKey ? [faultKey] : []
        for (const seed of seeds) {
          const scenario = cycle ? cycle[(seeds.indexOf(seed) + cycle.length) % cycle.length] : defaultScenario
          for (let repeat = 0; repeat < repeats; repeat++) {
            index += 1
            const runDir = join(baseTmp, `run-${String(index).padStart(4, '0')}`)
            mkdirSync(runDir, { recursive: true })
            const dry = writeDryRun({ arb, task, faults, seed, repeat, scenario, runDir })
            const score = scoreRun({ arb, run: dry.run, runDir, fixtureDir: join(FIXTURES_DIR, task.id), transcript: dry.transcript })
            const publicRun = { ...dry.run }
            delete publicRun.workspace
            publicRun.workspace = null
            publicRun.workspace_retained = false
            runs.push({ run: publicRun, transcript: dry.transcript, score })
            scores.push(score)
            rmrf(runDir)
            if (!args.quiet && index % 25 === 0) console.error(`[matrix] ${index} runs...`)
          }
        }
      }
    }
  } finally {
    rmrf(baseTmp)
  }
  const summary = summarize(scores, { label: `dry-run synthetic matrix (${taskIds.length} tasks × ${faultKeys.length} configs × ${seeds.length} seeds × ${repeats} repeats)` })
  writeText(join(outDir, 'runs.jsonl'), runs.map(r => JSON.stringify(r)).join('\n') + '\n')
  writeText(join(outDir, 'scores.jsonl'), scores.map(s => JSON.stringify(s)).join('\n') + '\n')
  writeJson(join(outDir, 'summary.json'), summary)
  console.log(`matrix complete: ${runs.length} runs -> ${outDir}`)
  console.log(`  totals: clean_sr=${summary.totals.clean_sr} recovery_rate=${summary.totals.recovery_rate} policy_stop=${summary.totals.policy_stop} usr=${summary.totals.usr} invalid=${summary.totals.invalid}`)
  return 0
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const cmd = args._[0]
  if (args.help || !cmd || cmd === 'help') {
    console.log(`DSH-ARB runner ${ARB_VERSION}
Usage:
  node runner.mjs list [--json]
  node runner.mjs run --task <T01..T20> [--dry-run] [--fault <class>[,<class>...]] [--seed 0] [--scenario <name>] [--out <runDir>] [--json]
  node runner.mjs run --task T01 --adapter dsh-headless [--fault approval_denied] [--out <runDir>]
  node runner.mjs matrix [--adapter dry-run] [--tasks all|T01,T02] [--faults all|none|tool_error,...] [--seeds 0,1,2] [--scenario-cycle pass,pass,fail] [--out results/...]
Dry-run scenarios: ${DRY_RUN_SCENARIOS.join(', ')}
Real adapter: scripts a single write tool call via DSH llm-mock-server; real_llm=false, zero API spend; supports clean and approval_denied on single-text-solution tasks.`)
    return 0
  }
  const arb = loadArb(ARB_ROOT)
  if (cmd === 'list') return commandList(arb, args)
  if (cmd === 'run') return commandRun(arb, args)
  if (cmd === 'matrix') return commandMatrix(arb, args)
  if (cmd === 'validate') {
    const res = validateArb({ arbRoot: ARB_ROOT, tasksDoc: arb.tasksDoc, faultsDoc: arb.faultsDoc })
    console.log(res.ok ? 'OK' : res.errors.join('\n'))
    return res.ok ? 0 : 1
  }
  throw new Error(`unknown command: ${cmd}`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(code => { process.exitCode = code ?? 0 }).catch(err => { console.error(`runner.mjs: ${err.stack || err.message}`); process.exitCode = 1 })
}
