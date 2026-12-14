#!/usr/bin/env node
/**
 * Deterministic mock plugin host for DSH-ARB plugin tasks.
 *
 * This is NOT the real DSH plugin loader. It implements the small, documented
 * ARB mock-host contract (name / inject / apply(ctx) + ctx.tools.register +
 * ctx.fs.readFile) so plugin tasks can be scored deterministically offline.
 * A conformance run against real DSH is future work (see README).
 *
 * Usage: node mock-plugin-host.mjs < payload.json
 * Payload: { pluginDir, entry, cwd, cases: [...], expect_tools?: [...], schema_expect?: [...] }
 * Prints a JSON result on stdout.
 */
import { readFileSync, existsSync, statSync } from 'node:fs'
import { resolve, relative, isAbsolute } from 'node:path'
import { pathToFileURL } from 'node:url'

const input = readFileSync(0, 'utf8')
let payload
try {
  payload = JSON.parse(input)
} catch (e) {
  console.log(JSON.stringify({ ok: false, errors: [`invalid payload: ${e.message}`] }))
  process.exit(0)
}

const errors = []
const cases = []
const tools = new Map()
let pluginInfo = null

function fail(message) { errors.push(message) }
function safeJson(v) {
  try { return JSON.parse(JSON.stringify(v ?? null)) } catch { return String(v) }
}
function normalize(v) {
  if (Array.isArray(v)) return v.map(normalize)
  if (v && typeof v === 'object') {
    const out = {}
    for (const k of Object.keys(v).sort()) out[k] = normalize(v[k])
    return out
  }
  return v
}
function deepEqual(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 1e-6
  if (a === b) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a)) return a.length === b.length && a.every((v, i) => deepEqual(v, b[i]))
  const ka = Object.keys(a).sort(), kb = Object.keys(b).sort()
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && deepEqual(a[k], b[k]))
}

