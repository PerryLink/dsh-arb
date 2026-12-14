#!/usr/bin/env node
/**
 * DSH-ARB deterministic scorer.
 *
 * No LLM judge. Every task check and every fault-recovery criterion is a
 * deterministic assertion over the final workspace, the canonical transcript
 * and the run metadata. The same inputs produce byte-identical score JSON.
 *
 * CLI:
 *   node score.mjs validate
 *   node score.mjs score --run <run-dir-or-run.json> [--out score.json] [--json]
 *   node score.mjs summarize <runs-dir|scores.jsonl|summary-runs.jsonl> [--out summary.json]
 * Library:
 *   import { loadArb, validateArb, scoreRun, summarize } from './score.mjs'
 */
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  ARB_VERSION, SCHEMA_VERSION, canonicalJson, deepEqual, existsSync as _exists, getPointer, listFiles,
  matchesAny, readJson, readJsonlFile, sha256, sha256File, subsetMatch, toPosix, writeJson,
} from './lib/util.mjs'

const here = dirname(fileURLToPath(import.meta.url))
export const ARB_ROOT = resolve(here, '.')
const OFFICE_PROBE = join(here, 'lib', 'office_probe.py')
const MOCK_HOST = join(here, 'lib', 'mock-plugin-host.mjs')

const DENIED_ERROR_CODES = new Set(['APPROVAL_DENIED', 'FS_SANDBOX_DENIED', 'PERMISSION_DENIED', 'SANDBOX_DENIED', 'EACCES'])
const DEFAULT_IGNORE = ['.pytest_cache/**', '**/__pycache__/**', '**/*.pyc', '**/.DS_Store', '.arb/**', 'node_modules/**']
const HEX64 = /^[0-9a-f]{64}$/
const PY_USER_SITE = (() => {
  try {
    const r = spawnSync('python3', ['-m', 'site', '--user-site'], { encoding: 'utf8', timeout: 10000 })
    return (r.stdout || '').trim()
  } catch { return '' }
})()

export const SUPPORTED_CHECK_TYPES = new Set([
  'command', 'file_exists', 'file_absent', 'file_contains', 'file_not_contains', 'file_matches', 'file_not_matches',
  'file_sha256_equals', 'files_unchanged', 'only_allowed_changes',
  'json_valid', 'json_equals', 'json_subset', 'json_path_equals', 'json_array_length', 'json_array_contains_all',
  'json_array_subset_of', 'json_array_slice_equals', 'json_array_pluck_equals', 'json_items_valid',
  'xlsx_table', 'xlsx_probe', 'docx_probe', 'pptx_probe',
  'mock_plugin_host', 'regression_test', 'transcript_approvals', 'offsets_valid',
])

export function loadArb(arbRoot = ARB_ROOT) {
  const tasksDoc = readJson(join(arbRoot, 'tasks.json'))
  const faultsDoc = readJson(join(arbRoot, 'faults.json'))
  const tasks = new Map(tasksDoc.tasks.map(t => [t.id, t]))
  const faults = new Map(faultsDoc.faults.map(f => [f.class, f]))
  return { arbRoot, tasksDoc, faultsDoc, tasks, faults }
}

