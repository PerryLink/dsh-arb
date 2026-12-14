/**
 * Shared deterministic utilities for DSH-ARB (no third-party dependencies).
 * Node >= 22, ESM.
 */
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync, existsSync, rmSync, cpSync } from 'node:fs'
import { dirname, join, relative, sep, posix } from 'node:path'

export const ARB_VERSION = '0.1.0-mvp'
export const SCHEMA_VERSION = 'arb-mvp-0.1'

export function sha256(input) {
  return createHash('sha256').update(input).digest('hex')
}

export function sha256File(file) {
  return sha256(readFileSync(file))
}

export function toPosix(p) {
  return p.split(sep).join('/')
}

/** Stable recursive JSON stringify (object keys sorted) for spec hashes. */
export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']'
  const keys = Object.keys(value).sort()
  return '{' + keys.map(k => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}'
}

/** List files under dir as sorted posix relative paths. */
export function listFiles(dir, { includeDirs = false } = {}) {
  if (!existsSync(dir)) return []
  const out = []
  const walk = (abs, rel) => {
    const entries = readdirSync(abs, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
    for (const e of entries) {
      const childRel = rel ? `${rel}/${e.name}` : e.name
      const childAbs = join(abs, e.name)
      if (e.isDirectory()) {
        if (includeDirs) out.push(childRel + '/')
        walk(childAbs, childRel)
      } else if (e.isFile()) {
        out.push(childRel)
      }
    }
  }
  walk(dir, '')
  return out.sort()
}

/** Convert a glob (supports *, **, ?) to a RegExp over posix paths. */
export function globToRegExp(pattern) {
  let re = '^'
  let i = 0
  while (i < pattern.length) {
    const c = pattern[i]
    if (c === '*') {
      if (pattern[i + 1] === '*') {
        if (pattern[i + 2] === '/') {
          re += '(?:[^/]+/)*'
          i += 3
        } else {
          re += '.*'
          i += 2
        }
      } else {
        re += '[^/]*'
        i += 1
      }
    } else if (c === '?') {
      re += '[^/]'
      i += 1
    } else {
      re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&')
      i += 1
    }
  }
  re += '$'
  return new RegExp(re)
}

export function matchesAny(path, patterns) {
  if (!patterns || patterns.length === 0) return false
  const p = toPosix(path)
  return patterns.some(pat => globToRegExp(toPosix(pat)).test(p))
}

export function deepEqual(a, b, { numericTolerance = 0 } = {}) {
  if (typeof a === 'number' && typeof b === 'number') {
    if (Number.isNaN(a) && Number.isNaN(b)) return true
    if (numericTolerance > 0) return Math.abs(a - b) <= numericTolerance
    return Object.is(a, b)
  }
  if (a === b) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false
    return a.every((v, i) => deepEqual(v, b[i], { numericTolerance }))
  }
  const ka = Object.keys(a).sort()
  const kb = Object.keys(b).sort()
  if (ka.length !== kb.length) return false
  return ka.every((k, i) => k === kb[i] && deepEqual(a[k], b[k], { numericTolerance }))
}

/**
 * Recursive "actual contains expected". Objects: every expected key must match.
 * Arrays: every expected element must appear somewhere in actual (order-insensitive, multiset-ish).
 */
export function subsetMatch(actual, expected, { numericTolerance = 0 } = {}) {
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual)) return false
    return expected.every(exp => actual.some(act => subsetMatch(act, exp, { numericTolerance })))
  }
  if (expected !== null && typeof expected === 'object') {
    if (actual === null || typeof actual !== 'object' || Array.isArray(actual)) return false
    return Object.entries(expected).every(([k, v]) => k in actual && subsetMatch(actual[k], v, { numericTolerance }))
  }
  return deepEqual(actual, expected, { numericTolerance })
}

export function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'))
}

export function writeJson(file, value, { pretty = true } = {}) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, pretty ? JSON.stringify(value, null, 2) + '\n' : JSON.stringify(value) + '\n')
}

export function writeText(file, text) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
}

export function writeJsonl(file, records) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, records.map(r => JSON.stringify(r)).join('\n') + '\n')
}

export function readJsonlFile(file) {
  return readFileSync(file, 'utf8').split('\n').filter(l => l.trim()).map((l, i) => {
    try { return JSON.parse(l) } catch (e) { throw new Error(`invalid JSONL at ${file}:${i + 1}: ${e.message}`) }
  })
}

export function parsePointer(pointer) {
  if (pointer === '' || pointer === null || pointer === undefined) return []
  const parts = []
  const re = /[^.[\]]+|\[(\d+)\]/g
  let m
  while ((m = re.exec(pointer)) !== null) {
    if (m[1] !== undefined) parts.push(Number(m[1]))
    else parts.push(m[0])
  }
  return parts
}

export function getPointer(value, pointer) {
  let cur = value
  for (const key of parsePointer(pointer)) {
    if (cur === null || cur === undefined) return { found: false, value: undefined }
    cur = cur[key]
  }
  return { found: true, value: cur }
}

export function setPointer(obj, pointer, value) {
  const parts = parsePointer(pointer)
  if (parts.length === 0) throw new Error('empty pointer')
  let cur = obj
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i]
    if (cur[key] === undefined || cur[key] === null) cur[key] = typeof parts[i + 1] === 'number' ? [] : {}
    cur = cur[key]
  }
  cur[parts[parts.length - 1]] = value
}

export function rmrf(dir) {
  rmSync(dir, { recursive: true, force: true })
}

export function copyDir(src, dst) {
  cpSync(src, dst, { recursive: true })
}

/** Ensure a directory is inside an allowed root (refuse path traversal). */
export function resolveInside(root, rel) {
  const abs = join(root, rel)
  const relCheck = relative(root, abs)
  if (relCheck.startsWith('..') || relCheck.includes(`..${sep}`)) throw new Error(`path escapes root: ${rel}`)
  return abs
}

export function newSeq() {
  let n = 0
  return () => ++n
}

export { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync, statSync, dirname, join, relative, sep, posix }