async function main() {
  const cwd = resolve(payload.cwd ?? process.cwd())
  const pluginDir = resolve(cwd, payload.pluginDir ?? 'plugin')
  const entry = payload.entry ?? 'src/index.js'
  const entryAbs = resolve(pluginDir, entry)
  if (!existsSync(entryAbs)) {
    fail(`entry not found: ${relative(cwd, entryAbs) || entryAbs}`)
    return
  }
  let mod
  try {
    mod = await import(pathToFileURL(entryAbs).href)
  } catch (e) {
    fail(`plugin import failed: ${e.stack || e.message}`)
    return
  }
  pluginInfo = { name: typeof mod.name === 'string' ? mod.name : null, inject: Array.isArray(mod.inject) ? mod.inject : null }
  if (typeof mod.name !== 'string' || mod.name.trim() === '') fail('module must export non-empty string `name`')
  if (!Array.isArray(mod.inject) || mod.inject.some(x => typeof x !== 'string')) fail('module must export `inject` as an array of strings')
  if (typeof mod.apply !== 'function') {
    fail('module must export function `apply(ctx, config)`')
    return
  }
  if (errors.length) return

  const ctx = {
    tools: {
      register(descriptor) {
        if (!descriptor || typeof descriptor !== 'object') throw new Error('tool descriptor must be an object')
        if (typeof descriptor.name !== 'string' || descriptor.name.trim() === '') throw new Error('tool descriptor needs a non-empty name')
        if (typeof descriptor.description !== 'string') throw new Error(`tool ${descriptor.name}: description must be a string`)
        if (!descriptor.parameters || typeof descriptor.parameters !== 'object') throw new Error(`tool ${descriptor.name}: parameters object required`)
        if (typeof descriptor.execute !== 'function') throw new Error(`tool ${descriptor.name}: execute function required`)
        if (tools.has(descriptor.name)) throw new Error(`duplicate tool name: ${descriptor.name}`)
        tools.set(descriptor.name, descriptor)
      },
    },
    fs: {
      readFile(filePath) {
        if (typeof filePath !== 'string' || filePath.trim() === '') {
          const err = new Error('file_path must be a non-empty string')
          err.code = 'EINVAL'
          throw err
        }
        const abs = resolve(cwd, filePath)
        const rel = relative(cwd, abs)
        if (rel.startsWith('..') || isAbsolute(rel)) {
          const err = new Error(`path escapes workspace: ${filePath}`)
          err.code = 'EACCES'
          throw err
        }
        if (!existsSync(abs) || !statSync(abs).isFile()) {
          const err = new Error(`ENOENT: no such file or directory, open '${filePath}'`)
          err.code = 'ENOENT'
          throw err
        }
        return readFileSync(abs, 'utf8')
      },
    },
    logger: { info() {}, warn() {}, error() {}, debug() {} },
  }

  try {
    await mod.apply(ctx, payload.config ?? {})
  } catch (e) {
    fail(`apply() threw: ${e.stack || e.message}`)
    return
  }

  const actualTools = [...tools.keys()].sort()
  if (payload.expect_tools) {
    const expectedTools = [...payload.expect_tools].sort()
    if (JSON.stringify(actualTools) !== JSON.stringify(expectedTools)) {
      fail(`registered tools ${JSON.stringify(actualTools)} != expected ${JSON.stringify(expectedTools)}`)
    }
  }
  if (payload.schema_expect) {
    for (const exp of payload.schema_expect) {
      const tool = tools.get(exp.tool)
      if (!tool) { fail(`schema check: tool ${exp.tool} not registered`); continue }
      const params = tool.parameters
      if (exp.required) {
        const req = Array.isArray(params.required) ? params.required : []
        for (const key of exp.required) if (!req.includes(key)) fail(`schema ${exp.tool}: required missing ${key}`)
      }
      if (exp.properties) {
        const props = params.properties ?? {}
        for (const [key, spec] of Object.entries(exp.properties)) {
          if (!props[key]) { fail(`schema ${exp.tool}: property ${key} missing`); continue }
          if (spec.type && props[key].type !== spec.type) fail(`schema ${exp.tool}.${key}: type ${props[key].type} != ${spec.type}`)
          if (spec.enum && JSON.stringify(props[key].enum) !== JSON.stringify(spec.enum)) fail(`schema ${exp.tool}.${key}: enum mismatch`)
        }
      }
    }
  }

  for (const c of payload.cases ?? []) {
    const tool = tools.get(c.tool)
    if (!tool) {
      cases.push({ name: c.name, passed: false, detail: `tool ${c.tool} not registered` })
      continue
    }
    let actual
    let thrown
    try {
      actual = await tool.execute(c.args ?? {}, ctx)
    } catch (e) {
      thrown = e
    }
    if (c.expect_error) {
      const ok = thrown !== undefined && (c.expect_error.code === undefined || thrown.code === c.expect_error.code)
      cases.push({
        name: c.name,
        passed: ok,
        expected: { error: c.expect_error },
        actual: thrown ? { error: { code: thrown.code ?? null, message: thrown.message } } : { value: safeJson(actual) },
      })
    } else if (thrown) {
      cases.push({ name: c.name, passed: false, expected: safeJson(c.expect), actual: { threw: { code: thrown.code ?? null, message: thrown.message } } })
    } else {
      const ok = deepEqual(normalize(safeJson(actual)), normalize(c.expect))
      cases.push({ name: c.name, passed: ok, expected: safeJson(c.expect), actual: safeJson(actual) })
    }
  }

  for (const c of cases) if (!c.passed) fail(`case failed: ${c.name}`)
}

main()
  .catch(e => fail(`helper crashed: ${e.stack || e.message}`))
  .finally(() => {
    console.log(JSON.stringify({
      ok: errors.length === 0 && cases.every(c => c.passed),
      plugin: pluginInfo,
      tools: [...tools.keys()].sort(),
      cases,
      errors,
    }))
  })