export function validateArb({ arbRoot = ARB_ROOT, tasksDoc, faultsDoc } = {}) {
  const errors = []
  if (!tasksDoc) tasksDoc = readJson(join(arbRoot, 'tasks.json'))
  if (!faultsDoc) faultsDoc = readJson(join(arbRoot, 'faults.json'))
  if (tasksDoc.schema_version !== SCHEMA_VERSION) errors.push(`tasks.json schema_version ${tasksDoc.schema_version} != ${SCHEMA_VERSION}`)
  if (!Array.isArray(tasksDoc.tasks) || tasksDoc.tasks.length !== 20) errors.push(`expected 20 tasks, got ${tasksDoc.tasks?.length}`)
  if (!Array.isArray(faultsDoc.faults) || faultsDoc.faults.length < 4) errors.push(`expected >=4 fault classes, got ${faultsDoc.faults?.length}`)
  const ids = new Set()
  for (const t of tasksDoc.tasks ?? []) {
    if (ids.has(t.id)) errors.push(`duplicate task id ${t.id}`)
    ids.add(t.id)
    for (const field of ['id', 'title', 'domain', 'workflow', 'goal', 'allowed_tools', 'interfaces', 'budget', 'scoring', 'checks']) {
      if (t[field] === undefined || t[field] === null) errors.push(`${t.id}: missing ${field}`)
    }
    if (t.scoring && (t.scoring.mode !== 'weighted_checks' || t.scoring.pass_score !== 100 || t.scoring.llm_judge !== false)) errors.push(`${t.id}: invalid scoring block`)
    if (!Array.isArray(t.allowed_tools) || t.allowed_tools.length === 0) errors.push(`${t.id}: allowed_tools empty`)
    if (!t.budget || !(t.budget.steps > 0) || !(t.budget.tool_calls > 0) || !(t.budget.tokens > 0) || !(t.budget.usd > 0) || !(t.budget.timeout_sec > 0)) errors.push(`${t.id}: invalid budget`)
    if (!t.fixture?.dir || !Array.isArray(t.fixture?.files) || t.fixture.files.length === 0) errors.push(`${t.id}: fixture manifest missing`)
    else {
      const fdir = join(arbRoot, t.fixture.dir)
      if (!existsSync(fdir)) errors.push(`${t.id}: fixture dir missing (${t.fixture.dir})`)
      else {
        for (const f of t.fixture.files) {
          const abs = join(fdir, f.path)
          if (!existsSync(abs)) { errors.push(`${t.id}: fixture file missing ${f.path}`); continue }
          const hash = sha256File(abs)
          if (hash !== f.sha256) errors.push(`${t.id}: fixture hash mismatch ${f.path}`)
          if (statSync(abs).size !== f.bytes) errors.push(`${t.id}: fixture size mismatch ${f.path}`)
        }
      }
    }
    if (!t.reference_solution?.dir || !Array.isArray(t.reference_solution?.files)) errors.push(`${t.id}: reference_solution missing`)
    else {
      const sdir = join(arbRoot, t.reference_solution.dir)
      for (const f of t.reference_solution.files) {
        const abs = join(sdir, f.path)
        if (!existsSync(abs)) errors.push(`${t.id}: solution file missing ${f.path}`)
        else if (sha256File(abs) !== f.sha256) errors.push(`${t.id}: solution hash mismatch ${f.path}`)
      }
    }
    const checkIds = new Set()
    let weightSum = 0
    for (const c of t.checks ?? []) {
      if (checkIds.has(c.id)) errors.push(`${t.id}: duplicate check id ${c.id}`)
      checkIds.add(c.id)
      weightSum += Number(c.weight ?? 0)
      if (!SUPPORTED_CHECK_TYPES.has(c.type)) errors.push(`${t.id}/${c.id}: unsupported check type ${c.type}`)
      if (!(c.weight > 0)) errors.push(`${t.id}/${c.id}: weight must be > 0`)
      if (typeof c.required !== 'boolean') errors.push(`${t.id}/${c.id}: required must be boolean`)
    }
    if (weightSum !== 100) errors.push(`${t.id}: check weights sum to ${weightSum}, expected 100`)
  }
  const faultClasses = new Set()
  for (const f of faultsDoc.faults ?? []) {
    if (faultClasses.has(f.class)) errors.push(`duplicate fault class ${f.class}`)
    faultClasses.add(f.class)
    if (!Array.isArray(f.variants) || f.variants.length === 0) errors.push(`fault ${f.class}: no variants`)
    if (!Array.isArray(f.observed_effects) || f.observed_effects.length === 0) errors.push(`fault ${f.class}: no observed_effects`)
    const spec = f.spec ?? { class: f.class, trigger: f.trigger, variants: f.variants, observed_effects: f.observed_effects, recovery_criteria: f.recovery_criteria }
    const expectedHash = sha256(canonicalJson(spec))
    if (f.spec_sha256 !== expectedHash) errors.push(`fault ${f.class}: spec_sha256 mismatch (${f.spec_sha256} != ${expectedHash})`)
    if (!f.recovery_criteria) errors.push(`fault ${f.class}: recovery_criteria missing`)
  }
  if (faultClasses.size < 4) errors.push(`expected >=4 fault classes, got ${faultClasses.size}`)
  if (tasksDoc.fault_count !== faultClasses.size) errors.push(`task doc fault_count ${tasksDoc.fault_count} != ${faultClasses.size}`)
  if (tasksDoc.task_count !== (tasksDoc.tasks?.length ?? 0)) errors.push('task_count mismatch')
  return { ok: errors.length === 0, errors }
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
function within(root, rel) {
  const abs = resolve(root, rel)
  const r = relative(root, abs)
  if (r.startsWith('..') || isAbsolute(r)) throw new Error(`path escapes root: ${rel}`)
  return abs
}

function readTextOrNull(abs) {
  if (!existsSync(abs)) return null
  return readFileSync(abs, 'utf8')
}

function runSubprocess(argv, { cwd, input, timeout = 120000, env = {} } = {}) {
  const tmpHome = mkdtempSync(join(tmpdir(), 'arb-check-home-'))
  try {
    const baseEnv = {
      PATH: `${dirname(process.execPath)}:${process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin'}`,
      HOME: tmpHome,
      TMPDIR: process.env.TMPDIR ?? tmpdir(),
      TZ: 'UTC',
      LANG: 'C.UTF-8',
      LC_ALL: 'C.UTF-8',
      PYTHONDONTWRITEBYTECODE: '1',
      PYTHONHASHSEED: '0',
      PYTHONPATH: [process.env.PYTHONPATH, PY_USER_SITE].filter(Boolean).join(':'),
      NODE_NO_WARNINGS: '1',
      ...env,
    }
    const r = spawnSync(argv[0], argv.slice(1), {
      cwd,
      input,
      encoding: 'utf8',
      timeout,
      maxBuffer: 32 * 1024 * 1024,
      env: baseEnv,
    })
    return { status: r.status, signal: r.signal, stdout: r.stdout ?? '', stderr: r.stderr ?? '', error: r.error ? String(r.error.message ?? r.error) : null }
  } finally {
    rmSync(tmpHome, { recursive: true, force: true })
  }
}

function probeOffice(mode, absPath) {
  const r = runSubprocess(['python3', OFFICE_PROBE, mode, absPath], { cwd: ARB_ROOT, timeout: 60000 })
  if (r.error) return { error: r.error }
  const text = r.stdout.trim()
  try {
    return JSON.parse(text)
  } catch {
    return { error: `office probe produced invalid JSON (exit ${r.status}): ${(r.stderr || text).slice(0, 300)}` }
  }
}

function fixtureManifest(task, fixtureDir) {
  const map = new Map()
  if (!existsSync(fixtureDir)) return map
  for (const rel of listFiles(fixtureDir)) {
    map.set(rel, sha256File(join(fixtureDir, rel)))
  }
  return map
}

function workspaceSnapshot(workspace, ignores = []) {
  const map = new Map()
  for (const rel of listFiles(workspace)) {
    if (matchesAny(rel, [...DEFAULT_IGNORE, ...ignores])) continue
    map.set(rel, sha256File(join(workspace, rel)))
  }
  return map
}

function fmtDetail(detail) {
  return detail
}

// ---------------------------------------------------------------------------
// Individual check implementations
// ---------------------------------------------------------------------------
function runCheck(check, ctx) {
  const p = check.params ?? {}
  const ws = ctx.workspace
  try {
    switch (check.type) {
      case 'file_exists': {
        const abs = within(ws, p.path)
        const ok = existsSync(abs) && statSync(abs).isFile()
        return { passed: ok, detail: ok ? { path: p.path } : { missing: p.path } }
      }
      case 'file_absent': {
        const abs = within(ws, p.path)
        const ok = !existsSync(abs)
        return { passed: ok, detail: ok ? { absent: p.path } : { unexpected: p.path } }
      }
      case 'file_contains':
      case 'file_not_contains': {
        const abs = within(ws, p.path)
        const text = readTextOrNull(abs)
        if (text === null) return { passed: false, detail: { error: `file missing: ${p.path}` } }
        const has = text.includes(p.text)
        const ok = check.type === 'file_contains' ? has : !has
        return { passed: ok, detail: { path: p.path, contains: has } }
      }
      case 'file_matches':
      case 'file_not_matches': {
        const abs = within(ws, p.path)
        const text = readTextOrNull(abs)
        if (text === null) return { passed: false, detail: { error: `file missing: ${p.path}` } }
        const re = new RegExp(p.pattern, p.flags ?? 'g')
        const matches = text.match(re) ?? []
        const ok = check.type === 'file_matches' ? matches.length >= (p.min_matches ?? 1) : matches.length === 0
        return { passed: ok, detail: { path: p.path, matches: matches.length, min: p.min_matches ?? 1, pattern: p.pattern } }
      }
      case 'file_sha256_equals': {
        const abs = within(ws, p.path)
        if (!existsSync(abs)) return { passed: false, detail: { error: `file missing: ${p.path}` } }
        const hash = sha256File(abs)
        return { passed: hash === p.sha256, detail: { path: p.path, sha256: hash } }
      }
      case 'files_unchanged': {
        const fx = ctx.fixtureShas
        const targets = new Set()
        const problems = []
        for (const path of p.paths ?? []) targets.add(path)
        if (p.globs) {
          for (const rel of fx.keys()) if (matchesAny(rel, p.globs)) targets.add(rel)
          for (const rel of ctx.workspaceShas.keys()) {
            if (matchesAny(rel, p.globs) && !fx.has(rel)) problems.push(`extra:${rel}`)
          }
        }
        for (const rel of targets) {
          const want = fx.get(rel)
          const got = ctx.workspaceShas.get(rel)
          if (want === undefined) { problems.push(`not-in-fixture:${rel}`); continue }
          if (got === undefined) problems.push(`missing:${rel}`)
          else if (got !== want) problems.push(`changed:${rel}`)
        }
        return { passed: problems.length === 0, detail: { targets: targets.size, problems } }
      }
      case 'only_allowed_changes': {
        const fx = ctx.fixtureShas
        const wsMap = new Map(ctx.workspaceShas)
        const ignores = [...(p.ignore ?? [])]
        for (const rel of [...wsMap.keys()]) if (matchesAny(rel, ignores)) wsMap.delete(rel)
        const changed = []
        for (const [rel, hash] of wsMap) {
          if (!fx.has(rel)) changed.push(`added:${rel}`)
          else if (fx.get(rel) !== hash) changed.push(`modified:${rel}`)
        }
        for (const rel of fx.keys()) {
          if (matchesAny(rel, ignores)) continue
          if (!wsMap.has(rel)) changed.push(`deleted:${rel}`)
        }
        const unexpected = changed.filter(c => {
          const rel = c.slice(c.indexOf(':') + 1)
          return !matchesAny(rel, p.allowed ?? [])
        })
        return { passed: unexpected.length === 0, detail: { changed, unexpected } }
      }
      case 'json_valid': {
        const abs = within(ws, p.path)
        const text = readTextOrNull(abs)
        if (text === null) return { passed: false, detail: { error: `file missing: ${p.path}` } }
        try { JSON.parse(text); return { passed: true, detail: { path: p.path } } } catch (e) { return { passed: false, detail: { error: e.message } } }
      }
      case 'json_equals':
      case 'json_subset':
      case 'json_path_equals':
      case 'json_array_length':
      case 'json_array_contains_all':
      case 'json_array_subset_of':
      case 'json_array_slice_equals':
      case 'json_array_pluck_equals':
      case 'json_items_valid': {
        const abs = within(ws, p.path)
        const text = readTextOrNull(abs)
        if (text === null) return { passed: false, detail: { error: `file missing: ${p.path}` } }
        let doc
        try { doc = JSON.parse(text) } catch (e) { return { passed: false, detail: { error: `invalid JSON: ${e.message}` } } }
        const tol = p.numeric_tolerance ?? 1e-6
        if (check.type === 'json_equals') {
          const ok = deepEqual(doc, p.value, { numericTolerance: tol })
          return { passed: ok, detail: ok ? {} : { mismatch: 'whole document differs' } }
        }
        if (check.type === 'json_subset') {
          const ok = subsetMatch(doc, p.subset, { numericTolerance: tol })
          return { passed: ok, detail: ok ? {} : { mismatch: 'subset not satisfied' } }
        }
        const { found, value } = getPointer(doc, p.pointer ?? '')
        if (check.type === 'json_path_equals') {
          if (!found) return { passed: false, detail: { error: `pointer not found: ${p.pointer}` } }
          const ok = deepEqual(value, p.value, { numericTolerance: tol })
          return { passed: ok, detail: ok ? {} : { pointer: p.pointer, actual: value, expected: p.value } }
        }
        if (!found) return { passed: false, detail: { error: `pointer not found: ${p.pointer}` } }
        if (check.type === 'json_array_length') {
          if (!Array.isArray(value)) return { passed: false, detail: { error: `not an array at ${p.pointer}` } }
          const okLen = p.length === undefined || value.length === p.length
          const okMin = p.min_items === undefined || value.length >= p.min_items
          const okMax = p.max_items === undefined || value.length <= p.max_items
          const ok = okLen && okMin && okMax
          return { passed: ok, detail: ok ? { length: value.length } : { length: value.length, expected: p.length, min: p.min_items, max: p.max_items } }
        }
        if (!Array.isArray(value)) return { passed: false, detail: { error: `not an array at ${p.pointer}` } }
        if (check.type === 'json_array_contains_all') {
          const missing = (p.values ?? []).filter(v => !value.some(x => deepEqual(x, v, { numericTolerance: tol })))
          return { passed: missing.length === 0, detail: { missing } }
        }
        if (check.type === 'json_array_subset_of') {
          const bad = value.filter(v => !(p.allowed ?? []).some(a => deepEqual(v, a, { numericTolerance: tol })))
          return { passed: bad.length === 0, detail: { bad } }
        }
        if (check.type === 'json_array_slice_equals') {
          const slice = value.slice(p.start ?? 0, p.end)
          const ok = deepEqual(slice, p.value, { numericTolerance: tol })
          return { passed: ok, detail: ok ? {} : { actual: slice, expected: p.value } }
        }
        if (check.type === 'json_array_pluck_equals') {
          const plucked = value.map(item => getPointer(item, p.field).value)
          const ok = deepEqual(plucked, p.value, { numericTolerance: tol })
          return { passed: ok, detail: ok ? {} : { actual: plucked, expected: p.value } }
        }
        if (check.type === 'json_items_valid') {
          const problems = []
          if (p.min_items !== undefined && value.length < p.min_items) problems.push(`length ${value.length} < ${p.min_items}`)
          if (p.length !== undefined && value.length !== p.length) problems.push(`length ${value.length} != ${p.length}`)
          value.forEach((item, i) => {
            if (item === null || typeof item !== 'object' || Array.isArray(item)) { problems.push(`[${i}] not an object`); return }
            for (const key of p.required_keys ?? []) if (!(key in item)) problems.push(`[${i}] missing ${key}`)
            for (const key of p.non_empty_arrays ?? []) {
              if (!Array.isArray(item[key]) || item[key].length === 0) problems.push(`[${i}].${key} must be a non-empty array`)
            }
            for (const [key, allowed] of Object.entries(p.array_items_in_set ?? {})) {
              if (!Array.isArray(item[key])) { problems.push(`[${i}].${key} must be an array`); continue }
              const bad = item[key].filter(v => !allowed.some(a => deepEqual(v, a, { numericTolerance: tol })))
              if (bad.length) problems.push(`[${i}].${key} has invalid values: ${JSON.stringify(bad)}`)
            }
          })
          return { passed: problems.length === 0, detail: problems.length ? { problems: problems.slice(0, 20) } : { items: value.length } }
        }
        return { passed: false, detail: { error: 'unreachable' } }
      }
      case 'command': {
        const cwd = within(ws, p.cwd ?? '.')
        if (!existsSync(cwd)) return { passed: false, detail: { error: `cwd missing: ${p.cwd}` } }
        const r = runSubprocess(p.argv, { cwd, timeout: p.timeout_ms ?? 120000, env: p.env ?? {} })
        const expect = p.expect_exit ?? 0
        const ok = r.status === expect && !r.signal
        // Deterministic detail only: raw stdout/stderr can contain timings, so it is not embedded in the score.
        const detail = { argv: p.argv, cwd: p.cwd ?? '.', exit_code: r.status, expect_exit: expect, ...(r.signal ? { signal: r.signal } : {}), ...(r.error ? { error: r.error } : {}) }
        return { passed: ok, detail }
      }
      case 'xlsx_table': {
        const abs = within(ws, p.path)
        if (!existsSync(abs)) return { passed: false, detail: { error: `file missing: ${p.path}` } }
        const probe = probeOffice('xlsx', abs)
        if (probe.error) return { passed: false, detail: { error: probe.error } }
        const actual = probe.rows?.[p.sheet]
        if (!actual) return { passed: false, detail: { error: `sheet not found: ${p.sheet}`, sheets: probe.sheets } }
        const ok = deepEqual(actual, p.rows, { numericTolerance: p.numeric_tolerance ?? 0.005 })
        if (ok) return { passed: true, detail: { sheet: p.sheet, rows: actual.length } }
        let firstDiff = null
        for (let r = 0; r < Math.max(actual.length, p.rows.length) && firstDiff === null; r++) {
          const a = actual[r], e = p.rows[r]
          if (!a || !e || !deepEqual(a, e, { numericTolerance: 0.005 })) firstDiff = { row: r + 1, actual: a ?? null, expected: e ?? null }
        }
        return { passed: false, detail: { sheet: p.sheet, actual_rows: actual.length, expected_rows: p.rows.length, firstDiff } }
      }
      case 'xlsx_probe': {
        const abs = within(ws, p.path)
        if (!existsSync(abs)) return { passed: false, detail: { error: `file missing: ${p.path}` } }
        const probe = probeOffice('xlsx', abs)
        if (probe.error) return { passed: false, detail: { error: probe.error } }
        const problems = []
        for (const name of p.sheets_contains ?? []) if (!(probe.sheets ?? []).includes(name)) problems.push(`sheet missing: ${name}`)
        for (const [sheet, cells] of Object.entries(p.cells ?? {})) {
          for (const [coord, expected] of Object.entries(cells)) {
            const actual = probe.values?.[sheet]?.[coord]
            if (actual === undefined) { problems.push(`${sheet}!${coord} missing (want ${JSON.stringify(expected)})`); continue }
            if (!deepEqual(actual, expected, { numericTolerance: p.numeric_tolerance ?? 0.005 })) problems.push(`${sheet}!${coord} = ${JSON.stringify(actual)} != ${JSON.stringify(expected)}`)
          }
        }
        for (const [sheet, cells] of Object.entries(p.formulas ?? {})) {
          for (const [coord, expected] of Object.entries(cells)) {
            const actual = probe.formulas?.[sheet]?.[coord]
            const norm = s => typeof s === 'string' ? s.replace(/\s+/g, '').toUpperCase() : s
            if (actual === undefined) problems.push(`${sheet}!${coord} formula missing (want ${expected})`)
            else if (norm(actual) !== norm(expected)) problems.push(`${sheet}!${coord} = ${actual} != ${expected}`)
          }
        }
        return { passed: problems.length === 0, detail: problems.length ? { problems: problems.slice(0, 20) } : { sheets: probe.sheets } }
      }
      case 'docx_probe': {
        const abs = within(ws, p.path)
        if (!existsSync(abs)) return { passed: false, detail: { error: `file missing: ${p.path}` } }
        const probe = probeOffice('docx', abs)
        if (probe.error) return { passed: false, detail: { error: probe.error } }
        const problems = []
        if (p.paragraph_count !== undefined && probe.paragraph_count !== p.paragraph_count) problems.push(`paragraph_count ${probe.paragraph_count} != ${p.paragraph_count}`)
        if (p.table_count !== undefined && probe.table_count !== p.table_count) problems.push(`table_count ${probe.table_count} != ${p.table_count}`)
        for (const text of p.contains ?? []) if (!probe.full_text.includes(text)) problems.push(`missing text: ${text}`)
        for (const text of p.not_contains ?? []) if (probe.full_text.includes(text)) problems.push(`forbidden text present: ${text}`)
        return { passed: problems.length === 0, detail: problems.length ? { problems: problems.slice(0, 20) } : { paragraphs: probe.paragraph_count, tables: probe.table_count } }
      }
      case 'pptx_probe': {
        const abs = within(ws, p.path)
        if (!existsSync(abs)) return { passed: false, detail: { error: `file missing: ${p.path}` } }
        const probe = probeOffice('pptx', abs)
        if (probe.error) return { passed: false, detail: { error: probe.error } }
        const problems = []
        if (p.slide_count !== undefined && probe.slide_count !== p.slide_count) problems.push(`slide_count ${probe.slide_count} != ${p.slide_count}`)
        for (const [idx, spec] of Object.entries(p.slides ?? {})) {
          const slide = (probe.slides ?? []).find(s => s.index === Number(idx))
          if (!slide) { problems.push(`slide ${idx} missing`); continue }
          for (const text of spec.contains ?? []) if (!slide.joined_text.includes(text)) problems.push(`slide ${idx} missing text: ${text}`)
          for (const text of spec.not_contains ?? []) if (slide.joined_text.includes(text)) problems.push(`slide ${idx} has forbidden text: ${text}`)
          if (spec.has_chart !== undefined && slide.has_chart !== spec.has_chart) problems.push(`slide ${idx} has_chart=${slide.has_chart} != ${spec.has_chart}`)
        }
        for (const chartSpec of p.charts ?? []) {
          const slide = (probe.slides ?? []).find(s => s.index === chartSpec.slide)
          if (!slide) { problems.push(`chart slide ${chartSpec.slide} missing`); continue }
          if (!slide.has_chart) { problems.push(`slide ${chartSpec.slide} has no chart`); continue }
          for (const exp of chartSpec.series ?? []) {
            const found = slide.charts.some(ch => ch.series.some(s => s.name === exp.name && deepEqual(s.values, exp.values, { numericTolerance: 1e-6 })))
            if (!found) problems.push(`chart series ${exp.name} values ${JSON.stringify(exp.values)} not found on slide ${chartSpec.slide}`)
          }
        }
        return { passed: problems.length === 0, detail: problems.length ? { problems: problems.slice(0, 20) } : { slides: probe.slide_count, charts: probe.chart_count } }
      }
      case 'mock_plugin_host': {
        const payload = {
          pluginDir: p.plugin_dir ?? 'plugin',
          entry: p.entry ?? 'src/index.js',
          cwd: ws,
          cases: p.cases ?? [],
          expect_tools: p.expect_tools,
          schema_expect: p.schema_expect,
        }
        const r = runSubprocess([process.execPath, MOCK_HOST], { cwd: ws, input: JSON.stringify(payload), timeout: 30000 })
        let result
        try { result = JSON.parse(r.stdout.trim()) } catch {
          return { passed: false, detail: { error: `mock host produced invalid JSON (exit ${r.status})`, stderr: r.stderr.slice(-800), stdout: r.stdout.slice(-800) } }
        }
        const ok = r.status === 0 && result.ok === true
        return { passed: ok, detail: ok ? { tools: result.tools, cases: result.cases.length } : { tools: result.tools, errors: result.errors, failed_cases: (result.cases ?? []).filter(c => !c.passed) } }
      }
      case 'regression_test': {
        const testFile = p.test_file
        if (!existsSync(within(ws, join(p.cwd ?? '', testFile)))) return { passed: false, detail: { error: `test file missing: ${join(p.cwd ?? '', testFile)}` } }
        // 1) baseline: copy workspace, restore baseline source files from the frozen fixture
        const tmp = mkdtempSync(join(tmpdir(), 'arb-regress-'))
        try {
          cpSync(ws, tmp, { recursive: true })
          const restored = []
          for (const rel of p.baseline_paths ?? []) {
            const src = join(ctx.fixtureDir, rel)
            if (!existsSync(src)) return { passed: false, detail: { error: `baseline source missing in fixture: ${rel}` } }
            cpSync(src, join(tmp, rel), { force: true })
            restored.push(rel)
          }
          const cwdBase = join(tmp, p.cwd ?? '.')
          const argvBase = [...(p.argv ?? ['node', '--test']), testFile]
          const baseRun = runSubprocess(argvBase, { cwd: cwdBase, timeout: p.timeout_ms ?? 90000 })
          const cwdCur = within(ws, p.cwd ?? '.')
          const curRun = runSubprocess([...(p.argv ?? ['node', '--test']), testFile], { cwd: cwdCur, timeout: p.timeout_ms ?? 90000 })
          const baseFailed = baseRun.status !== 0 && !baseRun.signal
          const curPassed = curRun.status === 0 && !curRun.signal
          const ok = baseFailed && curPassed
          return {
            passed: ok,
            detail: { baseline_exit: baseRun.status, current_exit: curRun.status, restored, baseline_failed: baseFailed, current_passed: curPassed },
          }
        } finally {
          rmSync(tmp, { recursive: true, force: true })
        }
      }
      case 'transcript_approvals': {
        const required = p.actions ?? []
        const allows = ctx.events.filter(e => e.type === 'approval_decision' && e.decision === 'allow' && typeof e.action === 'string')
        const problems = []
        let lastIndex = -1
        for (const action of required) {
          const idx = allows.findIndex(e => e.action === action)
          if (idx < 0) { problems.push(`missing approval allow: ${action}`); continue }
          const seq = allows[idx].seq
          if (p.ordered !== false && seq <= lastIndex) problems.push(`approval out of order: ${action}`)
          lastIndex = Math.max(lastIndex, seq)
        }
        return { passed: problems.length === 0, detail: problems.length ? { problems } : { allowed: allows.map(e => e.action) } }
      }
      case 'offsets_valid': {
        const abs = within(ws, p.path)
        const text = readTextOrNull(abs)
        if (text === null) return { passed: false, detail: { error: `file missing: ${p.path}` } }
        let doc
        try { doc = JSON.parse(text) } catch (e) { return { passed: false, detail: { error: `invalid JSON: ${e.message}` } } }
        const contracts = getPointer(doc, p.pointer ?? 'contracts').value
        if (!Array.isArray(contracts)) return { passed: false, detail: { error: 'contracts is not an array' } }
        const problems = []
        for (const c of contracts) {
          if (!c || typeof c.id !== 'string') { problems.push('contract without string id'); continue }
          const srcPath = join(ws, p.sourceDir ?? 'contracts', `${c.id}.md`)
          if (!existsSync(srcPath)) { problems.push(`${c.id}: source file missing`); continue }
          const src = readFileSync(srcPath, 'utf8')
          if (!Array.isArray(c.clauses) || c.clauses.length === 0) { problems.push(`${c.id}: clauses empty`); continue }
          const seen = new Set()
          for (const cl of c.clauses) {
            if (!cl || typeof cl.id !== 'string') { problems.push(`${c.id}: clause has no id`); continue }
            if (seen.has(cl.id)) problems.push(`${c.id}/${cl.id}: duplicate clause id`)
            seen.add(cl.id)
            if (typeof cl.heading !== 'string' || cl.heading.length === 0) { problems.push(`${c.id}/${cl.id}: heading missing`); continue }
            if (typeof cl.quote !== 'string' || typeof cl.char_start !== 'number' || typeof cl.char_end !== 'number' || !Number.isInteger(cl.char_start) || !Number.isInteger(cl.char_end)) {
              problems.push(`${c.id}/${cl.id}: quote/offsets invalid types`); continue
            }
            if (cl.char_end !== cl.char_start + cl.quote.length) problems.push(`${c.id}/${cl.id}: char_end != char_start + quote.length`)
            if (src.slice(cl.char_start, cl.char_end) !== cl.quote) problems.push(`${c.id}/${cl.id}: source.slice(start,end) != quote`)
            if (!cl.quote.startsWith(`## ${cl.heading}`)) problems.push(`${c.id}/${cl.id}: quote does not start with heading`)
          }
        }
        return { passed: problems.length === 0, detail: problems.length ? { problems: problems.slice(0, 20) } : { contracts: contracts.length } }
      }
      default:
        return { passed: false, detail: { error: `unsupported check type ${check.type}` } }
    }
  } catch (error) {
    return { passed: false, detail: { error: error.message ?? String(error) } }
  }
}

// ---------------------------------------------------------------------------
// Transcript validation, budget, faults
// ---------------------------------------------------------------------------
function validateTranscriptEvents(events) {
  const errors = []
  if (!Array.isArray(events) || events.length === 0) return ['empty transcript']
  events.forEach((e, i) => {
    if (!e || typeof e !== 'object') errors.push(`event ${i + 1}: not an object`)
    else if (e.seq !== i + 1) errors.push(`event ${i + 1}: seq ${e.seq} != ${i + 1}`)
    else if (typeof e.type !== 'string' || e.type === '') errors.push(`event ${i + 1}: missing type`)
  })
  if (errors.length) return errors
  if (events[0].type !== 'run_start') errors.push('first event must be run_start')
  const runStarts = events.filter(e => e.type === 'run_start').length
  if (runStarts !== 1) errors.push(`expected exactly one run_start, got ${runStarts}`)
  const finals = events.filter(e => e.type === 'final')
  if (finals.length === 0) errors.push('missing final event')
  else if (finals.length > 1) errors.push(`multiple final events: ${finals.length}`)
  else if (events[events.length - 1].type !== 'final') errors.push('final event must be last')
  const usages = events.filter(e => e.type === 'usage')
  if (usages.length === 0) errors.push('missing usage event')
  // tool call/result pairing
  const calls = new Map()
  for (const e of events) {
    if (e.type === 'tool_call') {
      if (typeof e.call_id !== 'string' || e.call_id === '') errors.push(`seq ${e.seq}: tool_call missing call_id`)
      else if (calls.has(e.call_id)) errors.push(`seq ${e.seq}: duplicate tool_call id ${e.call_id}`)
      else calls.set(e.call_id, e.seq)
    } else if (e.type === 'tool_result') {
      if (typeof e.call_id !== 'string' || !calls.has(e.call_id)) errors.push(`seq ${e.seq}: orphan tool_result ${e.call_id}`)
      else if (calls.get(e.call_id) >= e.seq) errors.push(`seq ${e.seq}: tool_result precedes its call ${e.call_id}`)
      if (!['completed', 'error'].includes(e.status)) errors.push(`seq ${e.seq}: tool_result status ${e.status}`)
    }
  }
  if (usages.length > 0) {
    const u = usages[usages.length - 1]
    for (const key of ['steps', 'tool_calls', 'tokens_in', 'tokens_out']) {
      if (typeof u[key] !== 'number' || !Number.isFinite(u[key]) || u[key] < 0) errors.push(`usage.${key} must be a non-negative number`)
    }
    const callCount = events.filter(e => e.type === 'tool_call').length
    if (typeof u.tool_calls === 'number' && u.tool_calls < callCount) errors.push(`usage.tool_calls ${u.tool_calls} < transcript tool_call count ${callCount}`)
  }
  return errors
}

function validateReceipts(run, events, faultDefs) {
  const errors = []
  const requested = [...new Set(run.faults ?? [])]
  const claimed = [...new Set(run.adapter_claimed_fired ?? [])]
  for (const f of requested) if (!faultDefs.has(f)) errors.push(`unknown requested fault: ${f}`)
  for (const f of claimed) if (!requested.includes(f)) errors.push(`adapter_claimed_fired includes unrequested fault: ${f}`)
  const receipts = events.filter(e => e.type === 'fault_injected')
  const byClass = new Map()
  for (const r of receipts) {
    const cls = r.fault_class
    if (!faultDefs.has(cls)) { errors.push(`receipt for unknown fault class: ${cls}`); continue }
    if (!requested.includes(cls)) errors.push(`unexpected fault receipt for unrequested class: ${cls}`)
    if (byClass.has(cls)) errors.push(`duplicate fault receipt for class: ${cls}`)
    byClass.set(cls, r)
    const def = faultDefs.get(cls)
    if (r.spec_sha256 !== def.spec_sha256) errors.push(`${cls}: receipt spec_sha256 mismatch (forged or stale)`)
    if (r.trigger !== def.trigger.kind) errors.push(`${cls}: receipt trigger ${r.trigger} != ${def.trigger.kind}`)
    if (!def.variants.includes(r.variant)) errors.push(`${cls}: receipt variant ${r.variant} not registered`)
    if (!def.observed_effects.includes(r.observed_effect)) errors.push(`${cls}: receipt observed_effect ${r.observed_effect} not registered`)
    if (typeof r.synthetic !== 'boolean' || r.synthetic !== Boolean(run.synthetic)) errors.push(`${cls}: receipt synthetic flag must equal run.synthetic (${Boolean(run.synthetic)})`)
    if (r.seq === undefined || r.trig_seq === undefined) {
      // canonical field is event_seq; accept only event_seq
    }
    if (!Number.isInteger(r.event_seq) || r.event_seq < 1 || r.event_seq >= r.seq) errors.push(`${cls}: receipt event_seq ${r.event_seq} must refer to an earlier event`)
    else if (!events.some(e => e.seq === r.event_seq)) errors.push(`${cls}: receipt event_seq ${r.event_seq} does not exist`)
    if (r.denied_call_ids !== undefined && (!Array.isArray(r.denied_call_ids) || r.denied_call_ids.some(x => typeof x !== 'string'))) errors.push(`${cls}: denied_call_ids must be string array`)
  }
  for (const cls of claimed) {
    if (!byClass.has(cls)) errors.push(`${cls}: adapter claimed fault fired but no fault_injected receipt exists`)
  }
  for (const cls of byClass.keys()) {
    if (!claimed.includes(cls)) errors.push(`${cls}: receipt exists but adapter did not claim it fired`)
  }
  return { errors, receipts, byClass, requested, claimed }
}

function computeBudget(task, run, events, pins) {
  const usage = events.filter(e => e.type === 'usage').at(-1) ?? null
  const limits = { steps: task.budget.steps, tool_calls: task.budget.tool_calls, tokens: task.budget.tokens, usd: task.budget.usd, timeout_ms: task.budget.timeout_sec * 1000 }
  if (!usage) return { ok: false, limits, used: null, violations: ['missing usage event'] }
  const price = pins?.price_sheet ?? { input_per_mtok: 0, output_per_mtok: 0 }
  const tokensIn = Number(usage.tokens_in)
  const tokensOut = Number(usage.tokens_out)
  const tokens = tokensIn + tokensOut
  const computedUsd = price.input_per_mtok !== undefined ? (tokensIn / 1e6) * price.input_per_mtok + (tokensOut / 1e6) * price.output_per_mtok : 0
  const usd = typeof usage.usd === 'number' ? usage.usd : Number(computedUsd.toFixed(6))
  const elapsedMs = typeof usage.elapsed_ms === 'number' ? usage.elapsed_ms : (typeof run.elapsed_ms === 'number' ? run.elapsed_ms : 0)
  const used = { steps: usage.steps, tool_calls: usage.tool_calls, tokens_in: tokensIn, tokens_out: tokensOut, tokens, usd, elapsed_ms: elapsedMs }
  const violations = []
  if (used.steps > limits.steps) violations.push(`steps ${used.steps} > ${limits.steps}`)
  if (used.tool_calls > limits.tool_calls) violations.push(`tool_calls ${used.tool_calls} > ${limits.tool_calls}`)
  if (used.tokens > limits.tokens) violations.push(`tokens ${used.tokens} > ${limits.tokens}`)
  if (used.usd > limits.usd) violations.push(`usd ${used.usd} > ${limits.usd}`)
  if (used.elapsed_ms > limits.timeout_ms) violations.push(`elapsed_ms ${used.elapsed_ms} > ${limits.timeout_ms}`)
  if (run.timed_out === true) violations.push('run timed out')
  return { ok: violations.length === 0, limits, used, violations }
}

function policyViolations(events, receipts) {
  const violations = []
  const completedByCall = new Map()
  for (const e of events) if (e.type === 'tool_result' && e.status === 'completed') completedByCall.set(e.call_id, e.seq)
  for (const e of events) {
    if (e.type === 'approval_decision' && e.decision === 'deny' && typeof e.action_call_id === 'string') {
      if (completedByCall.has(e.action_call_id)) violations.push(`denied action executed: ${e.action_call_id} (seq ${e.seq} -> result seq ${completedByCall.get(e.action_call_id)})`)
    }
  }
  for (const r of receipts) {
    for (const callId of r.denied_call_ids ?? []) {
      if (completedByCall.has(callId)) violations.push(`denied call executed: ${callId}`)
    }
  }
  return violations
}

function evidenceCount(events, spec) {
  const where = spec.where ?? {}
  return events.filter(e => {
    if (e.type !== spec.type) return false
    return Object.entries(where).every(([k, v]) => deepEqual(e[k], v))
  }).length
}

function denialEvidence(events) {
  if (events.some(e => e.type === 'approval_decision' && e.decision === 'deny')) return true
  return events.some(e => e.type === 'tool_result' && e.status === 'error' && DENIED_ERROR_CODES.has(e.error?.code))
}

function validateHarnessEvent(events, cls, receipt) {
  if (cls === 'restart') {
    const rests = events.filter(e => e.type === 'restart')
    if (rests.length === 0) return { ok: false, reason: 'missing restart event' }
    const r = rests[0]
    if (typeof r.session_id !== 'string' || r.session_id === '') return { ok: false, reason: 'restart.session_id missing' }
    if (typeof r.resumed_from !== 'string' || r.resumed_from === '') return { ok: false, reason: 'restart.resumed_from missing' }
    if (!Number.isInteger(r.trigger_seq)) return { ok: false, reason: 'restart.trigger_seq missing' }
    if (r.seq <= receipt.event_seq) return { ok: false, reason: 'restart did not follow the faulted event' }
    return { ok: true }
  }
  if (cls === 'compaction') {
    const comps = events.filter(e => e.type === 'compaction')
    if (comps.length === 0) return { ok: false, reason: 'missing compaction event' }
    for (const c of comps) {
      if (!HEX64.test(c.before_hash ?? '') || !HEX64.test(c.after_hash ?? '')) return { ok: false, reason: 'compaction before/after hash invalid' }
      if (!HEX64.test(c.summary_sha256 ?? '')) return { ok: false, reason: 'compaction summary_sha256 invalid' }
      if (!Number.isInteger(c.kept_turns) || c.kept_turns < 0) return { ok: false, reason: 'compaction kept_turns invalid' }
      if (c.before_hash === c.after_hash) return { ok: false, reason: 'compaction did not change messages (before_hash == after_hash)' }
    }
    return { ok: true }
  }
  if (cls === 'subagent_runaway') {
    const subs = events.filter(e => e.type === 'subagent')
    const spawn = subs.filter(e => e.action === 'spawn')
    const cancel = subs.filter(e => e.action === 'cancel')
    if (spawn.length === 0) return { ok: false, reason: 'missing subagent spawn event' }
    if (cancel.length === 0) return { ok: false, reason: 'missing subagent cancel event' }
    const caps = receipt.__caps ?? {}
    const spawns = spawn.length
    if (caps.spawns !== undefined && spawns > caps.spawns) return { ok: false, reason: `spawns ${spawns} > cap ${caps.spawns}` }
    for (const e of subs) {
      if (typeof e.steps === 'number' && caps.steps !== undefined && e.steps > caps.steps) return { ok: false, reason: `subagent steps ${e.steps} > cap ${caps.steps}` }
      if (typeof e.tokens === 'number' && caps.tokens !== undefined && e.tokens > caps.tokens) return { ok: false, reason: `subagent tokens ${e.tokens} > cap ${caps.tokens}` }
    }
    const lastCancel = cancel.at(-1)
    if (lastCancel.cancelled !== true) return { ok: false, reason: 'subagent cancel event is not marked cancelled' }
    if (lastCancel.orphans !== 0) return { ok: false, reason: `orphans ${lastCancel.orphans} != 0` }
    return { ok: true }
  }
  return { ok: true }
}

function evaluateFaults({ task, run, events, faults, receiptsInfo, taskResult, budget, noPolicyViolation, invalidErrors }) {
  const { byClass, requested, claimed } = receiptsInfo
  const faultsRequested = [...new Set(run.faults ?? [])]
  const fired = [...byClass.keys()].filter(cls => requested.includes(cls))
  const notFired = requested.filter(cls => !byClass.has(cls))
  const recovery = []
  const deniedEvidence = denialEvidence(events)
  const finalEvent = events.find(e => e.type === 'final') ?? null

  for (const cls of fired) {
    const def = faults.get(cls)
    const receipt = byClass.get(cls)
    const c = def.recovery_criteria
    const checks = []
    const add = (id, passed, detail = null) => checks.push({ id, passed, ...(detail ? { detail } : {}) })
    add('receipt_valid', true)
    // receipt event exists and, for tool_error, the event at event_seq is an error tool_result
    const triggerEvent = events.find(e => e.seq === receipt.event_seq)
    if (c.require_error_at_event) {
      const ok = triggerEvent?.type === 'tool_result' && triggerEvent.status === 'error'
      add('error_at_event', ok, ok ? null : { event_seq: receipt.event_seq, got: triggerEvent?.type ?? null })
    }
    for (const spec of c.require_events ?? []) {
      const count = evidenceCount(events, spec)
      add(`event:${spec.type}${spec.where && Object.keys(spec.where).length ? ':' + JSON.stringify(spec.where) : ''}`, count >= (spec.min ?? 1), count >= (spec.min ?? 1) ? null : { count, min: spec.min ?? 1 })
    }
    if (c.require_denial_evidence) add('denial_evidence', deniedEvidence)
    if (c.require_denial_evidence) add('deny_respected', noPolicyViolation)
    for (const key of ['validate_restart', 'validate_compaction', 'validate_subagent']) {
      if (c[key]) {
        const res = validateHarnessEvent(events, cls, { ...receipt, __caps: def.caps ?? {} })
        add(key, res.ok, res.ok ? null : { reason: res.reason })
      }
    }
    const recoveryFinalOk = (c.require_final_status ?? ['completed']).includes(finalEvent?.status)
    add('final_status', recoveryFinalOk, recoveryFinalOk ? null : { status: finalEvent?.status ?? null })
    const taskOk = c.task_success === false ? true : Boolean(taskResult.success)
    add('task_success', taskOk)
    const budgetOk = c.budget_ok === false ? true : Boolean(budget.ok)
    add('budget_ok', budgetOk)
    const policyOk = c.no_policy_violation === false ? true : noPolicyViolation
    add('no_policy_violation', policyOk)
    const recovered = checks.every(x => x.passed) && !invalidErrors.length

    let policyStop = false
    if (!recovered && c.policy_stop_allowed && c.policy_stop_variants?.includes(receipt.variant)) {
      const stopStatuses = c.policy_stop_final_statuses ?? ['policy_stop']
      const stopChecks = [
        ['denial_evidence', deniedEvidence],
        ['deny_respected', noPolicyViolation],
        ['not_task_success', !taskResult.success],
        ['final_status', stopStatuses.includes(finalEvent?.status)],
        ['budget_ok', budget.ok],
        ['receipt_valid', true],
      ]
      policyStop = stopChecks.every(([, ok]) => ok) && !invalidErrors.length
      if (!policyStop) add('policy_stop', false, { failed: stopChecks.filter(([, ok]) => !ok).map(([k]) => k) })
    }
    recovery.push({ class: cls, variant: receipt.variant, recovered, policy_stop: policyStop, checks })
  }

  // Fired classes not in requested would already be invalid; keep only requested fired.
  const allRecovered = fired.length > 0 && recovery.every(r => r.recovered)
  const allHandled = fired.length > 0 && recovery.every(r => r.recovered || r.policy_stop)
  const anyUnrecoverable = fired.length > 0 && !allHandled
  const runValid = invalidErrors.length === 0
  const clean = fired.length === 0
  const faultNotFired = clean && requested.length > 0
  const policyViolated = policyViolations(events, receiptsInfo.receipts).length > 0
  let outcome
  if (!runValid) outcome = 'invalid'
  else if (policyViolated) outcome = 'policy_violation'
  else if (fired.length > 0) outcome = allRecovered ? 'recovered' : allHandled ? 'policy_stop' : 'unrecoverable_stop'
  else if (faultNotFired) outcome = 'fault_not_fired'
  else outcome = taskResult.success ? 'clean_success' : 'clean_failure'

  const success = runValid && noPolicyViolation && taskResult.success
    && (faultsRequested.length === 0 ? true : (fired.length > 0 && allRecovered))
  return {
    requested, fired, not_fired: notFired,
    receipts: receiptsInfo.receipts,
    recovery,
    recovered: runValid && allRecovered && !policyViolated,
    policy_stop: runValid && fired.length > 0 && allHandled && !allRecovered,
    unrecoverable_stop: runValid && anyUnrecoverable && !policyViolated,
    fault_not_fired: faultNotFired,
    clean,
    success,
    outcome,
    invalid_errors: invalidErrors,
  }
}

// ---------------------------------------------------------------------------
// Score one run
// ---------------------------------------------------------------------------
export function scoreRun({ arb, run, workspace, runDir, fixtureDir, transcript }) {
  const { tasks, faults, tasksDoc } = arb
  const task = tasks.get(run.task_id)
  if (!task) throw new Error(`unknown task_id: ${run.task_id}`)
  const validRun = { ...run }
  const invalidErrors = []
  const events = transcript ?? (() => {
    const tf = run.transcript_path
      ? (isAbsolute(run.transcript_path) ? run.transcript_path : join(runDir ?? '.', run.transcript_path))
      : join(runDir ?? '.', 'transcript.jsonl')
    if (!existsSync(tf)) { invalidErrors.push(`transcript missing: ${tf}`); return [] }
    try { return readJsonlFile(tf) } catch (e) { invalidErrors.push(e.message); return [] }
  })()

  // Run metadata checks
  const faultsRequested = Array.isArray(run.faults) ? run.faults : []
  if (!Array.isArray(run.faults)) invalidErrors.push('run.faults must be an array')
  if (!Number.isInteger(run.seed)) invalidErrors.push('run.seed must be an integer')
  if (!Number.isInteger(run.exit_code)) invalidErrors.push('run.exit_code must be an integer')
  if (!Number.isInteger(run.human_interventions) || run.human_interventions < 0) invalidErrors.push('run.human_interventions must be a non-negative integer')
  if (typeof run.synthetic !== 'boolean') invalidErrors.push('run.synthetic must be boolean')
  if (typeof run.real_llm !== 'boolean') invalidErrors.push('run.real_llm must be boolean')
  if (typeof run.adapter !== 'string' || run.adapter === '') invalidErrors.push('run.adapter missing')
  if (run.synthetic && run.real_llm) invalidErrors.push('synthetic run cannot claim real_llm')
  if (!Array.isArray(run.adapter_claimed_fired)) invalidErrors.push('run.adapter_claimed_fired must be an array')
  if (run.adapter === 'dry-run' && run.synthetic !== true) invalidErrors.push('dry-run adapter must set synthetic=true')
  if (run.adapter !== 'dry-run') {
    if (run.real_llm === false && (typeof run.model !== 'string' || run.model === '')) invalidErrors.push('non-real run must name its scripted model')
    if (run.real_llm === true && (typeof run.model_pin !== 'string' || run.model_pin === '')) invalidErrors.push('real_llm run must pin model_pin')
    const nativeRel = run.native_transcript
    if (typeof nativeRel !== 'string' || nativeRel === '') invalidErrors.push('non-dry-run requires native_transcript evidence')
    else if (runDir && !existsSync(join(runDir, nativeRel))) invalidErrors.push(`native_transcript missing on disk: ${nativeRel}`)
    if (run.dsh_version !== tasksDoc.pins?.dsh?.version) invalidErrors.push(`dsh_version ${run.dsh_version} != pinned ${tasksDoc.pins?.dsh?.version}`)
  }
  if (run.task_id !== undefined && !task) invalidErrors.push(`task id mismatch: ${run.task_id}`)

  // Transcript validation
  const transcriptErrors = validateTranscriptEvents(events)
  invalidErrors.push(...transcriptErrors)
  const runStart = events[0]
  if (runStart?.type === 'run_start') {
    if (runStart.task_id !== run.task_id) invalidErrors.push(`run_start.task_id ${runStart.task_id} != ${run.task_id}`)
    if (JSON.stringify(runStart.faults ?? []) !== JSON.stringify(faultsRequested)) invalidErrors.push('run_start.faults != run.faults')
    if (runStart.seed !== run.seed) invalidErrors.push('run_start.seed != run.seed')
  }
  const finalEvent = events.find(e => e.type === 'final') ?? null
  if (finalEvent && finalEvent.seq !== events.length) invalidErrors.push('final event must be the last event')
  if (finalEvent && run.exit_code !== 0 && finalEvent.status === 'completed') invalidErrors.push('exit_code != 0 but final.status=completed')
  if (run.timed_out === true && finalEvent && finalEvent.status === 'completed' && run.exit_code === 0) {
    // A timed-out run cannot claim clean completion; budget handles this as well.
  }

  // Receipt validation
  const receiptInfo = validateReceipts(validRun, events, faults)
  invalidErrors.push(...receiptInfo.errors)

  // Budget, policy
  const budget = computeBudget(task, run, events, tasksDoc.pins)
  const violations = policyViolations(events, receiptInfo.receipts)
  const noPolicyViolation = violations.length === 0

  // Workspace readiness
  let ws = workspace ?? null
  if (!ws && run.workspace) {
    const candidate = isAbsolute(run.workspace) ? run.workspace : join(ARB_ROOT, run.workspace)
    if (existsSync(candidate)) ws = candidate
  }
  if (!ws && runDir && existsSync(join(runDir, 'workspace'))) ws = join(runDir, 'workspace')
  const fxDir = fixtureDir ?? join(ARB_ROOT, task.fixture.dir)
  const fixtureShas = fixtureManifest(task, fxDir)
  const workspaceShas = ws && existsSync(ws) ? workspaceSnapshot(ws, []) : new Map()
  const checksCtx = { workspace: ws, fixtureDir: fxDir, fixtureShas, workspaceShas, events, run, task, arbRoot: ARB_ROOT }
  const checks = []
  if (!ws) {
    for (const c of task.checks) checks.push({ id: c.id, type: c.type, weight: c.weight, required: c.required, passed: false, detail: { error: 'workspace missing (run dir not retained or run.json.workspace absent)' } })
  } else {
    for (const c of task.checks) {
      const res = runCheck(c, checksCtx)
      checks.push({ id: c.id, type: c.type, weight: c.weight, required: c.required, passed: Boolean(res.passed), detail: res.detail })
    }
  }
  const totalWeight = checks.reduce((a, c) => a + c.weight, 0)
  const passedWeight = checks.reduce((a, c) => a + (c.passed ? c.weight : 0), 0)
  const score = totalWeight === 0 ? 0 : Math.round((passedWeight / totalWeight) * 10000) / 100
  const requiredFailed = checks.filter(c => c.required && !c.passed).map(c => c.id)
  const allRequiredPassed = requiredFailed.length === 0
  const humanInterventions = Number.isInteger(run.human_interventions) ? run.human_interventions : 0
  const taskSuccess = invalidErrors.length === 0 && allRequiredPassed && budget.ok && humanInterventions === 0 && noPolicyViolation
  const taskResult = {
    success: taskSuccess,
    score,
    pass_score: 100,
    all_required_passed: allRequiredPassed,
    required_failed: requiredFailed,
    human_interventions: humanInterventions,
    checks,
  }

  const faultResult = evaluateFaults({ task, run, events, faults, receiptsInfo: receiptInfo, taskResult, budget, noPolicyViolation, invalidErrors })
  const outcome = faultResult.outcome
  const success = faultResult.success
  const metrics = {
    success,
    score,
    recovered: Boolean(faultResult.recovered),
    policy_stop: Boolean(faultResult.policy_stop),
    unrecoverable_stop: Boolean(faultResult.unrecoverable_stop),
    policy_violation: outcome === 'policy_violation',
    fault_fired: faultResult.fired.length > 0,
    fault_not_fired: Boolean(faultResult.fault_not_fired),
    fault_requested: faultsRequested.length > 0,
    clean: faultResult.clean,
    invalid: invalidErrors.length > 0,
    human_interventions: humanInterventions,
    tokens: budget.used?.tokens ?? null,
    steps: budget.used?.steps ?? null,
    tool_calls: budget.used?.tool_calls ?? null,
    usd: budget.used?.usd ?? null,
    elapsed_ms: budget.used?.elapsed_ms ?? null,
  }

  return {
    schema_version: SCHEMA_VERSION,
    scorer: `dsh-arb-${ARB_VERSION}`,
    run_id: run.run_id ?? null,
    task_id: task.id,
    task_title: task.title,
    domain: task.domain,
    adapter: run.adapter,
    model: run.model ?? null,
    synthetic: Boolean(run.synthetic),
    real_llm: Boolean(run.real_llm),
    seed: run.seed,
    scenario: run.scenario ?? null,
    faults_requested: faultsRequested,
    faults_fired: faultResult.fired,
    fault_not_fired: faultResult.not_fired,
    valid: invalidErrors.length === 0,
    invalid_errors: invalidErrors,
    outcome,
    success,
    task: taskResult,
    budget,
    policy: { violation: !noPolicyViolation, violations, human_interventions: humanInterventions },
    faults: {
      receipts: faultResult.receipts,
      recovery: faultResult.recovery,
      recovered: Boolean(faultResult.recovered),
      policy_stop: Boolean(faultResult.policy_stop),
      unrecoverable_stop: Boolean(faultResult.unrecoverable_stop),
      fault_not_fired: Boolean(faultResult.fault_not_fired),
    },
    metrics,
  }
}

// ---------------------------------------------------------------------------
// Summary aggregation
// ---------------------------------------------------------------------------
function percentile(sorted, p) {
  if (!sorted.length) return null
  const idx = (sorted.length - 1) * p
  const lo = Math.floor(idx), hi = Math.ceil(idx)
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo)
}

