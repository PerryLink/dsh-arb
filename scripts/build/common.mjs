/** Build-time helpers for DSH-ARB fixtures and reference solutions. */
import { spawnSync } from 'node:child_process'
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
export const ARB_ROOT = join(here, '..', '..')
const OFFICE_GEN = join(here, 'office_gen.py')

/** Deterministic 32-bit PRNG (mulberry32). */
export function mulberry32(seed) {
  let a = seed >>> 0
  return function () {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function rngInt(rng, min, max) {
  return Math.floor(rng() * (max - min + 1)) + min
}

export function pick(rng, arr) {
  return arr[Math.floor(rng() * arr.length)]
}

export function writeFiles(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(root, rel)
    mkdirSync(dirname(abs), { recursive: true })
    writeFileSync(abs, content)
  }
}

export function runPythonOffice(payload) {
  const r = spawnSync('python3', [OFFICE_GEN], {
    input: JSON.stringify(payload),
    encoding: 'utf8',
    timeout: 120000,
  })
  if (r.status !== 0) {
    throw new Error(`office_gen.py failed (${r.status}): ${r.stderr || r.stdout}`)
  }
  return r
}

export function makeXlsx(root, rel, spec) {
  const path = join(root, rel)
  mkdirSync(dirname(path), { recursive: true })
  runPythonOffice({ op: 'xlsx', path, spec })
}

export function makeDocx(root, rel, spec) {
  const path = join(root, rel)
  mkdirSync(dirname(path), { recursive: true })
  runPythonOffice({ op: 'docx', path, spec })
}

export function makePptx(root, rel, spec) {
  const path = join(root, rel)
  mkdirSync(dirname(path), { recursive: true })
  runPythonOffice({ op: 'pptx', path, spec })
}

/**
 * Minimal valid PDF 1.4 with Latin-1 text lines (Helvetica), uncompressed.
 * Deliberately simple so fixtures are reproducible without binary templates.
 */
export function makePdf(lines) {
  const esc = s => String(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
  const text = 'BT /F1 11 Tf 50 760 Td 15 TL\n' + lines.map(l => `(${esc(l)}) Tj T*`).join('\n') + '\nET'
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(text, 'latin1')} >>\nstream\n${text}\nendstream`,
  ]
  const chunks = [Buffer.from('%PDF-1.4\n', 'latin1')]
  const offsets = [0]
  let size = chunks[0].length
  objs.forEach((body, i) => {
    offsets.push(size)
    const buf = Buffer.from(`${i + 1} 0 obj\n${body}\nendobj\n`, 'latin1')
    chunks.push(buf)
    size += buf.length
  })
  const xrefOffset = size
  let xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`
  for (let i = 1; i <= objs.length; i++) xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`
  xref += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  chunks.push(Buffer.from(xref, 'latin1'))
  return Buffer.concat(chunks)
}

export const sleep = ms => new Promise(r => setTimeout(r, ms))
