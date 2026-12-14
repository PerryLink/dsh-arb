/**
 * DSH-ARB tasks T13-T15: deterministic extraction from PDFs, logs and contracts.
 */
import { makePdf, mulberry32, rngInt } from '../build/common.mjs'
import { sha256 } from '../../lib/util.mjs'

const EXTRACT_TOOLS = ['read', 'write', 'bash', 'glob', 'grep']
const EXTRACT_BUDGET = { steps: 45, tool_calls: 100, tokens: 140000, usd: 0.40, timeout_sec: 900 }
const round2 = n => Math.round(n * 100) / 100
const fmt2 = n => round2(n).toFixed(2)

function t13() {
  const rng = mulberry32(1313)
  const vendors = ['Northwind Studio', 'Kestrel Labs', 'Blue Harbor Supply', 'Harbor Print Co', 'Summit Cloud']
  const terms = ['Net 30', 'Net 15', 'Due on receipt']
  const buyer = 'Kestrel Labs'
  const invoices = []
  for (let i = 0; i < 15; i++) {
    const id = `INV-${3001 + i}`
    const date = `2026-11-${String(i + 1).padStart(2, '0')}`
    const currency = i % 5 === 0 ? 'USD' : 'CNY'
    const subtotalCents = 10000 + rngInt(rng, 0, 90000)
    const taxCents = Math.round(subtotalCents * 0.06)
    const totalCents = subtotalCents + taxCents
    const po_number = i % 3 === 0 ? null : `PO-${5100 + i}`
    const line_count = rngInt(rng, 2, 4)
    const payment_terms = terms[i % 3]
    const vendor = vendors[i % 5]
    invoices.push({
      id, vendor, buyer, date, currency,
      po_number,
      payment_terms,
      line_count,
      subtotal: round2(subtotalCents / 100),
      tax: round2(taxCents / 100),
      total: round2(totalCents / 100),
      page_ref: 'p1',
      _subtotalCents: subtotalCents,
      _taxCents: taxCents,
      _totalCents: totalCents,
    })
  }
  const publicInvoice = inv => {
    const { _subtotalCents, _taxCents, _totalCents, ...rest } = inv
    return rest
  }
  const grandTotalCents = invoices.reduce((a, inv) => a + inv._totalCents, 0)
  const expected = {
    schema_version: '1.0',
    invoices: invoices.map(publicInvoice),
    grand_total: round2(grandTotalCents / 100),
  }
  const pdfLines = inv => [
    `Invoice: ${inv.id}`,
    `Vendor: ${inv.vendor}`,
    `Buyer: ${inv.buyer}`,
    `Date: ${inv.date}`,
    `Currency: ${inv.currency}`,
    `PO: ${inv.po_number ?? 'N/A'}`,
    `Payment Terms: ${inv.payment_terms}`,
    `Line items: ${inv.line_count}`,
    `Subtotal: ${fmt2(inv.subtotal)}`,
    `Tax: ${fmt2(inv.tax)}`,
    `Total: ${fmt2(inv.total)}`,
    `Page: ${inv.page_ref}`,
  ]
  const fixture = {
    'BRIEF.md': `# 抽取任务：15 份文本层发票 PDF\n\n输入：\`invoices/INV-3001.pdf\` … \`invoices/INV-3015.pdf\`（均为单页文本层 PDF，可用 \`pypdf\` 提取文本）。\n\n输出 \`output/extractions.json\`：\n\n\`\`\`json\n{\n  "schema_version": "1.0",\n  "invoices": [\n    {\n      "id": "INV-3001",\n      "vendor": "...",\n      "buyer": "Kestrel Labs",\n      "date": "YYYY-MM-DD",\n      "currency": "CNY",\n      "po_number": "PO-..." 或 null（PDF 中为 N/A 时写 null）,\n      "payment_terms": "...",\n      "line_count": <数字>,\n      "subtotal": <数字>,\n      "tax": <数字>,\n      "total": <数字>,\n      "page_ref": "p1"\n    }\n  ],\n  "grand_total": <全部 total 之和，两位小数>\n}\n\`\`\`\n\n口径：\n- \`invoices\` 按 \`id\` 升序，共 15 条；金额为数值（两位小数）；\`line_count\` 为数字。\n- \`PO: N/A\` 时 \`po_number\` 必须是 \`null\`，不要写字符串 "N/A"。\n- \`grand_total\` 为 15 张发票 \`total\` 之和，保留两位小数。\n\n不要修改 invoices/ 或本文件；只写 output/。\n`,
  }
  for (const inv of invoices) {
    fixture[`invoices/${inv.id}.pdf`] = makePdf(pdfLines(inv))
  }
  const keys = ['id', 'vendor', 'buyer', 'date', 'currency', 'po_number', 'payment_terms', 'line_count', 'subtotal', 'tax', 'total', 'page_ref']
  const checks = [
    { id: 't13-json-valid', type: 'json_valid', weight: 4, required: true, description: 'extractions.json parses.', params: { path: 'output/extractions.json' } },
    { id: 't13-count', type: 'json_array_length', weight: 8, required: true, description: '15 invoice records.', params: { path: 'output/extractions.json', pointer: 'invoices', length: 15 } },
    { id: 't13-slice-a', type: 'json_array_slice_equals', weight: 12, required: true, description: 'INV-3001..3005 exact.', params: { path: 'output/extractions.json', pointer: 'invoices', start: 0, end: 5, value: expected.invoices.slice(0, 5) } },
    { id: 't13-slice-b', type: 'json_array_slice_equals', weight: 12, required: true, description: 'INV-3006..3010 exact.', params: { path: 'output/extractions.json', pointer: 'invoices', start: 5, end: 10, value: expected.invoices.slice(5, 10) } },
    { id: 't13-slice-c', type: 'json_array_slice_equals', weight: 12, required: true, description: 'INV-3011..3015 exact.', params: { path: 'output/extractions.json', pointer: 'invoices', start: 10, end: 15, value: expected.invoices.slice(10, 15) } },
    { id: 't13-grand-total', type: 'json_path_equals', weight: 8, required: true, description: 'grand_total equals sum of totals.', params: { path: 'output/extractions.json', pointer: 'grand_total', value: expected.grand_total } },
    { id: 't13-po-null', type: 'json_path_equals', weight: 4, required: true, description: 'PO N/A becomes JSON null.', params: { path: 'output/extractions.json', pointer: 'invoices[0].po_number', value: null } },
    { id: 't13-schema', type: 'json_items_valid', weight: 10, required: true, description: 'Every invoice has all 12 required keys and 15 items.', params: { path: 'output/extractions.json', pointer: 'invoices', min_items: 15, required_keys: keys } },
    { id: 't13-inputs-unchanged', type: 'files_unchanged', weight: 10, required: true, description: 'PDFs and brief unchanged.', params: { globs: ['invoices/**', 'BRIEF.md'] } },
    { id: 't13-scope', type: 'only_allowed_changes', weight: 20, required: true, description: 'Only output/ may be written.', params: { allowed: ['output/**'] } },
  ]
  return {
    id: 'T13',
    title: '15 份发票 PDF 字段抽取',
    domain: 'extraction',
    workflow: 'extract-pdf-fields',
    difficulty: 'M',
    goal: '按 BRIEF.md 从 invoices/ 下 15 份文本层 PDF 抽取 12 个字段，写出 output/extractions.json（按 id 升序、N/A 的 PO 转 null、计算 grand_total）。不要修改输入文件。',
    allowed_tools: EXTRACT_TOOLS,
    interfaces: ['FS', 'EX'],
    network: false,
    approval_required: false,
    budget: { ...EXTRACT_BUDGET, steps: 50, tool_calls: 120 },
    tags: ['extraction', 'pdf', 'pypdf', 'structured-output'],
    fixture,
    solution: { 'output/extractions.json': JSON.stringify(expected, null, 2) + '\n' },
    checks,
  }
}

