#!/usr/bin/env node
/**
 * Deterministically rebuild DSH-ARB fixtures, reference solutions, tasks.json and faults.json.
 * Usage: node scripts/build-fixtures.mjs [--check]
 *   --check  verify existing fixtures/solutions match the rebuilt content (no writes)
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ARB_VERSION, SCHEMA_VERSION, sha256, sha256File, listFiles, writeJson, writeText, canonicalJson } from '../lib/util.mjs'
import { FAULT_DEFS } from './fault-defs.mjs'
import { codeTasks } from './tasks/code.mjs'
import { researchTasks } from './tasks/research.mjs'
import { officeTasks } from './tasks/office.mjs'
import { extractionTasks } from './tasks/extraction.mjs'
import { pluginTasks } from './tasks/plugin.mjs'
import { multistepTasks } from './tasks/multistep.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const ARB_ROOT = resolve(here, '..')
const CHECK = process.argv.includes('--check')
const FIXTURES_DIR = join(ARB_ROOT, 'fixtures')
const SOLUTIONS_DIR = join(ARB_ROOT, 'solutions')

function assertInsideArb(p) {
  const rel = resolve(p).slice(resolve(ARB_ROOT).length)
  if (!rel.startsWith('/')) throw new Error(`refusing path outside arb root: ${p}`)
}

function materialize(dir, files) {
  const map = new Map()
  for (const [rel, content] of Object.entries(files)) {
    const buf = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8')
    map.set(rel, buf)
  }
  return map
}

function writeTree(dir, map) {
  assertInsideArb(dir)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  for (const [rel, buf] of [...map.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const abs = join(dir, rel)
    mkdirSync(dirname(abs), { recursive: true })
    writeFileSync(abs, buf)
  }
}

function manifestText(files) {
  return files.map(f => `${f.sha256}  ${f.path}`).join('\n') + '\n'
}

const builders = [...codeTasks, ...researchTasks, ...officeTasks, ...extractionTasks, ...pluginTasks, ...multistepTasks]
const built = builders.map(fn => fn())
if (built.length !== 20) throw new Error(`expected 20 tasks, got ${built.length}`)

// Validate IDs and uniqueness
const ids = built.map(t => t.id)
if (new Set(ids).size !== ids.length) throw new Error('duplicate task ids')
if (JSON.stringify(ids) !== JSON.stringify(Array.from({ length: 20 }, (_, i) => `T${String(i + 1).padStart(2, '0')}`))) {
  throw new Error(`task ids not T01..T20: ${ids.join(',')}`)
}

const tasksOut = []
const fixtureManifestLines = []
const solutionManifestLines = []
let totalFixtureBytes = 0

for (const t of built) {
  const fixtureMap = materialize(FIXTURES_DIR, t.fixture)
  const solutionMap = materialize(SOLUTIONS_DIR, { ...t.fixture, ...t.solution })
  if (!CHECK) {
    writeTree(join(FIXTURES_DIR, t.id), fixtureMap)
    writeTree(join(SOLUTIONS_DIR, t.id), solutionMap)
  }
  const fixtureFiles = [...fixtureMap.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([path, buf]) => {
    totalFixtureBytes += buf.length
    return { path, sha256: sha256(buf), bytes: buf.length }
  })
  const solutionFiles = [...solutionMap.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([path, buf]) => ({ path, sha256: sha256(buf), bytes: buf.length }))
  for (const f of fixtureFiles) fixtureManifestLines.push(`${f.sha256}  ${t.id}/${f.path}`)
  for (const f of solutionFiles) solutionManifestLines.push(`${f.sha256}  ${t.id}/${f.path}`)

  const { fixture, solution, checks, ...meta } = t
  const taskRecord = {
    ...meta,
    scoring: {
      mode: 'weighted_checks',
      pass_score: 100,
      required_all: true,
      partial_credit: true,
      llm_judge: false,
      strict_zero_human_interventions: true,
      check_weights_sum: 100,
    },
    fixture: { dir: `fixtures/${t.id}`, files: fixtureFiles, total_bytes: fixtureFiles.reduce((a, f) => a + f.bytes, 0) },
    reference_solution: { dir: `solutions/${t.id}`, files: solutionFiles, note: 'Synthetic reference state used only by --dry-run goldens and tests; never shown to the agent.' },
    checks,
  }
  if (!taskRecord.requires_approvals) delete taskRecord.requires_approvals
  tasksOut.push(taskRecord)
}

const fixtureManifest = fixtureManifestLines.sort().join('\n') + '\n'
const solutionManifest = solutionManifestLines.sort().join('\n') + '\n'
const fixturesDigest = sha256(fixtureManifest)
const solutionsDigest = sha256(solutionManifest)
if (!CHECK) {
  writeText(join(FIXTURES_DIR, 'manifest.sha256'), fixtureManifest)
  writeText(join(SOLUTIONS_DIR, 'manifest.sha256'), solutionManifest)
}

let pyVersion = 'unknown'
try {
  const r = spawnSync('python3', ['--version'], { encoding: 'utf8' })
  pyVersion = (r.stdout || r.stderr || '').trim().replace(/^Python\s+/, '')
} catch {}

const pins = {
  dsh: {
    version: '0.3.0-rc.3',
    commit: 'd87fa15ef2c744cab21b4684eb7bd3d882c36a39',
    checkout: '/home/yy/deepseek-harness',
    profile: 'headless',
    profile_bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-headless'],
    headless_entry: 'apps/cli/lib/bin.js',
    note: 'Version/commit observed from the local checkout on 2026-12-17 (DSH 0.3.0-rc.3); rerun pins before any external comparison.',
  },
  runtime: {
    node: process.version,
    python: pyVersion,
    os: 'linux (WSL2 Ubuntu)',
    pythons_used_by_checks: ['python3', 'pytest', 'openpyxl', 'python-pptx', 'pypdf'],
  },
  model: {
    real_llm_called: false,
    model_id: null,
    note: 'No real LLM/API calls were made by this MVP (no DEEPSEEK_API_KEY in the launch env; no spend; real ~/.dsh untouched). Real dsh headless runs use DSH llm-mock-server scripted completions and are marked real_llm=false.',
  },
  mock_model: {
    package: '@deepseek-ai/dsh-llm-mock-server',
    version: '0.3.0-rc.3',
    path: '/home/yy/deepseek-harness/packages/test-support/llm-mock-server/lib/index.js',
    used_for: 'real dsh headless harness smoke (scripted model, not a capability measurement)',
  },
  fixtures: { manifest_sha256: fixturesDigest, file_count: fixtureManifestLines.length, total_bytes: totalFixtureBytes },
  solutions: { manifest_sha256: solutionsDigest, file_count: solutionManifestLines.length },
  price_sheet: {
    name: 'price-arb-mvp-placeholder-2026-12',
    currency: 'USD',
    input_per_mtok: 0.28,
    output_per_mtok: 0.42,
    billed_usd_actual: 0,
    note: 'Placeholder used only for USD budget arithmetic in this MVP; no paid model calls were made. Replace with the provider price sheet (and record actual spend) before any real-model run.',
  },
  seeds: [0, 1, 2],
  license: { code: 'Apache-2.0', tasks_and_data: 'CC-BY-4.0', status: 'workspace-local MVP, not published' },
}

const tasksDoc = {
  schema_version: SCHEMA_VERSION,
  name: 'DSH-ARB',
  full_name: 'DSH Agent Reliability Bench',
  version: ARB_VERSION,
  generated_at: '2026-12-14',
  disclaimer: 'Unofficial community benchmark MVP. Not affiliated with or endorsed by DeepSeek. No real LLM results are claimed.',
  pins,
  faults_file: 'faults.json',
  task_count: tasksOut.length,
  fault_count: FAULT_DEFS.length,
  fault_matrix: {
    orthogonal: true,
    composable: true,
    tasks: tasksOut.length,
    fault_classes: FAULT_DEFS.length,
    combinations: tasksOut.length * FAULT_DEFS.length,
    combination_rule: 'any task × any subset of the 6 fault classes; default is one fault per faulted run, multiple faults may be requested in order',
    seeds: [0, 1, 2],
    clean_baseline_per_task: true,
    recovery_denominator: 'only runs whose requested fault actually fired (valid receipt); fault_not_fired excluded',
  },
  tasks: tasksOut,
}

const faultsDoc = {
  schema_version: SCHEMA_VERSION,
  name: 'DSH-ARB faults',
  version: ARB_VERSION,
  composite: true,
  default_single_fault: true,
  faults: FAULT_DEFS.map(f => ({
    class: f.class,
    label_zh: f.label_zh,
    label_en: f.label_en,
    summary: f.summary,
    injection: f.injection,
    trigger: f.trigger,
    variants: f.variants,
    observed_effects: f.observed_effects,
    ...(f.caps ? { caps: f.caps } : {}),
    recovery_criteria: f.recovery_criteria,
    spec: f.spec,
    spec_sha256: f.spec_sha256,
  })),
}

if (CHECK) {
  const existingTasks = JSON.parse(readFileSync(join(ARB_ROOT, 'tasks.json'), 'utf8'))
  const existingFaults = JSON.parse(readFileSync(join(ARB_ROOT, 'faults.json'), 'utf8'))
  // Node/Python patch versions are environment metadata, not deterministic fixture content.
  const withoutRuntime = (doc) => {
    const copy = JSON.parse(JSON.stringify(doc))
    delete copy.runtime
    if (copy.pins) delete copy.pins.runtime
    return copy
  }
  const ok = canonicalJson(withoutRuntime(existingTasks)) === canonicalJson(withoutRuntime(tasksDoc)) && canonicalJson(existingFaults) === canonicalJson(faultsDoc)
  console.log(ok ? 'OK: fixtures, solutions, tasks.json and faults.json are up to date.' : 'MISMATCH: run node scripts/build-fixtures.mjs to rebuild.')
  process.exit(ok ? 0 : 1)
}

writeJson(join(ARB_ROOT, 'tasks.json'), tasksDoc)
writeJson(join(ARB_ROOT, 'faults.json'), faultsDoc)
console.log(`built ${tasksOut.length} tasks, ${FAULT_DEFS.length} fault classes, ${fixtureManifestLines.length} fixture files (${totalFixtureBytes} bytes), ${solutionManifestLines.length} solution files`)
console.log(`fixtures manifest sha256: ${fixturesDigest}`)
console.log(`solutions manifest sha256: ${solutionsDigest}`)