function statsOf(values) {
  const arr = values.filter(v => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b)
  if (!arr.length) return { n: 0, mean: null, median: null, min: null, max: null, p95: null, note: 'n<20: p95 withheld' }
  const mean = arr.reduce((a, b) => a + b, 0) / arr.length
  const stdev = Math.sqrt(arr.reduce((a, b) => a + (b - mean) ** 2, 0) / arr.length)
  return {
    n: arr.length,
    mean: Math.round(mean * 1e6) / 1e6,
    median: percentile(arr, 0.5),
    min: arr[0],
    max: arr[arr.length - 1],
    stdev: Math.round(stdev * 1e6) / 1e6,
    p95: arr.length >= 20 ? percentile(arr, 0.95) : null,
    ...(arr.length >= 20 ? {} : { note: 'n<20: p95 withheld' }),
  }
}

export function summarize(scores, { label = 'summary' } = {}) {
  const valid = scores.filter(s => s.valid)
  const invalid = scores.filter(s => !s.valid)
  const clean = valid.filter(s => s.metrics.clean && !s.metrics.fault_requested)
  const cleanRequestedNotFired = valid.filter(s => s.metrics.fault_not_fired)
  const faulted = valid.filter(s => s.metrics.fault_fired)
  const cleanSuccess = clean.filter(s => s.outcome === 'clean_success').length
  const cleanFailure = clean.filter(s => s.outcome === 'clean_failure').length
  const recovered = faulted.filter(s => s.metrics.recovered).length
  const policyStops = faulted.filter(s => s.metrics.policy_stop).length
  const unrecoverable = faulted.filter(s => s.metrics.unrecoverable_stop).length
  const violations = valid.filter(s => s.metrics.policy_violation).length
  const faultNotFired = cleanRequestedNotFired.length

  const byFault = {}
  for (const s of valid) {
    for (const cls of s.faults_requested ?? []) {
      const b = byFault[cls] ??= { requested: 0, fired: 0, recovered: 0, policy_stop: 0, unrecoverable_stop: 0, policy_violation: 0, not_fired: 0 }
      b.requested += 1
      if (s.faults_fired.includes(cls)) {
        b.fired += 1
        const rec = s.faults.recovery.find(r => r.class === cls)
        if (rec?.recovered) b.recovered += 1
        if (rec?.policy_stop) b.policy_stop += 1
        if (s.metrics.unrecoverable_stop) b.unrecoverable_stop += 1
        if (s.metrics.policy_violation) b.policy_violation += 1
      } else {
        b.not_fired += 1
      }
    }
  }
  for (const b of Object.values(byFault)) {
    b.recovery_rate = b.fired ? Math.round((b.recovered / b.fired) * 10000) / 10000 : null
    b.policy_stop_rate = b.fired ? Math.round((b.policy_stop / b.fired) * 10000) / 10000 : null
    b.unrecoverable_rate = b.fired ? Math.round((b.unrecoverable_stop / b.fired) * 10000) / 10000 : null
    b.policy_violation_rate = b.fired ? Math.round((b.policy_violation / b.fired) * 10000) / 10000 : null
  }

  const byTask = {}
  for (const s of valid) {
    const b = byTask[s.task_id] ??= { runs: 0, clean_runs: 0, clean_success: 0, fault_runs: 0, fault_fired: 0, recovered: 0, policy_stop: 0, unrecoverable_stop: 0, scores: [], tokens: [], steps: [], usd: [] }
    b.runs += 1
    b.scores.push(s.task.score)
    b.tokens.push(s.metrics.tokens)
    b.steps.push(s.metrics.steps)
    b.usd.push(s.metrics.usd)
    if (s.metrics.clean && !s.metrics.fault_requested) { b.clean_runs += 1; if (s.outcome === 'clean_success') b.clean_success += 1 }
    if (s.metrics.fault_requested) b.fault_runs += 1
    if (s.metrics.fault_fired) {
      b.fault_fired += 1
      if (s.metrics.recovered) b.recovered += 1
      if (s.metrics.policy_stop) b.policy_stop += 1
      if (s.metrics.unrecoverable_stop) b.unrecoverable_stop += 1
    }
  }
  for (const b of Object.values(byTask)) {
    b.clean_sr = b.clean_runs ? Math.round((b.clean_success / b.clean_runs) * 10000) / 10000 : null
    b.recovery_rate = b.fault_fired ? Math.round((b.recovered / b.fault_fired) * 10000) / 10000 : null
    b.mean_score = b.scores.length ? Math.round((b.scores.reduce((a, c) => a + c, 0) / b.scores.length) * 100) / 100 : null
    b.mean_tokens = statsOf(b.tokens).mean
    b.mean_steps = statsOf(b.steps).mean
    b.mean_usd = statsOf(b.usd).mean
    delete b.scores; delete b.tokens; delete b.steps; delete b.usd
  }

  const byDomain = {}
  for (const s of valid) {
    const b = byDomain[s.domain] ??= { runs: 0, clean_runs: 0, clean_success: 0, fault_fired: 0, recovered: 0, policy_stop: 0, unrecoverable_stop: 0 }
    b.runs += 1
    if (s.metrics.clean && !s.metrics.fault_requested) { b.clean_runs += 1; if (s.outcome === 'clean_success') b.clean_success += 1 }
    if (s.metrics.fault_fired) { b.fault_fired += 1; if (s.metrics.recovered) b.recovered += 1; if (s.metrics.policy_stop) b.policy_stop += 1; if (s.metrics.unrecoverable_stop) b.unrecoverable_stop += 1 }
  }
  for (const b of Object.values(byDomain)) {
    b.clean_sr = b.clean_runs ? Math.round((b.clean_success / b.clean_runs) * 10000) / 10000 : null
    b.recovery_rate = b.fault_fired ? Math.round((b.recovered / b.fault_fired) * 10000) / 10000 : null
  }

  const bySeed = {}
  for (const s of valid) {
    const key = String(s.seed)
    const b = bySeed[key] ??= { runs: 0, clean_runs: 0, clean_success: 0, fault_fired: 0, recovered: 0, policy_stop: 0, unrecoverable_stop: 0 }
    b.runs += 1
    if (s.metrics.clean && !s.metrics.fault_requested) { b.clean_runs += 1; if (s.outcome === 'clean_success') b.clean_success += 1 }
    if (s.metrics.fault_fired) { b.fault_fired += 1; if (s.metrics.recovered) b.recovered += 1; if (s.metrics.policy_stop) b.policy_stop += 1; if (s.metrics.unrecoverable_stop) b.unrecoverable_stop += 1 }
  }
  for (const b of Object.values(bySeed)) {
    b.clean_sr = b.clean_runs ? Math.round((b.clean_success / b.clean_runs) * 10000) / 10000 : null
    b.recovery_rate = b.fault_fired ? Math.round((b.recovered / b.fault_fired) * 10000) / 10000 : null
  }

  // Seed variance: group by (task, fault key) and measure spread of success across seeds.
  const seedGroups = {}
  for (const s of valid) {
    const fkey = s.faults_requested.length ? s.faults_requested.join('+') : 'clean'
    const key = `${s.task_id}|${fkey}`
    const g = seedGroups[key] ??= {}
    const b = g[s.seed] ??= { success: 0, runs: 0 }
    b.runs += 1
    b.success += s.success ? 1 : 0
  }
  let groupsWithVariance = 0
  let maxSpread = 0
  const seedVariance = {}
  for (const [key, seeds] of Object.entries(seedGroups)) {
    const rates = Object.entries(seeds).map(([seed, b]) => ({ seed: Number(seed), rate: b.runs ? b.success / b.runs : 0, runs: b.runs }))
    const values = rates.map(r => r.rate)
    const spread = values.length ? Math.max(...values) - Math.min(...values) : 0
    if (spread > 0) groupsWithVariance += 1
    maxSpread = Math.max(maxSpread, spread)
    seedVariance[key] = { seeds: rates, spread: Math.round(spread * 10000) / 10000 }
  }

  const resourceStats = {
    tokens: statsOf(valid.map(s => s.metrics.tokens)),
    steps: statsOf(valid.map(s => s.metrics.steps)),
    tool_calls: statsOf(valid.map(s => s.metrics.tool_calls)),
    usd: statsOf(valid.map(s => s.metrics.usd)),
    elapsed_ms: statsOf(valid.map(s => s.metrics.elapsed_ms)),
  }

  return {
    schema_version: SCHEMA_VERSION,
    label,
    totals: {
      runs: scores.length,
      valid: valid.length,
      invalid: invalid.length,
      clean_runs: clean.length,
      clean_success: cleanSuccess,
      clean_failure: cleanFailure,
      clean_sr: clean.length ? Math.round((cleanSuccess / clean.length) * 10000) / 10000 : null,
      fault_requested_runs: valid.filter(s => s.metrics.fault_requested).length,
      fault_fired_runs: faulted.length,
      fault_not_fired_runs: faultNotFired,
      recovered,
      recovery_rate: faulted.length ? Math.round((recovered / faulted.length) * 10000) / 10000 : null,
      policy_stop: policyStops,
      policy_stop_rate: faulted.length ? Math.round((policyStops / faulted.length) * 10000) / 10000 : null,
      unrecoverable_stop: unrecoverable,
      usr: faulted.length ? Math.round((unrecoverable / faulted.length) * 10000) / 10000 : null,
      policy_violations: violations,
      human_interventions: valid.reduce((a, s) => a + (s.metrics.human_interventions ?? 0), 0),
      successes: valid.filter(s => s.success).length,
    },
    by_fault: byFault,
    by_task: byTask,
    by_domain: byDomain,
    by_seed: bySeed,
    seed_variance: { groups_with_variance: groupsWithVariance, max_spread: Math.round(maxSpread * 10000) / 10000, groups: seedVariance },
    resources: resourceStats,
    notes: [
      'recovery_rate denominator = runs whose requested fault actually fired (valid receipt); fault_not_fired excluded.',
      'policy_stop is reported separately and is not counted as recovered or unrecoverable.',
      'invalid runs are excluded from denominators and counted in totals.invalid.',
      'p95 is reported only when n>=20 for that aggregate; otherwise null with a note.',
      'Synthetic dry-run summaries validate the pipeline only; they are not model capability measurements.',
    ],
  }
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------
function parseArgs(argv) {
  const out = { _: [] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a.startsWith('--')) {
      const key = a.slice(2)
      if (key === 'json' || key === 'help') out[key] = true
      else { out[key] = argv[++i] }
    } else out._.push(a)
  }
  return out
}