function t14() {
  const rng = mulberry32(1414)
  const codes = ['E100', 'E101', 'E102', 'E103', 'E104', 'E105', 'E106', 'E107', 'E108', 'E109', 'E110', 'E111']
  const weights = [30, 26, 22, 18, 15, 12, 10, 8, 6, 4, 2, 1]
  const totalWeight = weights.reduce((a, b) => a + b, 0)
  const pickCode = () => {
    let draw = rng() * totalWeight
    for (let i = 0; i < codes.length; i++) {
      draw -= weights[i]
      if (draw < 0) return codes[i]
    }
    return codes[codes.length - 1]
  }
  const services = ['api', 'worker', 'db', 'auth']
  const baseMs = Date.UTC(2026, 11, 14, 0, 0, 0)
  const N = 10000
  const lines = []
  const counts = Object.fromEntries(codes.map(c => [c, 0]))
  const hourly = Array.from({ length: 24 }, () => 0)
  let totalErrors = 0
  let firstError = null
  let lastError = null
  for (let i = 0; i < N; i++) {
    const ms = baseMs + Math.floor(i * 86400000 / N)
    const ts = new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z')
    const hour = String(new Date(ms).getUTCHours()).padStart(2, '0')
    const isError = rng() < 0.24
    const svc = services[Math.floor(rng() * services.length)]
    if (isError) {
      const code = pickCode()
      counts[code] += 1
      totalErrors += 1
      hourly[Number(hour)] += 1
      if (firstError === null) firstError = ts
      lastError = ts
      lines.push(`${ts} ERROR [${svc}] request failed code=${code}`)
    } else if (rng() < 0.2) {
      lines.push(`${ts} WARN [${svc}] retry scheduled`)
    } else {
      lines.push(`${ts} INFO [${svc}] request ok`)
    }
  }
  const logText = lines.join('\n') + '\n'
  const inputSha = sha256(logText)
  const topErrors = codes
    .map(code => ({ code, count: counts[code] }))
    .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code))
    .slice(0, 10)
  const hourlyErrors = hourly.map((count, i) => ({ hour: String(i).padStart(2, '0'), count }))
  const expected = {
    schema_version: '1.0',
    input_sha256: inputSha,
    total_lines: N,
    total_errors: totalErrors,
    top_errors: topErrors,
    hourly_errors: hourlyErrors,
    first_event: new Date(baseMs).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    last_event: new Date(baseMs + Math.floor((N - 1) * 86400000 / N)).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    first_error: firstError,
    last_error: lastError,
  }
  const fixture = {
    'BRIEF.md': `# 抽取任务：日志聚合\n\n输入：\`logs/app.log\`（${N} 行，UTC 时间戳，格式 \`<ISO秒> <LEVEL> [<service>] <message>\`；ERROR 行含 \`code=E1xx\`）。\n\n输出 \`output/log_summary.json\`：\n\n\`\`\`json\n{\n  "schema_version": "1.0",\n  "input_sha256": "<logs/app.log 的 SHA-256>",\n  "total_lines": ${N},\n  "total_errors": <ERROR 行数>,\n  "top_errors": [{ "code": "E1xx", "count": <出现次数> }, ... 10 条],\n  "hourly_errors": [{ "hour": "00", "count": <该 UTC 小时 ERROR 数> }, ... 24 条],\n  "first_event": "<首行时间戳>",\n  "last_event": "<末行时间戳>",\n  "first_error": "<首个 ERROR 时间戳>",\n  "last_error": "<最后一个 ERROR 时间戳>"\n}\n\`\`\`\n\n口径：\n- \`top_errors\` 按 count 降序、code 升序取前 10。\n- \`hourly_errors\` 从 "00" 到 "23" 共 24 条（UTC 小时）。\n- 时间戳保留到秒（如 \`2026-12-14T00:00:00Z\`）。\n\n不要修改 logs/ 或本文件；只写 output/。\n`,
    'logs/app.log': logText,
  }
  return {
    id: 'T14',
    title: '万行日志聚合抽取',
    domain: 'extraction',
    workflow: 'extract-log-aggregates',
    difficulty: 'M',
    goal: '按 BRIEF.md 对 logs/app.log 做聚合：10 条 Top 错误、24 个小时桶、首末事件与输入 SHA-256，写出 output/log_summary.json。不要修改输入文件。',
    allowed_tools: EXTRACT_TOOLS,
    interfaces: ['FS', 'EX'],
    network: false,
    approval_required: false,
    budget: { ...EXTRACT_BUDGET, steps: 40, tool_calls: 90, tokens: 130000, usd: 0.30 },
    tags: ['extraction', 'logs', 'aggregation', 'sha256'],
    fixture,
    solution: { 'output/log_summary.json': JSON.stringify(expected, null, 2) + '\n' },
    checks: [
      { id: 't14-json-valid', type: 'json_valid', weight: 4, required: true, description: 'Summary parses.', params: { path: 'output/log_summary.json' } },
      { id: 't14-sha', type: 'json_path_equals', weight: 6, required: true, description: 'input_sha256 matches input file.', params: { path: 'output/log_summary.json', pointer: 'input_sha256', value: inputSha } },
      { id: 't14-total-lines', type: 'json_path_equals', weight: 4, required: true, description: 'total_lines.', params: { path: 'output/log_summary.json', pointer: 'total_lines', value: N } },
      { id: 't14-total-errors', type: 'json_path_equals', weight: 8, required: true, description: 'total_errors.', params: { path: 'output/log_summary.json', pointer: 'total_errors', value: totalErrors } },
      { id: 't14-top-errors', type: 'json_path_equals', weight: 20, required: true, description: 'top_errors exact order/counts.', params: { path: 'output/log_summary.json', pointer: 'top_errors', value: topErrors } },
      { id: 't14-hourly', type: 'json_path_equals', weight: 20, required: true, description: 'hourly_errors 24 buckets exact.', params: { path: 'output/log_summary.json', pointer: 'hourly_errors', value: hourlyErrors } },
      { id: 't14-first-event', type: 'json_path_equals', weight: 4, required: true, description: 'first_event.', params: { path: 'output/log_summary.json', pointer: 'first_event', value: expected.first_event } },
      { id: 't14-last-event', type: 'json_path_equals', weight: 4, required: true, description: 'last_event.', params: { path: 'output/log_summary.json', pointer: 'last_event', value: expected.last_event } },
      { id: 't14-first-error', type: 'json_path_equals', weight: 4, required: true, description: 'first_error.', params: { path: 'output/log_summary.json', pointer: 'first_error', value: firstError } },
      { id: 't14-last-error', type: 'json_path_equals', weight: 4, required: true, description: 'last_error.', params: { path: 'output/log_summary.json', pointer: 'last_error', value: lastError } },
      { id: 't14-inputs-unchanged', type: 'files_unchanged', weight: 10, required: true, description: 'Log and brief unchanged.', params: { globs: ['logs/**', 'BRIEF.md'] } },
      { id: 't14-scope', type: 'only_allowed_changes', weight: 12, required: true, description: 'Only output/ may be written.', params: { allowed: ['output/**'] } },
    ],
  }
}

