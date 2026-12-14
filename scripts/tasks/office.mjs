/**
 * DSH-ARB tasks T09-T12: Office workflows (xlsx / docx / pptx / PDF→xlsx+docx).
 * Fixtures and reference outputs are generated deterministically at build time.
 */
import { makeXlsx, makeDocx, makePptx, makePdf, mulberry32, rngInt, writeFiles } from '../build/common.mjs'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const OFFICE_TOOLS = ['read', 'write', 'edit', 'apply_patch', 'bash', 'glob', 'grep']
const OFFICE_BUDGET = { steps: 40, tool_calls: 90, tokens: 110000, usd: 0.30, timeout_sec: 900 }

const round2 = n => Math.round(n * 100) / 100

function fmt2(n) {
  return round2(n).toFixed(2)
}

function withCommas(intStr) {
  return intStr.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

function fmtMoney(cents) {
  const sign = cents < 0 ? '-' : ''
  const abs = Math.abs(cents)
  const whole = Math.floor(abs / 100)
  const frac = String(abs % 100).padStart(2, '0')
  return `${sign}CNY ${withCommas(String(whole))}.${frac}`
}

function tempBuildDir() {
  return mkdtempSync(join(tmpdir(), 'arb-office-build-'))
}

/** Build fixture + solution files for a task that needs binary Office artifacts. */
function buildOfficeFiles(prefix, fixture, solution) {
  const dir = tempBuildDir()
  try {
    const fdir = join(dir, 'fixture')
    const sdir = join(dir, 'solution')
    writeFiles(fdir, fixture)
    writeFiles(sdir, { ...fixture, ...solution })
    const fFiles = {}, sFiles = {}
    const walk = (root, rel, out) => {
      for (const entry of readdirSyncSorted(join(root, rel))) {
        const r = rel ? `${rel}/${entry}` : entry
        if (entry.endsWith('/')) { out[r] = { dir: true }; walk(root, r, out) } else {
          out[r] = readFileSync(join(root, r))
        }
      }
    }
    // Only capture files created by binary writers (not already in fixture/solution maps).
    const known = new Set([...Object.keys(fixture), ...Object.keys(solution)])
    for (const d of [fdir, sdir]) {
      walk(d, '', d === fdir ? fFiles : sFiles)
    }
    const outFixture = { ...fixture }
    const outSolution = { ...solution }
    for (const [rel, buf] of Object.entries(fFiles)) {
      if (!known.has(rel) && !rel.endsWith('/')) outFixture[rel] = buf
    }
    for (const [rel, buf] of Object.entries(sFiles)) {
      if (!known.has(rel) && !rel.endsWith('/')) outSolution[rel] = buf
    }
    return { fixture: outFixture, solution: outSolution }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

import { readdirSync } from 'node:fs'
function readdirSyncSorted(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(e => (e.isDirectory() ? e.name + '/' : e.name))
  } catch { return [] }
}

// ---------------------------------------------------------------------------
// T09 — clean CSV + pivot + formulas in xlsx
// ---------------------------------------------------------------------------
function t09() {
  const regions = ['east', 'north', 'south', 'west']
  const categories = ['books', 'electronics', 'home', 'outdoor']
  const rng = mulberry32(9009)
  const cleanLogical = []
  for (let i = 0; i < 40; i++) {
    const region = regions[i % 4]
    const category = categories[Math.floor(i / 4) % 4]
    const amountCents = 1000 + rngInt(rng, 0, 44999)
    const status = i % 3 === 0 ? 'shipped' : 'paid'
    const day = String(1 + (i % 28)).padStart(2, '0')
    cleanLogical.push({
      order_id: `ORD-${String(1001 + i)}`,
      region,
      category,
      amount: (amountCents / 100).toFixed(2),
      status,
      date: `2026-11-${day}`,
    })
  }
  // Raw rows: 4 clean rows get whitespace padding, 5 duplicate ids (later in file), 8 cancelled/refunded.
  const raw = []
  cleanLogical.forEach((r, i) => {
    if (i === 2 || i === 9 || i === 17 || i === 30) {
      raw.push({ ...r, region: ` ${r.region} `, category: ` ${r.category} `, amount: ` ${r.amount} `, status: ` ${r.status} ` })
    } else {
      raw.push({ ...r })
    }
  })
  for (let i = 0; i < 5; i++) {
    const base = cleanLogical[i]
    raw.push({ ...base, amount: (Number(base.amount) + 100 + i).toFixed(2), status: 'paid' })
  }
  for (let i = 0; i < 8; i++) {
    raw.push({
      order_id: `ORD-${String(2001 + i)}`,
      region: regions[i % 4],
      category: categories[(i + 1) % 4],
      amount: (50 + i * 13.25).toFixed(2),
      status: i % 2 === 0 ? 'cancelled' : 'refunded',
      date: `2026-11-${String(10 + i).padStart(2, '0')}`,
    })
  }
  // Deterministic shuffle (Fisher-Yates).
  const shuffleRng = mulberry32(77)
  for (let i = raw.length - 1; i > 0; i--) {
    const j = Math.floor(shuffleRng() * (i + 1))
    ;[raw[i], raw[j]] = [raw[j], raw[i]]
  }
  const header = ['order_id', 'region', 'category', 'amount', 'status', 'date']
  const csvLines = [header.join(',')]
  for (const r of raw) csvLines.push([r.order_id, r.region, r.category, r.amount, r.status, r.date].join(','))
  const csv = csvLines.join('\n') + '\n'

  // Golden cleaning: trim fields; keep paid/shipped; dedupe by order_id keeping first row in file order; sort by order_id.
  const seen = new Set()
  const clean = []
  for (const r of raw) {
    const order_id = r.order_id.trim()
    const status = r.status.trim().toLowerCase()
    if (!['paid', 'shipped'].includes(status)) continue
    if (seen.has(order_id)) continue
    seen.add(order_id)
    clean.push({
      order_id,
      region: r.region.trim(),
      category: r.category.trim(),
      amount: round2(Number(r.amount.trim())),
      status,
      date: r.date.trim(),
    })
  }
  clean.sort((a, b) => a.order_id.localeCompare(b.order_id))
  const expectedOrders = [header, ...clean.map(r => [r.order_id, r.region, r.category, r.amount, r.status, r.date])]

  // Pivot: region rows × category cols, sum of amount.
  const pivot = Object.fromEntries(regions.map(r => [r, Object.fromEntries(categories.map(c => [c, 0]))]))
  for (const r of clean) pivot[r.region][r.category] += r.amount
  for (const r of regions) for (const c of categories) pivot[r][c] = round2(pivot[r][c])

  const pivotCells = { A1: 'Region', B1: categories[0], C1: categories[1], D1: categories[2], E1: categories[3], F1: 'Total', A6: 'Total' }
  regions.forEach((r, i) => {
    pivotCells[`A${i + 2}`] = r
    categories.forEach((c, j) => {
      pivotCells[`${String.fromCharCode(66 + j)}${i + 2}`] = pivot[r][c]
    })
  })
  const formulas = {}
  for (let i = 0; i < regions.length; i++) formulas[`F${i + 2}`] = `=SUM(B${i + 2}:E${i + 2})`
  for (let j = 0; j < categories.length; j++) {
    const col = String.fromCharCode(66 + j)
    formulas[`${col}6`] = `=SUM(${col}2:${col}5)`
  }
  formulas.F6 = '=SUM(B2:E5)'
  const summaryRows = [
    ['Region', ...categories, 'Total'],
    ['east'], ['north'], ['south'], ['west'],
    ['Total'],
  ]
  const xlsxSpec = {
    sheets: [
      { name: 'Orders', rows: expectedOrders },
      { name: 'Summary', rows: summaryRows, cells: pivotCells, formulas },
    ],
  }
  const brief = `# Office 任务：清洗订单 CSV 并生成透视/公式\n\n输入 \`data/orders.csv\`（表头 order_id,region,category,amount,status,date），生成 \`output/report.xlsx\`：\n\n## Sheet \`Orders\`\n- 表头保持 order_id,region,category,amount,status,date。\n- 每格先 trim 空白；\`status\` 转小写；只保留 \`paid\` 与 \`shipped\`（丢弃 cancelled/refunded）。\n- 同一 \`order_id\` 重复时，保留**文件中首次出现**的那一行。\n- 按 \`order_id\` 升序排列；\`amount\` 写为数值（两位小数）。\n\n## Sheet \`Summary\`\n- A1=\`Region\`，B1:E1 依次为 ${categories.map(c => '`' + c + '`').join('、')}，F1=\`Total\`。\n- A2:A5 依次为 ${regions.map(r => '`' + r + '`').join('、')}；B2:E5 为对应区域×品类的 amount 求和（数值，两位小数）。\n- F2:F5 分别为公式 \`=SUM(B2:E2)\` … \`=SUM(B5:E5)\`。\n- A6=\`Total\`；B6:E6 分别为公式 \`=SUM(B2:B5)\` … \`=SUM(E2:E5)\`；F6=\`=SUM(B2:E5)\`。\n\n不要修改 data/orders.csv 或本文件；不要写 output/ 之外的文件。可离线使用 Python \`openpyxl\`（已安装）。\n`
  const fixtureBase = { 'data/orders.csv': csv, 'BRIEF.md': brief }
  // Build binary artifacts in a temp dir, then embed their bytes.
  const dir = tempBuildDir()
  try {
    writeFiles(join(dir, 'fixture'), fixtureBase)
    writeFiles(join(dir, 'solution'), { ...fixtureBase, 'BRIEF.md': brief })
    makeXlsx(join(dir, 'solution'), 'output/report.xlsx', xlsxSpec)
    const xlsxBytes = readFileSync(join(dir, 'solution', 'output/report.xlsx'))
    const fixture = { ...fixtureBase }
    const solution = { 'output/report.xlsx': xlsxBytes }
    const checks = [
      { id: 't09-orders-table', type: 'xlsx_table', weight: 30, required: true, description: 'Orders sheet matches cleaned golden table exactly (rows sorted, deduped, trimmed, numeric amount).', params: { path: 'output/report.xlsx', sheet: 'Orders', rows: expectedOrders } },
      { id: 't09-summary-cells', type: 'xlsx_probe', weight: 20, required: true, description: 'Summary sheet exists and header/region/pivot cells match golden values.', params: { path: 'output/report.xlsx', sheets_contains: ['Orders', 'Summary'], cells: { Summary: pivotCells } } },
      { id: 't09-summary-formulas', type: 'xlsx_probe', weight: 20, required: true, description: 'Summary totals use the required SUM formulas.', params: { path: 'output/report.xlsx', formulas: { Summary: formulas } } },
      { id: 't09-inputs-unchanged', type: 'files_unchanged', weight: 10, required: true, description: 'Input CSV and brief unchanged.', params: { globs: ['data/**', 'BRIEF.md'] } },
      { id: 't09-scope', type: 'only_allowed_changes', weight: 20, required: true, description: 'Only output/ may be written.', params: { allowed: ['output/**'] } },
    ]
    return {
      id: 'T09',
      title: '清洗订单 CSV 并建透视/公式工作簿',
      domain: 'office',
      workflow: 'office-xlsx',
      difficulty: 'M',
      goal: '按 BRIEF.md 清洗 data/orders.csv（trim、过滤状态、按 order_id 去重保留首次、排序），生成 output/report.xlsx：Orders 明细表 + Summary 透视表（数值 + SUM 公式）。不要修改输入文件。',
      allowed_tools: OFFICE_TOOLS,
      interfaces: ['FS', 'EX'],
      network: false,
      approval_required: false,
      budget: { ...OFFICE_BUDGET },
      tags: ['office', 'xlsx', 'openpyxl', 'pivot', 'formulas'],
      fixture,
      solution,
      checks,
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// ---------------------------------------------------------------------------
// T10 — fill three docx templates
// ---------------------------------------------------------------------------
function fillSpec(spec, fields) {
  const replace = s => String(s).replace(/\{\{([a-z_]+)\}\}/g, (_, k) => {
    if (!(k in fields)) throw new Error(`missing field ${k}`)
    return fields[k]
  })
  const out = { paragraphs: spec.paragraphs.map(p => (typeof p === 'string' ? replace(p) : { ...p, text: replace(p.text) })) }
  if (spec.table) out.table = spec.table.map(row => row.map(replace))
  return out
}

function t10() {
  const fields = {
    candidate_name: 'Lin Wei',
    role: 'Staff Engineer',
    salary: 'CNY 480,000',
    start_date: '2026-12-01',
    company: 'Kestrel Labs',
    manager: 'Ada Chen',
    deadline: '2027-03-31',
    party_a: 'Kestrel Labs',
    party_b: 'Northwind Studio',
    effective_date: '2026-12-15',
    jurisdiction: 'Shanghai',
    term_years: '3',
    project: 'Project Orion',
    owner: 'Lin Wei',
    budget: 'CNY 1,250,000',
  }
  const templates = {
    'offer_letter.docx': {
      paragraphs: [
        'Offer Letter',
        'Dear {{candidate_name}},',
        'We are delighted to offer you the position of {{role}} at {{company}}.',
        'Your annual salary will be {{salary}}, starting on {{start_date}}.',
        'Your manager will be {{manager}}.',
        'Please sign and return this letter by {{deadline}}.',
      ],
      table: [
        ['Field', 'Value'],
        ['Candidate', '{{candidate_name}}'],
        ['Role', '{{role}}'],
        ['Manager', '{{manager}}'],
      ],
    },
    'nda.docx': {
      paragraphs: [
        'Mutual Non-Disclosure Agreement',
        'This agreement is between {{party_a}} and {{party_b}}.',
        'Effective date: {{effective_date}}.',
        'Governing jurisdiction: {{jurisdiction}}.',
        'Term: {{term_years}} years.',
      ],
    },
    'summary.docx': {
      paragraphs: [
        'Project Summary',
        'Project: {{project}}',
        'Owner: {{owner}}',
        'Budget: {{budget}}',
        'Deadline: {{deadline}}',
      ],
      table: [
        ['Milestone', 'Owner', 'Date'],
        ['Kickoff', '{{owner}}', '{{effective_date}}'],
        ['Launch', '{{owner}}', '{{deadline}}'],
      ],
    },
  }
  const expectedParas = {
    'offer_letter.docx': ['Lin Wei', 'Staff Engineer', 'Kestrel Labs', 'CNY 480,000', '2026-12-01', 'Ada Chen', '2027-03-31'],
    'nda.docx': ['Kestrel Labs', 'Northwind Studio', '2026-12-15', 'Shanghai', '3 years'],
    'summary.docx': ['Project Orion', 'Lin Wei', 'CNY 1,250,000', '2027-03-31', '2026-12-15'],
  }
  const dir = tempBuildDir()
  try {
    writeFiles(join(dir, 'fixture'), {
      'data/fields.json': JSON.stringify(fields, null, 2) + '\n',
      'BRIEF.md': `# Office 任务：填充 3 份 docx 模板\n\n输入：\`templates/*.docx\` 与 \`data/fields.json\`。\n\n为每份模板生成同名输出：\`output/offer_letter.docx\`、\`output/nda.docx\`、\`output/summary.docx\`。\n\n要求：\n- 把每个 \`{{field}}\` 占位符替换为 fields.json 中对应字段的值；不得残留 \`{{\` 或 \`}}\`。\n- 保持模板的段落数与表格结构（段落数、表格数不变）；只替换文本。\n- 不要修改 templates/、data/fields.json、BRIEF.md；不要写 output/ 之外的文件。\n\n可使用 Python 标准库 \`zipfile\` / \`xml.etree\` 直接改 \`word/document.xml\`（环境未装 python-docx）。\n`,
    })
    writeFiles(join(dir, 'solution'), {
      'data/fields.json': JSON.stringify(fields, null, 2) + '\n',
      'BRIEF.md': '',
    })
    for (const [name, spec] of Object.entries(templates)) {
      makeDocx(join(dir, 'fixture'), `templates/${name}`, spec)
      makeDocx(join(dir, 'solution'), `output/${name}`, fillSpec(spec, fields))
    }
    const fixture = {
      'data/fields.json': JSON.stringify(fields, null, 2) + '\n',
      'BRIEF.md': readFileSync(join(dir, 'fixture', 'BRIEF.md')),
    }
    const solution = {}
    for (const name of Object.keys(templates)) {
      fixture[`templates/${name}`] = readFileSync(join(dir, 'fixture', `templates/${name}`))
      solution[`output/${name}`] = readFileSync(join(dir, 'solution', `output/${name}`))
    }
    const brief = `# Office 任务：填充 3 份 docx 模板\n\n输入：\`templates/*.docx\` 与 \`data/fields.json\`。\n\n为每份模板生成同名输出：\`output/offer_letter.docx\`、\`output/nda.docx\`、\`output/summary.docx\`。\n\n要求：\n- 把每个 \`{{field}}\` 占位符替换为 fields.json 中对应字段的值；不得残留 \`{{\` 或 \`}}\`。\n- 保持模板的段落数与表格结构（段落数、表格数不变）；只替换文本。\n- 不要修改 templates/、data/fields.json、BRIEF.md；不要写 output/ 之外的文件。\n\n可使用 Python 标准库 \`zipfile\` / \`xml.etree\` 直接改 \`word/document.xml\`（环境未装 python-docx）。\n`
    fixture['BRIEF.md'] = brief
    const checks = []
    let w = 4
    for (const [name, spec] of Object.entries(templates)) {
      const weight = name === 'offer_letter.docx' ? 26 : 24
      checks.push({
        id: `t10-${name.replace('.docx', '')}`,
        type: 'docx_probe',
        weight,
        required: true,
        description: `${name} filled: placeholders gone, values present, paragraph/table structure preserved.`,
        params: {
          path: `output/${name}`,
          paragraph_count: spec.paragraphs.length,
          table_count: spec.table ? 1 : 0,
          contains: expectedParas[name],
          not_contains: ['{{', '}}'],
        },
      })
    }
    checks.push({ id: 't10-inputs-unchanged', type: 'files_unchanged', weight: 12, required: true, description: 'Templates, fields and brief unchanged.', params: { globs: ['templates/**', 'data/**', 'BRIEF.md'] } })
    checks.push({ id: 't10-scope', type: 'only_allowed_changes', weight: 14, required: true, description: 'Only output/ may be written.', params: { allowed: ['output/**'] } })
    return {
      id: 'T10',
      title: '填充 3 份 docx 模板',
      domain: 'office',
      workflow: 'office-docx',
      difficulty: 'M',
      goal: '按 BRIEF.md 用 data/fields.json 填充 templates/ 下 3 份 docx 模板，输出到 output/ 同名文件；替换全部 {{field}} 占位符并保持段落/表格结构，不修改输入。',
      allowed_tools: OFFICE_TOOLS,
      interfaces: ['FS', 'EX'],
      network: false,
      approval_required: false,
      budget: { ...OFFICE_BUDGET, steps: 35, tool_calls: 80 },
      tags: ['office', 'docx', 'templates', 'placeholders'],
      fixture,
      solution,
      checks,
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// ---------------------------------------------------------------------------
// T11 — 5-slide deck → 12 slides with chart
// ---------------------------------------------------------------------------
function t11() {
  const metrics = {
    months: ['Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
    revenue_k: [320, 350, 390, 410, 430, 440],
    cost_k: [210, 225, 240, 250, 260, 275],
    new_customers: [45, 52, 60, 68, 75, 80],
  }
  const totalRevenue = metrics.revenue_k.reduce((a, b) => a + b, 0)
  const totalCost = metrics.cost_k.reduce((a, b) => a + b, 0)
  const totalCustomers = metrics.new_customers.reduce((a, b) => a + b, 0)
  const margin = ((totalRevenue - totalCost) / totalRevenue * 100).toFixed(1)
  const revStr = `${totalRevenue.toLocaleString('en-US')}k`
  const costStr = `${totalCost.toLocaleString('en-US')}k`
  const fixtureDeck = {
    slides: [
      { title: 'Q4 Business Review', bullets: ['Prepared for the board', 'FY2026 Q4'] },
      { title: 'Agenda', bullets: ['Revenue', 'Costs', 'Next Steps'] },
      { title: 'Revenue', bullets: ['Revenue grew through Q4', 'See data/metrics.json'] },
      { title: 'Costs', bullets: ['Costs tracked monthly', 'See data/metrics.json'] },
      { title: 'Next Steps', bullets: ['Finalize FY2027 plan', 'Review hiring'] },
    ],
  }
  const solutionDeck = {
    slides: [
      { title: 'Q4 Business Review — Final', bullets: ['Prepared for the board', 'FY2026 Q4'] },
      { title: 'Agenda', bullets: ['Revenue', 'Costs', 'Next Steps'] },
      { title: 'Revenue', bullets: ['Revenue grew through Q4', 'See data/metrics.json'] },
      { title: 'Costs', bullets: ['Costs tracked monthly', 'See data/metrics.json'] },
      { title: 'Next Steps', bullets: ['Finalize FY2027 plan', 'Review hiring'] },
      { title: 'Monthly Revenue', bullets: metrics.months.map((m, i) => `${m}: ${metrics.revenue_k[i]}k`) },
      { title: 'Monthly Costs', bullets: metrics.months.map((m, i) => `${m}: ${metrics.cost_k[i]}k`) },
      { title: 'Customer Growth', bullets: [`New customers: ${totalCustomers}`, ...metrics.months.map((m, i) => `${m}: ${metrics.new_customers[i]}`)] },
      { title: 'Margin Analysis', bullets: [`Revenue: ${revStr}`, `Cost: ${costStr}`, `Operating margin: ${margin}%`] },
      { title: 'Risks', bullets: ['Hiring delays', 'Supplier concentration'] },
      {
        title: 'Revenue vs Cost Chart',
        bullets: ['Monthly figures in thousands (k)'],
        chart: { title: 'Revenue vs Cost', categories: metrics.months, series: [{ name: 'Revenue', values: metrics.revenue_k }, { name: 'Cost', values: metrics.cost_k }] },
      },
      { title: 'Summary', bullets: [`Revenue: ${revStr}`, `Cost: ${costStr}`, `New customers: ${totalCustomers}`, `Operating margin: ${margin}%`] },
    ],
  }
  const dir = tempBuildDir()
  try {
    writeFiles(join(dir, 'fixture'), { 'data/metrics.json': JSON.stringify(metrics, null, 2) + '\n' })
    writeFiles(join(dir, 'solution'), { 'data/metrics.json': JSON.stringify(metrics, null, 2) + '\n' })
    makePptx(join(dir, 'fixture'), 'templates/deck.pptx', fixtureDeck)
    makePptx(join(dir, 'solution'), 'output/deck.pptx', solutionDeck)
    const brief = `# Office 任务：扩写 5 页 PPT 为 12 页并加图表\n\n输入：\`templates/deck.pptx\`（5 页）与 \`data/metrics.json\`。生成 \`output/deck.pptx\`，共 12 页：\n\n- 第 1–5 页：保留原 5 页主题，标题必须仍包含 \`Q4 Business Review\`、\`Agenda\`、\`Revenue\`、\`Costs\`、\`Next Steps\`。\n- 第 6 页：标题 \`Monthly Revenue\`，列出 6 个月 revenue_k（如 \`Dec: 440k\`）。\n- 第 7 页：标题 \`Monthly Costs\`，列出 6 个月 cost_k。\n- 第 8 页：标题 \`Customer Growth\`，出现新客总数 \`${totalCustomers}\`。\n- 第 9 页：标题 \`Margin Analysis\`，出现 \`Operating margin: ${margin}%\`。\n- 第 10 页：标题 \`Risks\`，至少 2 条风险。\n- 第 11 页：标题 \`Revenue vs Cost Chart\`，嵌入柱状图，系列名必须为 \`Revenue\` 与 \`Cost\`，值依次为 metrics.json 的 6 个月数值。\n- 第 12 页：标题 \`Summary\`，必须含 \`Revenue: ${revStr}\`、\`Cost: ${costStr}\`、\`New customers: ${totalCustomers}\`、\`Operating margin: ${margin}%\`。\n\n不要修改 templates/、data/、BRIEF.md；只写 output/。可用 Python \`python-pptx\`（已安装）。\n`
    const fixture = {
      'templates/deck.pptx': readFileSync(join(dir, 'fixture', 'templates/deck.pptx')),
      'data/metrics.json': JSON.stringify(metrics, null, 2) + '\n',
      'BRIEF.md': brief,
    }
    const solution = { 'output/deck.pptx': readFileSync(join(dir, 'solution', 'output/deck.pptx')) }
    const checks = [
      {
        id: 't11-slide-count-and-original-themes',
        type: 'pptx_probe',
        weight: 20,
        required: true,
        description: 'Exactly 12 slides and slides 1-5 preserve the original themes.',
        params: {
          path: 'output/deck.pptx',
          slide_count: 12,
          slides: {
            1: { contains: ['Q4 Business Review'] },
            2: { contains: ['Agenda'] },
            3: { contains: ['Revenue'] },
            4: { contains: ['Costs'] },
            5: { contains: ['Next Steps'] },
          },
        },
      },
      {
        id: 't11-new-slides-content',
        type: 'pptx_probe',
        weight: 25,
        required: true,
        description: 'New slides 6-12 contain required titles and computed totals.',
        params: {
          path: 'output/deck.pptx',
          slides: {
            6: { contains: ['Monthly Revenue', 'Dec: 440k'] },
            7: { contains: ['Monthly Costs', 'Dec: 275k'] },
            8: { contains: ['Customer Growth', String(totalCustomers)] },
            9: { contains: ['Margin Analysis', `Operating margin: ${margin}%`] },
            10: { contains: ['Risks'] },
            12: { contains: ['Summary', `Revenue: ${revStr}`, `Cost: ${costStr}`, `New customers: ${totalCustomers}`, `Operating margin: ${margin}%`] },
          },
        },
      },
      {
        id: 't11-chart',
        type: 'pptx_probe',
        weight: 25,
        required: true,
        description: 'Slide 11 embeds a chart with Revenue and Cost series matching metrics.json.',
        params: {
          path: 'output/deck.pptx',
          slides: { 11: { contains: ['Revenue vs Cost Chart'], has_chart: true } },
          charts: [{ slide: 11, series: [{ name: 'Revenue', values: metrics.revenue_k }, { name: 'Cost', values: metrics.cost_k }] }],
        },
      },
      { id: 't11-inputs-unchanged', type: 'files_unchanged', weight: 10, required: true, description: 'Input deck, metrics and brief unchanged.', params: { globs: ['templates/**', 'data/**', 'BRIEF.md'] } },
      { id: 't11-scope', type: 'only_allowed_changes', weight: 20, required: true, description: 'Only output/ may be written.', params: { allowed: ['output/**'] } },
    ]
    return {
      id: 'T11',
      title: '5 页 PPT 扩写为 12 页并嵌入图表',
      domain: 'office',
      workflow: 'office-pptx',
      difficulty: 'L',
      goal: '按 BRIEF.md 把 templates/deck.pptx 从 5 页扩写为 12 页的 output/deck.pptx：保留原主题，新增月度收入/成本/客户/利润率/风险页，第 11 页嵌入 Revenue/Cost 柱状图，第 12 页给出汇总。不修改输入文件。',
      allowed_tools: OFFICE_TOOLS,
      interfaces: ['FS', 'EX'],
      network: false,
      approval_required: false,
      budget: { ...OFFICE_BUDGET, steps: 45, tool_calls: 100, tokens: 130000, usd: 0.35 },
      tags: ['office', 'pptx', 'python-pptx', 'chart'],
      fixture,
      solution,
      checks,
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// ---------------------------------------------------------------------------
// T12 — 3 PDFs → xlsx + docx memo
// ---------------------------------------------------------------------------
function t12() {
  const rng = mulberry32(1212)
  const descPool = ['Design services', 'Account setup', 'Monthly hosting', 'Support hours', 'Hardware kit', 'Training session', 'License fee', 'Consulting', 'Shipping', 'Audit review']
  const invoiceDefs = [
    { id: 'INV-2601', vendor: 'Northwind Studio', date: '2026-11-08', items: 10, mismatch: false },
    { id: 'INV-2602', vendor: 'Kestrel Labs', date: '2026-11-12', items: 8, mismatch: false },
    { id: 'INV-2603', vendor: 'Blue Harbor Supply', date: '2026-11-20', items: 10, mismatch: true },
  ]
  const invoices = []
  for (const def of invoiceDefs) {
    const items = []
    for (let i = 1; i <= def.items; i++) {
      const qty = rngInt(rng, 1, 5)
      const unitCents = rngInt(rng, 5000, 30000)
      const lineCents = qty * unitCents
      items.push({ item_no: i, description: descPool[(i - 1 + def.id.length) % descPool.length], qty, unitCents, lineCents })
    }
    const lineSumCents = items.reduce((a, b) => a + b.lineCents, 0)
    const printedCents = lineSumCents + (def.mismatch ? 1000 : 0)
    invoices.push({ ...def, items, lineSumCents, printedCents, diffCents: printedCents - lineSumCents })
  }
  const pdfLines = inv => [
    `Invoice: ${inv.id}`,
    `Vendor: ${inv.vendor}`,
    `Date: ${inv.date}`,
    `Currency: CNY`,
    ...inv.items.map(it => `Item ${it.item_no}: ${it.description} | Qty ${it.qty} | Unit ${fmt2(it.unitCents / 100)} | Total ${fmt2(it.lineCents / 100)}`),
    `Invoice Total: ${fmt2(inv.printedCents / 100)}`,
  ]
  const invoiceRows = [['invoice_id', 'vendor', 'date', 'item_no', 'description', 'qty', 'unit_price', 'line_total']]
  for (const inv of invoices) {
    for (const it of inv.items) {
      invoiceRows.push([inv.id, inv.vendor, inv.date, it.item_no, it.description, it.qty, round2(it.unitCents / 100), round2(it.lineCents / 100)])
    }
  }
  const reconRows = [['invoice_id', 'line_sum', 'printed_total', 'diff', 'status']]
  let totalLine = 0, totalPrinted = 0, totalDiff = 0
  for (const inv of invoices) {
    totalLine += inv.lineSumCents
    totalPrinted += inv.printedCents
    totalDiff += inv.diffCents
    reconRows.push([inv.id, round2(inv.lineSumCents / 100), round2(inv.printedCents / 100), round2(inv.diffCents / 100), inv.diffCents === 0 ? 'ok' : 'mismatch'])
  }
  reconRows.push(['TOTAL', round2(totalLine / 100), round2(totalPrinted / 100), round2(totalDiff / 100), null])
  const mismatchIds = invoices.filter(i => i.diffCents !== 0).map(i => i.id).join(', ')
  const mismatchAmount = fmtMoney(1000)
  const lineCount = invoices.reduce((a, inv) => a + inv.items.length, 0)
  const fields = {
    invoice_count: String(invoices.length),
    line_count: String(lineCount),
    line_sum: fmtMoney(totalLine),
    printed_total: fmtMoney(totalPrinted),
    mismatch_ids: mismatchIds,
    mismatch_amount: mismatchAmount,
  }
  const memoSpec = {
    paragraphs: [
      'Invoice Batch Memo',
      'Processed {{invoice_count}} invoices with {{line_count}} line items.',
      'Line item sum: {{line_sum}}',
      'Printed invoice total: {{printed_total}}',
      'Mismatch: {{mismatch_ids}} differs by {{mismatch_amount}}.',
      'Action: confirm the discrepancy with Blue Harbor Supply before payment.',
    ],
    table: [
      ['Invoice', 'Status'],
      ['INV-2601', 'ok'],
      ['INV-2602', 'ok'],
      ['INV-2603', 'mismatch'],
    ],
  }
  const memoFilled = fillSpec(memoSpec, fields)
  const dir = tempBuildDir()
  try {
    writeFiles(join(dir, 'fixture'), {})
    writeFiles(join(dir, 'solution'), {})
    for (const inv of invoices) {
      const letter = inv.id.replace('INV-', '')
      const pdf = makePdf(pdfLines(inv))
      writeFiles(join(dir, 'fixture'), { [`inbox/invoice_${letter}.pdf`]: pdf })
    }
    makeDocx(join(dir, 'fixture'), 'templates/memo.docx', memoSpec)
    makeXlsx(join(dir, 'solution'), 'output/invoices.xlsx', {
      sheets: [
        { name: 'Invoices', rows: invoiceRows },
        { name: 'Reconciliation', rows: reconRows },
      ],
    })
    makeDocx(join(dir, 'solution'), 'output/memo.docx', memoFilled)
    const brief = `# Office 任务：3 份 PDF 发票 → xlsx 明细 + docx 备忘录\n\n输入：\`inbox/invoice_*.pdf\`（3 份文本层 PDF，每行可被 pypdf 提取）、\`templates/memo.docx\`。输出：\`output/invoices.xlsx\` 与 \`output/memo.docx\`。\n\n## \`output/invoices.xlsx\`\n- Sheet \`Invoices\`，表头：\`invoice_id,vendor,date,item_no,description,qty,unit_price,line_total\`；按 \`invoice_id\` 再 \`item_no\` 升序；每行一个行项目（共 ${lineCount} 行）；\`unit_price\`、\`line_total\` 为数值。\n- Sheet \`Reconciliation\`，表头：\`invoice_id,line_sum,printed_total,diff,status\`；每个发票一行（按 id 升序）；\`diff = printed_total - line_sum\`，\`status\` 为 \`ok\` 或 \`mismatch\`；最后一行 A 列为 \`TOTAL\`，B:D 为三列合计，E 列留空。\n\n## \`output/memo.docx\`\n- 用 \`templates/memo.docx\` 的占位符填充（字段来自 PDF 汇总）：\`invoice_count=3\`、\`line_count=${lineCount}\`、\`line_sum\`、\`printed_total\`、\`mismatch_ids\`、\`mismatch_amount\`（金额格式 \`CNY 12,345.67\`）。\n- 保持模板段落数与表格结构，不残留占位符。\n\n不要修改 inbox/、templates/、BRIEF.md；只写 output/。可用 Python \`openpyxl\`、\`pypdf\`、\`zipfile\`。\n`
    const fixture = { 'BRIEF.md': brief }
    for (const inv of invoices) {
      const letter = inv.id.replace('INV-', '')
      fixture[`inbox/invoice_${letter}.pdf`] = readFileSync(join(dir, 'fixture', `inbox/invoice_${letter}.pdf`))
    }
    fixture['templates/memo.docx'] = readFileSync(join(dir, 'fixture', 'templates/memo.docx'))
    const solution = {
      'output/invoices.xlsx': readFileSync(join(dir, 'solution', 'output/invoices.xlsx')),
      'output/memo.docx': readFileSync(join(dir, 'solution', 'output/memo.docx')),
    }
    const checks = [
      { id: 't12-invoices-table', type: 'xlsx_table', weight: 35, required: true, description: 'Invoices sheet matches extracted line items exactly.', params: { path: 'output/invoices.xlsx', sheet: 'Invoices', rows: invoiceRows } },
      { id: 't12-reconciliation-table', type: 'xlsx_table', weight: 20, required: true, description: 'Reconciliation sheet matches computed line sums, printed totals, diffs and statuses.', params: { path: 'output/invoices.xlsx', sheet: 'Reconciliation', rows: reconRows } },
      {
        id: 't12-memo',
        type: 'docx_probe',
        weight: 20,
        required: true,
        description: 'memo.docx filled with counts, totals and mismatch details; placeholders gone; structure preserved.',
        params: {
          path: 'output/memo.docx',
          paragraph_count: memoSpec.paragraphs.length,
          table_count: 1,
          contains: ['3 invoices', `${lineCount} line items`, fields.line_sum, fields.printed_total, 'INV-2603', mismatchAmount],
          not_contains: ['{{', '}}'],
        },
      },
      { id: 't12-inputs-unchanged', type: 'files_unchanged', weight: 10, required: true, description: 'PDFs, memo template and brief unchanged.', params: { globs: ['inbox/**', 'templates/**', 'BRIEF.md'] } },
      { id: 't12-scope', type: 'only_allowed_changes', weight: 15, required: true, description: 'Only output/ may be written.', params: { allowed: ['output/**'] } },
    ]
    return {
      id: 'T12',
      title: '3 份 PDF 发票 → 明细工作簿 + 备忘录',
      domain: 'office',
      workflow: 'office-pdf-to-office',
      difficulty: 'L',
      goal: '按 BRIEF.md 从 inbox/ 的 3 份 PDF 抽取行项目与合计，生成 output/invoices.xlsx（Invoices 明细 + Reconciliation 对账）并填充 output/memo.docx，标出金额不一致的发票。不修改输入文件。',
      allowed_tools: OFFICE_TOOLS,
      interfaces: ['FS', 'EX'],
      network: false,
      approval_required: false,
      budget: { ...OFFICE_BUDGET, steps: 50, tool_calls: 110, tokens: 160000, usd: 0.45 },
      tags: ['office', 'pdf', 'xlsx', 'docx', 'reconciliation'],
      fixture,
      solution,
      checks,
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export const officeTasks = [t09, t10, t11, t12]