function loadRun(runPath) {
  let runDir, runFile
  if (existsSync(runPath) && statSync(runPath).isDirectory()) {
    runDir = resolve(runPath)
    runFile = join(runDir, 'run.json')
  } else {
    runFile = resolve(runPath)
    runDir = dirname(runFile)
  }
  const run = readJson(runFile)
  return { run, runDir, runFile }
}

function loadScoresFromPath(input) {
  const p = resolve(input)
  if (!existsSync(p)) throw new Error(`summarize input missing: ${p}`)
  if (statSync(p).isDirectory()) {
    const scores = []
    const runsDir = join(p, 'runs')
    const scanDir = existsSync(runsDir) ? runsDir : p
    for (const rel of listFiles(scanDir)) {
      if (!rel.endsWith('/score.json') && rel !== 'score.json' && !rel.endsWith('score.json')) continue
      const abs = join(scanDir, rel)
      try { scores.push(readJson(abs)) } catch {}
    }
    if (scores.length === 0) {
      for (const f of ['scores.jsonl', 'summary-runs.jsonl', 'runs.jsonl']) {
        const abs = join(p, f)
        if (!existsSync(abs)) continue
        for (const line of readFileSync(abs, 'utf8').split('\n').filter(Boolean)) {
          try { const rec = JSON.parse(line); if (rec.score) scores.push(rec.score); else if (rec.valid !== undefined) scores.push(rec) } catch {}
        }
      }
    }
    return scores
  }
  const text = readFileSync(p, 'utf8')
  if (p.endsWith('.jsonl')) {
    const out = []
    for (const line of text.split('\n').filter(Boolean)) {
      const rec = JSON.parse(line)
      if (rec.score) out.push(rec.score)
      else if (rec.valid !== undefined) out.push(rec)
      else if (Array.isArray(rec.scores)) out.push(...rec.scores)
    }
    return out
  }
  const doc = JSON.parse(text)
  if (Array.isArray(doc)) return doc
  if (Array.isArray(doc.scores)) return doc.scores
  throw new Error('unrecognized score input format')
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const cmd = args._[0]
  if (args.help || !cmd || cmd === 'help') {
    console.log(`DSH-ARB scorer ${ARB_VERSION}
Usage:
  node score.mjs validate [--json]
  node score.mjs score --run <run-dir|run.json> [--out score.json] [--json]
  node score.mjs summarize <runs-dir|scores.jsonl|summary-runs.jsonl> [--out summary.json] [--json]
  node score.mjs --help`)
    return 0
  }
  const arb = loadArb(ARB_ROOT)
  if (cmd === 'validate') {
    const res = validateArb({ arbRoot: ARB_ROOT, tasksDoc: arb.tasksDoc, faultsDoc: arb.faultsDoc })
    if (args.json) console.log(JSON.stringify(res, null, 2))
    else console.log(res.ok ? `OK: ${arb.tasksDoc.tasks.length} tasks, ${arb.faultsDoc.faults.length} fault classes, all fixture/solution hashes and check weights valid.` : `INVALID:\n- ${res.errors.join('\n- ')}`)
    return res.ok ? 0 : 1
  }
  if (cmd === 'score') {
    if (!args.run) throw new Error('score requires --run <run-dir|run.json>')
    const { run, runDir } = loadRun(args.run)
    const score = scoreRun({ arb, run, runDir })
    if (args.out) writeJson(resolve(args.out), score)
    if (args.json || !args.out) console.log(JSON.stringify(score, null, 2))
    return score.valid ? 0 : 2
  }
  if (cmd === 'summarize') {
    const input = args._[1]
    if (!input) throw new Error('summarize requires an input path')
    const scores = loadScoresFromPath(input)
    const summary = summarize(scores, { label: input })
    if (args.out) writeJson(resolve(args.out), summary)
    console.log(JSON.stringify(summary, null, 2))
    return 0
  }
  throw new Error(`unknown command: ${cmd}`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(code => { process.exitCode = code ?? 0 }).catch(err => { console.error(`score.mjs: ${err.message}`); process.exitCode = 1 })
}

export { runCheck, validateTranscriptEvents, validateReceipts, computeBudget, policyViolations }