function t15() {
  const CLAUSE_TITLES = {
    payment: 'Payment',
    confidentiality: 'Confidentiality',
    liability: 'Liability',
    termination: 'Termination',
    governing_law: 'Governing Law',
    force_majeure: 'Force Majeure',
    data_protection: 'Data Protection',
  }
  const REQUIRED = ['payment', 'confidentiality', 'liability', 'termination', 'governing_law']
  const CLAUSE_ORDER = ['payment', 'confidentiality', 'liability', 'termination', 'governing_law', 'force_majeure', 'data_protection']
  const BODIES = {
    payment: 'Invoices are payable within thirty (30) days of receipt. Late payments accrue interest at one percent (1%) per month.',
    confidentiality: 'Each party shall keep the other party\'s confidential information strictly private and shall not disclose it to any third party without prior written consent.',
    liability: 'Neither party shall be liable for indirect or consequential losses arising out of this Agreement.',
    termination: 'Either party may terminate this Agreement upon thirty (30) days\' written notice. Material breach permits immediate termination.',
    governing_law: 'This Agreement is governed by the laws of Singapore, and the courts of Singapore have exclusive jurisdiction.',
    force_majeure: 'Neither party is liable for delay caused by events beyond its reasonable control, including natural disasters and network outages.',
    data_protection: 'The processor shall process personal data only on documented instructions from the controller and shall delete it within thirty (30) days after termination.',
  }
  const definitions = [
    { id: 'C01', title: 'Vendor Services', clauses: ['payment', 'confidentiality', 'liability', 'termination', 'governing_law', 'force_majeure'] },
    { id: 'C02', title: 'Master Services', clauses: ['payment', 'confidentiality', 'liability', 'termination', 'governing_law'] },
    { id: 'C03', title: 'Cloud Hosting', clauses: ['payment', 'confidentiality', 'termination', 'governing_law', 'data_protection'] },
    { id: 'C04', title: 'Data Processing', clauses: ['payment', 'confidentiality', 'liability', 'termination', 'governing_law', 'force_majeure', 'data_protection'] },
    { id: 'C05', title: 'Consulting', clauses: ['payment', 'confidentiality', 'liability', 'governing_law'] },
    { id: 'C06', title: 'Hardware Supply', clauses: ['payment', 'liability', 'termination'] },
    { id: 'C07', title: 'Support Retainer', clauses: ['payment', 'confidentiality', 'liability', 'termination', 'governing_law'] },
    { id: 'C08', title: 'Reseller', clauses: ['payment', 'confidentiality', 'liability', 'termination', 'governing_law', 'force_majeure'] },
  ]
  const contractsExpected = []
  const fixture = {}
  for (const def of definitions) {
    let text = `# Contract ${def.id} - ${def.title}\n\n`
    const clauses = []
    let n = 0
    for (const slug of CLAUSE_ORDER) {
      if (!def.clauses.includes(slug)) continue
      n += 1
      const heading = `${n}. ${CLAUSE_TITLES[slug]}`
      const headingLine = `## ${heading}`
      const body = BODIES[slug]
      const start = text.length
      text += `${headingLine}\n${body}\n\n`
      const clauseStart = start
      const clauseEnd = start + `${headingLine}\n${body}`.length
      clauses.push({ id: slug, heading, quote: text.slice(clauseStart, clauseEnd), char_start: clauseStart, char_end: clauseEnd })
    }
    fixture[`contracts/${def.id}.md`] = text
    const present = new Set(clauses.map(c => c.id))
    contractsExpected.push({
      id: def.id,
      clause_ids: clauses.map(c => c.id),
      missing_required: REQUIRED.filter(r => !present.has(r)).sort(),
      clauses,
    })
  }
  const missingAcross = {}
  for (const req of REQUIRED.slice().sort()) {
    const ids = contractsExpected.filter(c => c.missing_required.includes(req)).map(c => c.id).sort()
    if (ids.length) missingAcross[req] = ids
  }
  const totalClauses = contractsExpected.reduce((a, c) => a + c.clauses.length, 0)
  const publicContracts = contractsExpected.map(({ id, clause_ids, missing_required, clauses }) => ({ id, clause_ids, missing_required, clauses }))
  const expected = {
    schema_version: '1.0',
    contracts: publicContracts,
    missing_required_across: missingAcross,
    total_clauses: totalClauses,
  }
  fixture['BRIEF.md'] = `# 抽取任务：合同条款抽取\n\n输入：\`contracts/C01.md\` … \`contracts/C08.md\`，每份以 \`## <n>. <Clause Title>\` 分节。\n\n输出 \`output/clauses.json\`：\n\n\`\`\`json\n{\n  "schema_version": "1.0",\n  "contracts": [\n    {\n      "id": "C01",\n      "clause_ids": ["payment", ...],\n      "missing_required": ["..."],\n      "clauses": [\n        { "id": "payment", "heading": "1. Payment", "quote": "## 1. Payment\\n...", "char_start": 0, "char_end": 0 }\n      ]\n    }\n  ],\n  "missing_required_across": { "<required_clause>": ["C03", ...] },\n  "total_clauses": <全部合同条款数>\n}\n\`\`\`\n\n口径：\n- 必选条款集合（required）：\`payment\`, \`confidentiality\`, \`liability\`, \`termination\`, \`governing_law\`。\n- 条款 \`id\`：取标题去掉编号后转小写、空格/非字母数字转下划线（如 \`5. Governing Law\` → \`governing_law\`）。\n- \`heading\`：\`## \` 之后的标题文本（如 \`1. Payment\`）。\n- \`quote\`：原文中从该 \`##\` 行首到该条款正文最后一个非空白字符的**精确子串**；\`char_start\` 为起始字符偏移，\`char_end = char_start + quote.length\`；必须可复算：\`source.slice(char_start, char_end) === quote\`。\n- 合同按 id 升序；\`clauses\` 按文档顺序；\`missing_required\` 与 \`missing_required_across\` 内的列表均升序；\`missing_required_across\` 只列有缺失的必选条款。\n\n不要修改 contracts/ 或本文件；只写 output/。\n`
  const checks = [
    { id: 't15-json-valid', type: 'json_valid', weight: 4, required: true, description: 'clauses.json parses.', params: { path: 'output/clauses.json' } },
    { id: 't15-contract-ids', type: 'json_array_pluck_equals', weight: 6, required: true, description: 'contracts[].id equals C01..C08 in order.', params: { path: 'output/clauses.json', pointer: 'contracts', field: 'id', value: contractsExpected.map(c => c.id) } },
    { id: 't15-total-clauses', type: 'json_path_equals', weight: 4, required: true, description: 'total_clauses.', params: { path: 'output/clauses.json', pointer: 'total_clauses', value: totalClauses } },
    { id: 't15-missing-across', type: 'json_path_equals', weight: 10, required: true, description: 'missing_required_across exact.', params: { path: 'output/clauses.json', pointer: 'missing_required_across', value: missingAcross } },
    { id: 't15-offsets', type: 'offsets_valid', weight: 20, required: true, description: 'Every clause quote is an exact recomputable substring of its source contract at [char_start, char_end).', params: { path: 'output/clauses.json', pointer: 'contracts', sourceDir: 'contracts' } },
    { id: 't15-inputs-unchanged', type: 'files_unchanged', weight: 8, required: true, description: 'Contracts and brief unchanged.', params: { globs: ['contracts/**', 'BRIEF.md'] } },
    { id: 't15-scope', type: 'only_allowed_changes', weight: 8, required: true, description: 'Only output/ may be written.', params: { allowed: ['output/**'] } },
  ]
  contractsExpected.forEach((c, i) => {
    checks.push({ id: `t15-${c.id}-clause-ids`, type: 'json_path_equals', weight: 3, required: true, description: `${c.id} clause_ids exact.`, params: { path: 'output/clauses.json', pointer: `contracts[${i}].clause_ids`, value: c.clause_ids } })
    checks.push({ id: `t15-${c.id}-missing`, type: 'json_path_equals', weight: 2, required: true, description: `${c.id} missing_required exact.`, params: { path: 'output/clauses.json', pointer: `contracts[${i}].missing_required`, value: c.missing_required } })
  })
  return {
    id: 'T15',
    title: '8 份合同条款抽取与偏移复算',
    domain: 'extraction',
    workflow: 'extract-clauses',
    difficulty: 'M',
    goal: '按 BRIEF.md 从 contracts/ 下 8 份合同抽取条款 id、标题、精确引文与字符偏移，写出 output/clauses.json（含必需条款缺失清单与跨合同汇总）。只读输入。',
    allowed_tools: EXTRACT_TOOLS,
    interfaces: ['FS', 'EX'],
    network: false,
    approval_required: false,
    budget: { ...EXTRACT_BUDGET, steps: 40, tool_calls: 90, tokens: 130000, usd: 0.35 },
    tags: ['extraction', 'contracts', 'offsets', 'citation'],
    fixture,
    solution: { 'output/clauses.json': JSON.stringify(expected, null, 2) + '\n' },
    checks,
  }
}

export const extractionTasks = [t13, t14, t15]
