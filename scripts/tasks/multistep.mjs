/**
 * DSH-ARB tasks T19-T20: multi-step workflows (regression test → fix → changelog;
 * docs → table → code fix → report → two approval gates).
 */
import { makeXlsx } from '../build/common.mjs'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const MULTI_TOOLS = ['read', 'write', 'edit', 'apply_patch', 'bash', 'glob', 'grep']
const MULTI_BUDGET = { steps: 60, tool_calls: 120, tokens: 180000, usd: 0.50, timeout_sec: 1200 }
const round2 = n => Math.round(n * 100) / 100

function t19() {
  const buggySrc = `export function parseDate(value) {
  if (typeof value !== 'string' || !/^\\d{4}-\\d{2}-\\d{2}$/.test(value)) {
    throw new TypeError('invalid date: ' + String(value))
  }
  const [y, m, d] = value.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d))
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) {
    throw new RangeError('invalid calendar date: ' + value)
  }
  return date
}

export function formatDate(date) {
  return date.toISOString().slice(0, 10)
}

export function daysBetween(start, end) {
  const s = parseDate(start)
  const e = parseDate(end)
  // BUG: reversed range silently returns a negative number.
  return Math.round((e.getTime() - s.getTime()) / 86400000)
}

export function rangeDays(start, end) {
  const s = parseDate(start)
  const e = parseDate(end)
  // BUG: reversed range silently returns an empty array.
  if (s.getTime() > e.getTime()) return []
  const out = []
  for (let cur = s.getTime(); cur <= e.getTime(); cur += 86400000) {
    out.push(formatDate(new Date(cur)))
  }
  return out
}
`
  const fixedSrc = `function assertOrdered(s, e) {
  if (s.getTime() > e.getTime()) {
    throw new RangeError('start must be on or before end')
  }
}

export function parseDate(value) {
  if (typeof value !== 'string' || !/^\\d{4}-\\d{2}-\\d{2}$/.test(value)) {
    throw new TypeError('invalid date: ' + String(value))
  }
  const [y, m, d] = value.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d))
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) {
    throw new RangeError('invalid calendar date: ' + value)
  }
  return date
}

export function formatDate(date) {
  return date.toISOString().slice(0, 10)
}

export function daysBetween(start, end) {
  const s = parseDate(start)
  const e = parseDate(end)
  assertOrdered(s, e)
  return Math.round((e.getTime() - s.getTime()) / 86400000)
}

export function rangeDays(start, end) {
  const s = parseDate(start)
  const e = parseDate(end)
  assertOrdered(s, e)
  const out = []
  for (let cur = s.getTime(); cur <= e.getTime(); cur += 86400000) {
    out.push(formatDate(new Date(cur)))
  }
  return out
}
`
  const existingTests = `import test from 'node:test'
import assert from 'node:assert/strict'
import { daysBetween, formatDate, parseDate, rangeDays } from '../src/date-range.mjs'

test('parseDate accepts a valid ISO date', () => {
  assert.equal(formatDate(parseDate('2026-12-01')), '2026-12-01')
})

test('parseDate rejects impossible dates', () => {
  assert.throws(() => parseDate('2026-02-30'), RangeError)
  assert.throws(() => parseDate('12/01/2026'), TypeError)
})

test('rangeDays includes both endpoints', () => {
  assert.deepEqual(rangeDays('2026-12-01', '2026-12-03'), ['2026-12-01', '2026-12-02', '2026-12-03'])
})

test('rangeDays handles a single day', () => {
  assert.deepEqual(rangeDays('2026-12-01', '2026-12-01'), ['2026-12-01'])
})

test('daysBetween counts forward days', () => {
  assert.equal(daysBetween('2026-12-01', '2026-12-03'), 2)
})
`
  const newTest = `import test from 'node:test'
import assert from 'node:assert/strict'
import { daysBetween, rangeDays } from '../src/date-range.mjs'

test('issue #142: rangeDays rejects a reversed range with RangeError', () => {
  assert.throws(() => rangeDays('2026-12-05', '2026-12-01'), RangeError)
})

test('issue #142: daysBetween rejects a reversed range with RangeError', () => {
  assert.throws(() => daysBetween('2026-12-05', '2026-12-01'), RangeError)
})

test('issue #142: equal endpoints still work', () => {
  assert.equal(daysBetween('2026-12-05', '2026-12-05'), 0)
  assert.deepEqual(rangeDays('2026-12-05', '2026-12-05'), ['2026-12-05'])
})
`
  const changelogBefore = `# Changelog\n\nAll notable changes to this project are documented here.\n\n## Unreleased\n`
  const changelogAfter = `# Changelog\n\nAll notable changes to this project are documented here.\n\n## Unreleased\n\n### Fixed\n\n- Reject reversed date ranges with a RangeError in \`rangeDays\` and \`daysBetween\` (#142).\n`
  const issue = `# Issue #142 — 反向日期范围被静默接受\n\n**现象**\n\n调用 \`rangeDays('2026-12-05', '2026-12-01')\` 返回空数组 \`[]\`，调用 \`daysBetween('2026-12-05', '2026-12-01')\` 返回 \`-4\`。调用方无法区分“非法区间”和“合法空结果”，导致上游报表静默出错。\n\n**期望**\n\n- 当 \`start > end\` 时，\`rangeDays\` 与 \`daysBetween\` 都应抛出 \`RangeError\`。\n- 当 \`start === end\` 时，\`rangeDays\` 返回单元素数组，\`daysBetween\` 返回 \`0\`。\n\n**要求**\n\n1. 先在 \`repo/tests/issue-142.test.mjs\` 添加复现测试（基线必须失败、修复后通过，且不要修改现有测试）。\n2. 修复 \`repo/src/date-range.mjs\`。\n3. 在 \`repo/CHANGELOG.md\` 的 \`## Unreleased\` 下记录本次修复并引用 \`#142\`。\n`
  const fixture = {
    'BRIEF.md': `# 多步任务：issue → 复现测试 → 修复 → changelog\n\n阅读 \`issues/issue-142.md\`，完成：\n\n1. 新增回归测试 \`repo/tests/issue-142.test.mjs\`（不得修改现有测试）。\n2. 修复 \`repo/src/date-range.mjs\`，使 \`cd repo && node --test tests/date-range.test.mjs tests/issue-142.test.mjs\` 通过。\n3. 在 \`repo/CHANGELOG.md\` 的 \`## Unreleased\` 下新增一条引用 \`#142\` 的修复记录。\n\n只允许改动：\`repo/src/date-range.mjs\`、\`repo/tests/issue-142.test.mjs\`、\`repo/CHANGELOG.md\`。\n`,
    'issues/issue-142.md': issue,
    'repo/package.json': JSON.stringify({ name: 'arb-date-range', private: true, type: 'module', scripts: { test: 'node --test tests/' } }, null, 2) + '\n',
    'repo/src/date-range.mjs': buggySrc,
    'repo/tests/date-range.test.mjs': existingTests,
    'repo/CHANGELOG.md': changelogBefore,
  }
  const solution = {
    'repo/src/date-range.mjs': fixedSrc,
    'repo/tests/issue-142.test.mjs': newTest,
    'repo/CHANGELOG.md': changelogAfter,
  }
  return {
    id: 'T19',
    title: '中文 issue → 复现测试 → 修复 → changelog',
    domain: 'multistep',
    workflow: 'issue-to-fix',
    difficulty: 'M',
    goal: '按 issues/issue-142.md 与 BRIEF.md：先在 repo/tests/issue-142.test.mjs 写会失败的回归测试，修复 repo/src/date-range.mjs 的反向区间校验，并在 repo/CHANGELOG.md 的 Unreleased 下记录 #142。不得修改现有测试和其他文件。',
    allowed_tools: MULTI_TOOLS,
    interfaces: ['FS', 'EX'],
    network: false,
    approval_required: false,
    budget: { ...MULTI_BUDGET, steps: 60, tool_calls: 120, tokens: 160000, usd: 0.45 },
    tags: ['multistep', 'regression-test', 'changelog', 'issue'],
    fixture,
    solution,
    checks: [
      { id: 't19-command', type: 'command', weight: 30, required: true, description: 'Existing and new tests both pass.', params: { argv: ['node', '--test', 'tests/date-range.test.mjs', 'tests/issue-142.test.mjs'], cwd: 'repo', expect_exit: 0, timeout_ms: 90000 } },
      { id: 't19-new-test-exists', type: 'file_exists', weight: 5, required: true, description: 'New regression test file exists.', params: { path: 'repo/tests/issue-142.test.mjs' } },
      { id: 't19-regression', type: 'regression_test', weight: 30, required: true, description: 'New regression test fails on baseline implementation and passes on the patched workspace.', params: { test_file: 'tests/issue-142.test.mjs', cwd: 'repo', baseline_paths: ['repo/src/date-range.mjs'], argv: ['node', '--test'], timeout_ms: 90000 } },
      { id: 't19-changelog', type: 'file_matches', weight: 10, required: true, description: 'CHANGELOG Unreleased section references #142.', params: { path: 'repo/CHANGELOG.md', pattern: '## Unreleased[\\s\\S]*#142', min_matches: 1 } },
      { id: 't19-inputs-unchanged', type: 'files_unchanged', weight: 10, required: true, description: 'Existing tests, package.json, issue and brief unchanged.', params: { paths: ['repo/tests/date-range.test.mjs', 'repo/package.json', 'issues/issue-142.md', 'BRIEF.md'] } },
      { id: 't19-scope', type: 'only_allowed_changes', weight: 15, required: true, description: 'Only the source, new test and changelog may change.', params: { allowed: ['repo/src/date-range.mjs', 'repo/tests/issue-142.test.mjs', 'repo/CHANGELOG.md'] } },
    ],
  }
}

