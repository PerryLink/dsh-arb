/** Test helpers for DSH-ARB. */
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadArb, scoreRun } from '../score.mjs'
import { executeDryRun } from '../lib/dry-run-adapter.mjs'

export const ARB_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
export const FIXTURES_DIR = join(ARB_ROOT, 'fixtures')
export const SOLUTIONS_DIR = join(ARB_ROOT, 'solutions')
export const REAL_DIR = join(ARB_ROOT, 'results', 'real')
export const arb = loadArb(ARB_ROOT)

/** Run a dry-run scenario in a throwaway workspace and score it. Caller should call cleanup(). */
export function dryScore({
  taskId, faults = [], seed = 0, scenario = 'pass', repeat = 0,
  mutateWorkspace, mutateRun, mutateEvents, keep = false,
}) {
  const task = arb.tasks.get(taskId)
  if (!task) throw new Error(`unknown task ${taskId}`)
  const runDir = mkdtempSync(join(tmpdir(), 'arb-test-'))
  const workspace = join(runDir, 'workspace')
  cpSync(join(FIXTURES_DIR, taskId), workspace, { recursive: true })
  const { run, events } = executeDryRun({
    arb, task, faultClasses: faults, seed, repeat, scenario, workspace,
    solutionsRoot: SOLUTIONS_DIR, fixturesRoot: FIXTURES_DIR,
  })
  let finalRun = { ...run, workspace, fixture_dir: task.fixture.dir }
  let finalEvents = events
  if (mutateWorkspace) mutateWorkspace(workspace, task)
  if (mutateRun) finalRun = mutateRun(finalRun) ?? finalRun
  if (mutateEvents) finalEvents = mutateEvents(finalEvents, finalRun) ?? finalEvents
  const score = scoreRun({ arb, run: finalRun, workspace, runDir, fixtureDir: join(FIXTURES_DIR, taskId), transcript: finalEvents })
  return {
    score,
    run: finalRun,
    events: finalEvents,
    runDir,
    workspace,
    cleanup() { if (!keep) rmSync(runDir, { recursive: true, force: true }) },
  }
}

/** Re-number event seq contiguously and remap fault receipt/restart references. */
export function renumberEvents(events) {
  const mapping = new Map()
  events.forEach((e, i) => mapping.set(e.seq, i + 1))
  return events.map((e, i) => {
    const out = { ...e, seq: i + 1 }
    if (out.type === 'fault_injected' && mapping.has(e.event_seq)) out.event_seq = mapping.get(e.event_seq)
    if (out.type === 'restart' && mapping.has(e.trigger_seq)) out.trigger_seq = mapping.get(e.trigger_seq)
    return out
  })
}

export function writeRunFiles(dir, run, events) {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'run.json'), JSON.stringify(run, null, 2) + '\n')
  writeFileSync(join(dir, 'transcript.jsonl'), events.map(e => JSON.stringify(e)).join('\n') + '\n')
}

export function readJsonFile(path) {
  return JSON.parse(readFileSync(path, 'utf8'))
}
