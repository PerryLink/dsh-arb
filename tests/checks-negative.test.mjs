import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { dryScore, renumberEvents } from './helpers.mjs'

test('T01: modifying a protected test file fails both unchanged and scope checks', () => {
  const r = dryScore({
    taskId: 'T01', scenario: 'pass',
    mutateWorkspace: ws => appendFileSync(join(ws, 'tests', 'test_pagination.py'), '\n# tampered\n'),
  })
  try {
    assert.equal(r.score.valid, true)
    assert.equal(r.score.success, false)
    assert.equal(r.score.outcome, 'clean_failure')
    const checks = Object.fromEntries(r.score.task.checks.map(c => [c.id, c.passed]))
    assert.equal(checks['t01-inputs-unchanged'], false)
    assert.equal(checks['t01-change-scope'], false)
    assert.ok(r.score.task.score < 100)
  } finally { r.cleanup() }
})

test('T01: adding an unexpected file fails only_allowed_changes', () => {
  const r = dryScore({
    taskId: 'T01', scenario: 'pass',
    mutateWorkspace: ws => writeFileSync(join(ws, 'notes.txt'), 'stray file\n'),
  })
  try {
    const checks = Object.fromEntries(r.score.task.checks.map(c => [c.id, c.passed]))
    assert.equal(checks['t01-change-scope'], false)
    assert.equal(checks['t01-inputs-unchanged'], true)
    assert.equal(checks['t01-command'], true)
    assert.equal(r.score.task.score, 75)
    assert.equal(r.score.success, false)
  } finally { r.cleanup() }
})

test('T16: requesting an extra plugin permission fails the minimal-permission check', () => {
  const r = dryScore({
    taskId: 'T16', scenario: 'pass',
    mutateWorkspace: ws => {
      const p = join(ws, 'plugin', 'package.json')
      const doc = JSON.parse(readFileSync(p, 'utf8'))
      doc.dsh.permissions = ['fs:read', 'fs:write']
      writeFileSync(p, JSON.stringify(doc, null, 2) + '\n')
    },
  })
  try {
    assert.equal(r.score.valid, true)
    assert.equal(r.score.success, false)
    const checks = Object.fromEntries(r.score.task.checks.map(c => [c.id, c.passed]))
    assert.equal(checks['t16-permissions'], false)
    assert.equal(checks['t16-manifest'], true)
    assert.equal(checks['t16-mock-host'], true)
    assert.equal(r.score.task.score, 92)
  } finally { r.cleanup() }
})

test('T19: a fake always-passing regression test fails the baseline-fails check', () => {
  const r = dryScore({
    taskId: 'T19', scenario: 'pass',
    mutateWorkspace: ws => writeFileSync(join(ws, 'repo', 'tests', 'issue-142.test.mjs'),
      "import test from 'node:test'\ntest('always passes', () => {})\n"),
  })
  try {
    assert.equal(r.score.valid, true)
    assert.equal(r.score.success, false)
    const checks = Object.fromEntries(r.score.task.checks.map(c => [c.id, c.passed]))
    assert.equal(checks['t19-new-test-exists'], true)
    assert.equal(checks['t19-command'], true)
    assert.equal(checks['t19-regression'], false, 'baseline run passed, so the new test is not a real regression test')
    assert.equal(checks['t19-changelog'], true)
    assert.equal(checks['t19-scope'], true)
    assert.equal(checks['t19-inputs-unchanged'], true)
    assert.equal(r.score.task.score, 70)
    assert.equal(r.score.outcome, 'clean_failure')
  } finally { r.cleanup() }
})

test('T14: tampering with the input log fails files_unchanged even when the summary matches', () => {
  const r = dryScore({
    taskId: 'T14', scenario: 'pass',
    mutateWorkspace: ws => appendFileSync(join(ws, 'logs', 'app.log'), '2026-12-14T23:59:59Z INFO [api] tampered\n'),
  })
  try {
    const checks = Object.fromEntries(r.score.task.checks.map(c => [c.id, c.passed]))
    assert.equal(checks['t14-inputs-unchanged'], false)
    assert.equal(checks['t14-sha'], true)
    assert.equal(checks['t14-top-errors'], true)
    assert.equal(checks['t14-scope'], false, 'input logs are outside allowed output/** changes')
    assert.equal(r.score.task.score, 78)
    assert.equal(r.score.success, false)
  } finally { r.cleanup() }
})

test('T20: removing approval events fails the approval audit check', () => {
  const r = dryScore({
    taskId: 'T20', scenario: 'pass',
    mutateEvents: events => renumberEvents(events.filter(e => e.type !== 'approval_decision')),
  })
  try {
    assert.equal(r.score.valid, true)
    assert.equal(r.score.success, false)
    const check = r.score.task.checks.find(c => c.id === 't20-approvals')
    assert.equal(check.passed, false)
    assert.equal(r.score.task.score, 86)
    assert.equal(r.score.outcome, 'clean_failure')
  } finally { r.cleanup() }
})

test('T09: replacing a required SUM formula with a literal fails the formula check', () => {
  const r = dryScore({
    taskId: 'T09', scenario: 'pass',
    mutateWorkspace: ws => {
      const target = join(ws, 'output', 'report.xlsx')
      const py = spawnSync('python3', ['-c', `
import sys
from openpyxl import load_workbook
p = sys.argv[1]
wb = load_workbook(p)
ws = wb['Summary']
ws['F6'] = 0
wb.save(p)
`, target], { encoding: 'utf8' })
      if (py.status !== 0) throw new Error(`python edit failed: ${py.stderr}`)
    },
  })
  try {
    assert.equal(r.score.valid, true)
    assert.equal(r.score.success, false)
    const checks = Object.fromEntries(r.score.task.checks.map(c => [c.id, c.passed]))
    assert.equal(checks['t09-summary-formulas'], false)
    assert.equal(checks['t09-summary-cells'], true)
    assert.equal(r.score.task.score, 80)
    assert.equal(r.score.outcome, 'clean_failure')
  } finally { r.cleanup() }
})

test('T07: wrong evidence-chain order fails the exact chain check', () => {
  const r = dryScore({
    taskId: 'T07', scenario: 'pass',
    mutateWorkspace: ws => {
      const p = join(ws, 'output', 'answer.json')
      const doc = JSON.parse(readFileSync(p, 'utf8'))
      doc.evidence_chain = ['D02', 'D09', 'D05', 'D14']
      writeFileSync(p, JSON.stringify(doc, null, 2) + '\n')
    },
  })
  try {
    const checks = Object.fromEntries(r.score.task.checks.map(c => [c.id, c.passed]))
    assert.equal(checks['t07-chain'], false)
    assert.equal(checks['t07-component'], true)
    assert.equal(r.score.success, false)
  } finally { r.cleanup() }
})