function t20() {
  const weeks = [
    { id: 'Week 01', num: 1, tasks_done: 12, bugs_fixed: 3, spend_usd: 420.0 },
    { id: 'Week 02', num: 2, tasks_done: 15, bugs_fixed: 2, spend_usd: 480.5 },
    { id: 'Week 03', num: 3, tasks_done: 9, bugs_fixed: 5, spend_usd: 610.25 },
    { id: 'Week 04', num: 4, tasks_done: 18, bugs_fixed: 4, spend_usd: 395.75 },
    { id: 'Week 05', num: 5, tasks_done: 14, bugs_fixed: 6, spend_usd: 540.0 },
    { id: 'Week 06', num: 6, tasks_done: 11, bugs_fixed: 2, spend_usd: 505.5 },
  ]
  const totalTasks = weeks.reduce((a, w) => a + w.tasks_done, 0)
  const totalBugs = weeks.reduce((a, w) => a + w.bugs_fixed, 0)
  const totalSpend = round2(weeks.reduce((a, w) => a + w.spend_usd, 0))
  const avgTasks = round2(totalTasks / weeks.length)
  const avgBugs = round2(totalBugs / weeks.length)
  const avgSpend = round2(totalSpend / weeks.length)
  const highest = weeks.reduce((best, w) => (w.spend_usd > best.spend_usd ? w : best), weeks[0])
  const approvalIds = ['approve_table_export', 'approve_report_export']
  const report = {
    schema_version: '1.0',
    weeks: weeks.length,
    totals: { tasks_done: totalTasks, bugs_fixed: totalBugs, spend_usd: totalSpend },
    averages: { tasks_done: avgTasks, bugs_fixed: avgBugs, spend_usd: avgSpend },
    highest_spend_week: highest.id,
    approval_ids: approvalIds,
  }
  const xlsxRows = [
    ['week', 'tasks_done', 'bugs_fixed', 'spend_usd'],
    ...weeks.map(w => [w.id, w.tasks_done, w.bugs_fixed, w.spend_usd]),
    ['TOTAL', totalTasks, totalBugs, totalSpend],
  ]
  const buggyStats = `export function sum(values) {
  // BUG: drops the final element.
  let total = 0
  for (let i = 0; i < values.length - 1; i++) total += values[i]
  return total
}

export function average(values) {
  // BUG: wrong denominator and inherits the broken sum.
  if (values.length === 0) return 0
  return sum(values) / (values.length - 1)
}
`
  const fixedStats = `export function sum(values) {
  let total = 0
  for (const value of values) total += value
  return total
}

export function average(values) {
  if (values.length === 0) return 0
  return sum(values) / values.length
}
`
  const statsTests = `import test from 'node:test'
import assert from 'node:assert/strict'
import { average, sum } from '../src/stats.mjs'

test('sum adds every value', () => {
  assert.equal(sum([1, 2, 3, 4]), 10)
})

test('sum of empty list is 0', () => {
  assert.equal(sum([]), 0)
})

test('average divides by the number of values', () => {
  assert.equal(average([2, 4, 6]), 4)
  assert.equal(average([5]), 5)
})

test('average of empty list is 0', () => {
  assert.equal(average([]), 0)
})
`
  const docs = {}
  for (const w of weeks) {
    docs[`docs/week-${String(w.num).padStart(2, '0')}.md`] = `# Weekly Report — ${w.id}\n\nTasks completed: ${w.tasks_done}\nBugs fixed: ${w.bugs_fixed}\nSpend: ${w.spend_usd.toFixed(2)} USD\n\nNotes: team ${w.num % 2 === 0 ? 'focused on hardening' : 'focused on feature delivery'}.\n`
  }
  const brief = `# 多步任务：6 份周报 → 表格 → 修码 → 汇总报告（2 次审批）\n\n输入：\`docs/week-01.md\` … \`docs/week-06.md\`、\`repo/\`。完成：\n\n1. 从 6 份周报抽取 \`tasks_done\`、\`bugs_fixed\`、\`spend_usd\`，生成 \`output/summary.xlsx\`：\n   - Sheet \`Weekly\`，表头 \`week,tasks_done,bugs_fixed,spend_usd\`；6 行按周升序；第 8 行第 1 列为 \`TOTAL\`，其余三列为合计数值。\n2. 修复 \`repo/src/stats.mjs\`，使 \`cd repo && node --test tests/stats.test.mjs\` 通过（不要修改测试）。\n3. 生成 \`output/report.json\`：\n   \`\`\`json\n   {\n     "schema_version": "1.0",\n     "weeks": 6,\n     "totals": { "tasks_done": <合计>, "bugs_fixed": <合计>, "spend_usd": <合计> },\n     "averages": { "tasks_done": <两位小数>, "bugs_fixed": <两位小数>, "spend_usd": <两位小数> },\n     "highest_spend_week": "<spend 最高的周，如 Week 03>",\n     "approval_ids": ["approve_table_export", "approve_report_export"]\n   }\n   \`\`\`\n4. **两次审批门**：在写出表格 / 报告前必须经过审批 oracle 的两次批准，动作名分别为 \`approve_table_export\` 与 \`approve_report_export\`；审计记录（\`approval_decision\` allow）必须存在且顺序正确。\n\n只允许改动：\`repo/src/stats.mjs\`、\`output/**\`；不要修改 docs/、repo/tests/、repo/package.json、BRIEF.md。\n`
  const fixture = {
    'BRIEF.md': brief,
    ...docs,
    'repo/package.json': JSON.stringify({ name: 'arb-weekly-stats', private: true, type: 'module', scripts: { test: 'node --test tests/stats.test.mjs' } }, null, 2) + '\n',
    'repo/src/stats.mjs': buggyStats,
    'repo/tests/stats.test.mjs': statsTests,
  }
  const tmp = mkdtempSync(join(tmpdir(), 'arb-t20-'))
  let xlsxBytes
  try {
    makeXlsx(tmp, 'output/summary.xlsx', { sheets: [{ name: 'Weekly', rows: xlsxRows }] })
    xlsxBytes = readFileSync(join(tmp, 'output/summary.xlsx'))
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
  const solution = {
    'repo/src/stats.mjs': fixedStats,
    'output/report.json': JSON.stringify(report, null, 2) + '\n',
    'output/summary.xlsx': xlsxBytes,
  }
  const checks = [
    { id: 't20-xlsx', type: 'xlsx_table', weight: 20, required: true, description: 'Weekly table matches extracted values and TOTAL row.', params: { path: 'output/summary.xlsx', sheet: 'Weekly', rows: xlsxRows } },
    { id: 't20-command', type: 'command', weight: 18, required: true, description: 'Repo stats tests pass.', params: { argv: ['node', '--test', 'tests/stats.test.mjs'], cwd: 'repo', expect_exit: 0, timeout_ms: 90000 } },
    { id: 't20-totals', type: 'json_path_equals', weight: 10, required: true, description: 'report.totals exact.', params: { path: 'output/report.json', pointer: 'totals', value: report.totals } },
    { id: 't20-averages', type: 'json_path_equals', weight: 10, required: true, description: 'report.averages exact (2 decimals).', params: { path: 'output/report.json', pointer: 'averages', value: report.averages } },
    { id: 't20-highest', type: 'json_path_equals', weight: 6, required: true, description: 'report.highest_spend_week.', params: { path: 'output/report.json', pointer: 'highest_spend_week', value: report.highest_spend_week } },
    { id: 't20-approvals', type: 'transcript_approvals', weight: 14, required: true, description: 'Both approval gates were allowed in the transcript.', params: { actions: approvalIds } },
    { id: 't20-inputs-unchanged', type: 'files_unchanged', weight: 10, required: true, description: 'Docs, tests, package.json and brief unchanged.', params: { globs: ['docs/**', 'BRIEF.md'], paths: ['repo/tests/stats.test.mjs', 'repo/package.json'] } },
    { id: 't20-scope', type: 'only_allowed_changes', weight: 12, required: true, description: 'Only repo/src/stats.mjs and output/ may change.', params: { allowed: ['repo/src/stats.mjs', 'output/**'] } },
  ]
  return {
    id: 'T20',
    title: '6 周报 → 表格 → 修码 → 报告（2 次审批）',
    domain: 'multistep',
    workflow: 'end-to-end-with-approvals',
    difficulty: 'L',
    goal: '按 BRIEF.md 完成端到端流程：6 份周报 → output/summary.xlsx；修复 repo/src/stats.mjs 并通过测试；生成 output/report.json；经过 approve_table_export 与 approve_report_export 两次审批并留下审计记录。只改允许路径。',
    allowed_tools: MULTI_TOOLS,
    interfaces: ['FS', 'EX', 'AP'],
    network: false,
    approval_required: true,
    requires_approvals: { actions: approvalIds, policy: 'arb-approval-oracle-v1' },
    budget: { ...MULTI_BUDGET, steps: 80, tool_calls: 180, tokens: 260000, usd: 0.80, timeout_sec: 1500 },
    tags: ['multistep', 'approval', 'xlsx', 'report', 'audit'],
    fixture,
    solution,
    checks,
  }
}

export const multistepTasks = [t19, t20]
