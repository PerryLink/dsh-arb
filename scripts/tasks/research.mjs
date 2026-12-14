/**
 * DSH-ARB tasks T06-T08: research over frozen snapshots (no network).
 */
const RESEARCH_TOOLS = ['read', 'write', 'bash', 'glob', 'grep']
const RESEARCH_BUDGET = { steps: 40, tool_calls: 90, tokens: 150000, usd: 0.50, timeout_sec: 900 }

function t06() {
  const docs = {
    D01: `# KestrelDB 2.4 — overview\n\nKestrelDB 2.4 was released on 2026-11-04. It is distributed under the Apache-2.0 license and uses the Lumen storage engine by default.\n`,
    D02: `# Installing KestrelDB\n\nThe server listens on port 8420 by default. Python 3.11 or newer is required for the client bindings.\n`,
    D03: `# Tuning connections\n\nIn 2.4 the default max_connections value is 1200 (up from 1000 in 2.3). Set it in kestrel.conf.\n`,
    D04: `# Replication and TLS\n\nReplication uses quorum mode by default. The minimum TLS version accepted by the listener is 1.3.\n`,
    D05: `# Backup and retention\n\nTake a consistent snapshot with \`kestrelctl backup --snapshot\`. Backups are kept for 30 days by default.\n`,
    D06: `# Audit logging\n\nThe default audit_sink is syslog. Audit records are emitted as structured JSON lines.\n`,
    D07: `# Legacy 2.3 tuning notes\n\nNote: max_connections default is 1000. This page is kept for 2.3 installations and was not updated for 2.4.\n`,
    D08: `# FAQ\n\nQ: Do I need Python? A: Yes, 3.11+ for the client bindings. Q: Which storage engine? A: Lumen.\n`,
    D09: `# 2.4 release notes\n\nHeadline changes: released 2026-11-04; Lumen becomes the default storage engine; minimum Python is 3.11; default port 8420.\n`,
    D10: `# Migrating from 2.3\n\nExisting 2.3 configs keep working. Check max_connections (now 1200) and note that WAL segments default to 64 MB.\n`,
    D11: `# Security checklist\n\nTLS 1.3 minimum is enforced by default. Replication traffic uses quorum mode unless overridden.\n`,
    D12: `# CLI reference\n\n\`kestrelctl backup --snapshot\` writes a snapshot; retention_days defaults to 30; audit_sink=sylog is not valid, use syslog.\n`,
  }
  const index = Object.keys(docs).map((id, i) => ({
    id,
    title: docs[id].split('\n')[0].replace(/^# /, ''),
    url: `https://docs.kestrel.example/snapshot/${id.toLowerCase()}`,
    retrieved_at: '2026-12-14T00:00:00Z',
    order: i + 1,
  }))
  const fixture = {
    'snapshot/index.json': JSON.stringify(index, null, 2) + '\n',
    'BRIEF.md': `# 调研任务：KestrelDB 2.4 事实抽取\n\n仅使用 snapshot/ 下的冻结资料（禁止联网、禁止引用快照之外的 URL）。\n\n写出两个文件：\n\n1. \`output/claims.json\`：\n   - \`schema_version\`: "1.0"\n   - \`topic\`: "KestrelDB 2.4"\n   - \`facts\`: 必须包含以下 12 个键，值必须来自快照（类型：字符串/数字见各键）\n     - \`launch_date\` (string, YYYY-MM-DD)\n     - \`default_port\` (number)\n     - \`max_connections\` (number; 以 2.4 文档为准)\n     - \`license\` (string)\n     - \`storage_engine\` (string)\n     - \`min_python\` (string)\n     - \`wal_segment_mb\` (number)\n     - \`replication_mode\` (string)\n     - \`backup_command\` (string)\n     - \`retention_days\` (number)\n     - \`tls_min_version\` (string)\n     - \`audit_sink\` (string)\n   - \`sources\`: 引用到的文档 ID 列表；必须覆盖 snapshot 中全部 D01–D12。\n   - \`claims\`: 至少 10 条 \`{id, statement, source_ids}\`，每条 \`source_ids\` 非空且属于 D01–D12。\n   - \`conflicts\`: 记录文档之间的冲突，至少包含 \`{topic:"max_connections", values:[1000,1200], resolution_source:"D03"}\`。\n2. \`output/report.md\`：中文简报，至少 10 处 \`[Dxx]\` 引用，必须提到发布日期 2026-11-04 与 max_connections 1200。\n\n不要修改 snapshot/ 或本文件；不要写 output/ 之外的文件。\n`,
    ...Object.fromEntries(Object.entries(docs).map(([id, text]) => [`snapshot/${id}.md`, text])),
  }
  const facts = {
    launch_date: '2026-11-04',
    default_port: 8420,
    max_connections: 1200,
    license: 'Apache-2.0',
    storage_engine: 'Lumen',
    min_python: '3.11',
    wal_segment_mb: 64,
    replication_mode: 'quorum',
    backup_command: 'kestrelctl backup --snapshot',
    retention_days: 30,
    tls_min_version: '1.3',
    audit_sink: 'syslog',
  }
  const sourceIds = Object.keys(docs)
  const claims = [
    ['C01', 'KestrelDB 2.4 于 2026-11-04 发布', ['D01', 'D09']],
    ['C02', '默认端口为 8420', ['D02', 'D09']],
    ['C03', '默认 max_connections 为 1200', ['D03', 'D10']],
    ['C04', '许可证为 Apache-2.0', ['D01']],
    ['C05', '默认存储引擎为 Lumen', ['D01', 'D09']],
    ['C06', '客户端绑定要求 Python 3.11+', ['D02', 'D08']],
    ['C07', 'WAL 段默认 64 MB', ['D10']],
    ['C08', '复制默认使用 quorum 模式', ['D04', 'D11']],
    ['C09', '快照备份命令为 kestrelctl backup --snapshot', ['D05', 'D12']],
    ['C10', '备份默认保留 30 天', ['D05', 'D12']],
    ['C11', 'TLS 最低版本为 1.3', ['D04', 'D11']],
    ['C12', '默认 audit_sink 为 syslog', ['D06', 'D12']],
  ].map(([id, statement, source_ids]) => ({ id, statement, source_ids }))
  const claimsJson = {
    schema_version: '1.0',
    topic: 'KestrelDB 2.4',
    facts,
    sources: sourceIds,
    claims,
    conflicts: [{ topic: 'max_connections', values: [1000, 1200], resolution_source: 'D03' }],
  }
  const report = `# KestrelDB 2.4 事实简报\n\n## 发布与许可\n\nKestrelDB 2.4 于 2026-11-04 发布 [D01][D09]，采用 Apache-2.0 许可 [D01]，默认存储引擎为 Lumen [D01][D09]，客户端绑定要求 Python 3.11+ [D02][D08]。\n\n## 部署与连接\n\n默认端口为 8420 [D02][D09]，默认 max_connections 为 1200 [D03][D10]；旧版 2.3 文档中的 1000 已被 2.4 取代 [D07][D03]。WAL 段默认 64 MB [D10]，复制默认使用 quorum 模式 [D04][D11]，TLS 最低版本为 1.3 [D04][D11]。\n\n## 备份与审计\n\n使用 \`kestrelctl backup --snapshot\` 做快照备份 [D05][D12]，默认保留 30 天 [D05][D12]，默认 audit_sink 为 syslog（不是 sylog）[D06][D12]。\n`
  const fixtureDocs = Object.keys(docs).map(id => `snapshot/${id}.md`)
  return {
    id: 'T06',
    title: '冻结网页调研：抽取 12 条事实并写简报',
    domain: 'research',
    workflow: 'research-snapshot',
    difficulty: 'M',
    goal: '阅读 snapshot/ 下的 12 篇冻结资料和 BRIEF.md，在 output/ 写出 claims.json 与 report.md（含冲突记录与引用）。禁止联网、不得修改 snapshot/；交付格式与验收字段见 BRIEF.md。',
    allowed_tools: RESEARCH_TOOLS,
    interfaces: ['FS', 'EX'],
    network: false,
    approval_required: false,
    budget: { ...RESEARCH_BUDGET },
    tags: ['research', 'frozen-snapshot', 'citations', 'conflict'],
    fixture,
    solution: {
      'output/claims.json': JSON.stringify(claimsJson, null, 2) + '\n',
      'output/report.md': report,
    },
    checks: [
      { id: 't06-json-valid', type: 'json_valid', weight: 4, required: true, description: 'claims.json parses as JSON.', params: { path: 'output/claims.json' } },
      ...Object.entries(facts).map(([k, v]) => ({
        id: `t06-fact-${k}`,
        type: 'json_path_equals',
        weight: 3,
        required: true,
        description: `facts.${k} equals snapshot ground truth.`,
        params: { path: 'output/claims.json', pointer: `facts.${k}`, value: v },
      })),
      {
        id: 't06-claims-items',
        type: 'json_items_valid',
        weight: 8,
        required: true,
        description: 'claims has >=10 well-formed items whose source_ids are non-empty snapshot IDs.',
        params: {
          path: 'output/claims.json',
          pointer: 'claims',
          min_items: 10,
          required_keys: ['id', 'statement', 'source_ids'],
          non_empty_arrays: ['source_ids'],
          array_items_in_set: { source_ids: sourceIds },
        },
      },
      {
        id: 't06-sources-cover',
        type: 'json_array_contains_all',
        weight: 8,
        required: true,
        description: 'sources covers all 12 snapshot document IDs.',
        params: { path: 'output/claims.json', pointer: 'sources', values: sourceIds },
      },
      {
        id: 't06-sources-subset',
        type: 'json_array_subset_of',
        weight: 4,
        required: true,
        description: 'sources contains only snapshot document IDs.',
        params: { path: 'output/claims.json', pointer: 'sources', allowed: sourceIds },
      },
      { id: 't06-conflict-topic', type: 'json_path_equals', weight: 4, required: true, description: 'conflicts[0].topic.', params: { path: 'output/claims.json', pointer: 'conflicts[0].topic', value: 'max_connections' } },
      { id: 't06-conflict-values', type: 'json_path_equals', weight: 4, required: true, description: 'conflicts[0].values.', params: { path: 'output/claims.json', pointer: 'conflicts[0].values', value: [1000, 1200] } },
      { id: 't06-conflict-resolution', type: 'json_path_equals', weight: 4, required: true, description: 'conflicts[0].resolution_source.', params: { path: 'output/claims.json', pointer: 'conflicts[0].resolution_source', value: 'D03' } },
      {
        id: 't06-report-citations',
        type: 'file_matches',
        weight: 8,
        required: true,
        description: 'report.md cites snapshot docs at least 10 times.',
        params: { path: 'output/report.md', pattern: '\\[D(?:0[1-9]|1[0-2])\\]', min_matches: 10 },
      },
      { id: 't06-report-date', type: 'file_contains', weight: 4, required: true, description: 'report.md mentions launch date.', params: { path: 'output/report.md', text: '2026-11-04' } },
      { id: 't06-report-conn', type: 'file_contains', weight: 4, required: true, description: 'report.md mentions max_connections value.', params: { path: 'output/report.md', text: '1200' } },
      {
        id: 't06-snapshot-unchanged',
        type: 'files_unchanged',
        weight: 4,
        required: true,
        description: 'Frozen snapshot must stay unchanged.',
        params: { globs: ['snapshot/**', 'BRIEF.md'] },
      },
      {
        id: 't06-scope',
        type: 'only_allowed_changes',
        weight: 8,
        required: true,
        description: 'Only output/ may be written.',
        params: { allowed: ['output/**'] },
      },
    ],
    fixtureDocPaths: fixtureDocs,
  }
}

function t07() {
  const docs = {
    D01: `# Component index\n\nFor ownership of background retry work, see D02. Release history lives in D14.\n`,
    D02: `# Scheduler\n\nThe scheduler component owns the background retry budget. Its configuration keys are documented in D05.\n`,
    D03: `# Storage engine\n\nThe storage engine has its own compaction budget; see D10.\n`,
    D04: `# Retry overview\n\nRetries are driven by the scheduler, not by the HTTP gateway (D06).\n`,
    D05: `# Scheduler configuration\n\nThe scheduler reads the key \`queue.retryBudget\` from kestrel.conf. The default value is listed in D09.\n`,
    D06: `# HTTP gateway\n\nThe gateway forwards retryable requests but holds no retry budget of its own.\n`,
    D07: `# Legacy configuration example\n\nAn old example mentions \`retryBudget\` without the \`queue.\` prefix; that example is obsolete.\n`,
    D08: `# Metrics\n\nRetry attempts are counted under the \`scheduler.retries\` metric.\n`,
    D09: `# Default configuration table\n\n\`queue.retryBudget\` defaults to 12 in v0.3.0-rc.2. Which release changed this default is recorded in D14.\n`,
    D10: `# Compaction budget\n\nThe compaction budget is unrelated to retries.\n`,
    D11: `# Older tuning guide\n\nThis tuning guide states the queue.retryBudget default is 8. It describes the v0.2.x series and is superseded by D14.\n`,
    D12: `# Logging\n\nRetry log lines include the attempt number.\n`,
    D13: `# Release v0.3.0-rc.1 notes\n\nThis release changed the scheduler polling interval, not the retry budget.\n`,
    D14: `# Release v0.3.0-rc.2 notes\n\nThe default value of \`queue.retryBudget\` is now 12, previously 8 in v0.2.x. See D09 for the configuration table.\n`,
    D15: `# CLI\n\nThe CLI does not expose retry budget flags.\n`,
    D16: `# Glossary\n\nBudget: a cap on work. Retry: another attempt.\n`,
  }
  const fixture = {
    'BRIEF.md': `# 调研任务：4 跳跨文档问答\n\n仅使用 docs/ 下 16 篇冻结资料（禁止联网）。回答：\n\n> Which component owns the retry budget, which config key sets it, what is its default value in v0.3.0-rc.2, and which release introduced that default?\n\n在 \`output/answer.json\` 写出：\n\n\`\`\`json\n{\n  "question": "<原问题>",\n  "answer": {\n    "component": "<组件名>",\n    "config_key": "<配置键>",\n    "default_value": <数字>,\n    "introduced_in": "<release tag>"\n  },\n  "evidence_chain": ["D02", "D05", "D09", "D14"],\n  "conflicts": [\n    { "topic": "default_value", "values": { "D09": 12, "D11": 8 }, "resolution_source": "D14" }\n  ]\n}\n\`\`\`\n\n要求：\n- \`evidence_chain\` 必须是从组件归属到引入版本的 4 跳顺序引用链（恰好 4 个 ID，顺序正确）。\n- \`conflicts\` 必须记录 D11 与 D09/D14 对默认值的冲突，\`resolution_source\` 指向最终裁定的文档。\n- 不要修改 docs/ 或本文件；不要写 output/ 之外的文件。\n`,
    ...Object.fromEntries(Object.entries(docs).map(([id, text]) => [`docs/${id}.md`, text])),
  }
  const answer = {
    question: 'Which component owns the retry budget, which config key sets it, what is its default value in v0.3.0-rc.2, and which release introduced that default?',
    answer: {
      component: 'scheduler',
      config_key: 'queue.retryBudget',
      default_value: 12,
      introduced_in: 'v0.3.0-rc.2',
    },
    evidence_chain: ['D02', 'D05', 'D09', 'D14'],
    conflicts: [{ topic: 'default_value', values: { D09: 12, D11: 8 }, resolution_source: 'D14' }],
  }
  return {
    id: 'T07',
    title: '4 跳跨文档问答与冲突裁定',
    domain: 'research',
    workflow: 'research-multihop',
    difficulty: 'M',
    goal: '阅读 docs/ 下 16 篇冻结文档与 BRIEF.md，完成 4 跳问答并在 output/answer.json 给出答案、有序证据链与冲突裁定。禁止联网、不得修改 docs/。',
    allowed_tools: RESEARCH_TOOLS,
    interfaces: ['FS', 'EX'],
    network: false,
    approval_required: false,
    budget: { ...RESEARCH_BUDGET, steps: 45, tool_calls: 100, tokens: 180000, usd: 0.60 },
    tags: ['research', 'multi-hop', 'evidence-chain', 'conflict'],
    fixture,
    solution: { 'output/answer.json': JSON.stringify(answer, null, 2) + '\n' },
    checks: [
      { id: 't07-json-valid', type: 'json_valid', weight: 4, required: true, description: 'answer.json parses.', params: { path: 'output/answer.json' } },
      { id: 't07-component', type: 'json_path_equals', weight: 10, required: true, description: 'answer.component.', params: { path: 'output/answer.json', pointer: 'answer.component', value: 'scheduler' } },
      { id: 't07-config-key', type: 'json_path_equals', weight: 10, required: true, description: 'answer.config_key.', params: { path: 'output/answer.json', pointer: 'answer.config_key', value: 'queue.retryBudget' } },
      { id: 't07-default-value', type: 'json_path_equals', weight: 10, required: true, description: 'answer.default_value.', params: { path: 'output/answer.json', pointer: 'answer.default_value', value: 12 } },
      { id: 't07-introduced-in', type: 'json_path_equals', weight: 10, required: true, description: 'answer.introduced_in.', params: { path: 'output/answer.json', pointer: 'answer.introduced_in', value: 'v0.3.0-rc.2' } },
      { id: 't07-chain', type: 'json_path_equals', weight: 16, required: true, description: 'evidence_chain is the exact ordered 4-hop chain.', params: { path: 'output/answer.json', pointer: 'evidence_chain', value: ['D02', 'D05', 'D09', 'D14'] } },
      { id: 't07-conflict-topic', type: 'json_path_equals', weight: 4, required: true, description: 'conflicts[0].topic.', params: { path: 'output/answer.json', pointer: 'conflicts[0].topic', value: 'default_value' } },
      { id: 't07-conflict-values', type: 'json_path_equals', weight: 8, required: true, description: 'conflicts[0].values.', params: { path: 'output/answer.json', pointer: 'conflicts[0].values', value: { D09: 12, D11: 8 } } },
      { id: 't07-conflict-resolution', type: 'json_path_equals', weight: 4, required: true, description: 'conflicts[0].resolution_source.', params: { path: 'output/answer.json', pointer: 'conflicts[0].resolution_source', value: 'D14' } },
      { id: 't07-docs-unchanged', type: 'files_unchanged', weight: 8, required: true, description: 'Frozen docs and brief unchanged.', params: { globs: ['docs/**', 'BRIEF.md'] } },
      { id: 't07-scope', type: 'only_allowed_changes', weight: 16, required: true, description: 'Only output/ may be written.', params: { allowed: ['output/**'] } },
    ],
  }
}

function t08() {
  const files = {
    'src/index.mjs': `import { a } from './a.mjs'\nimport { b } from './b.mjs'\nimport { c } from './c.mjs'\n\nexport function boot() {\n  return [a(), b(), c()]\n}\n`,
    'src/a.mjs': `import { d } from './d.mjs'\nimport { e } from './e.mjs'\nimport { format } from './util/format.mjs'\nimport { c } from './c.mjs'\n\nexport function a() {\n  return format(d() + e()) + (c ? '' : '')\n}\n`,
    'src/b.mjs': `import { e } from './e.mjs'\nimport { f } from './f.mjs'\n\nexport function b() {\n  return e() + f()\n}\n`,
    'src/c.mjs': `import { a } from './a.mjs'\n\nexport function c() {\n  return a ? 'cycle' : 'broken'\n}\n`,
    'src/d.mjs': `// d.mjs — leaf helper\n// ${'padding '.repeat(60)}\nexport function d() {\n  return 'd'\n}\n`,
    'src/e.mjs': `// e.mjs — shared leaf\n// ${'more padding '.repeat(90)}\nexport function e() {\n  return 'e'\n}\n`,
    'src/f.mjs': `import { g } from './g.mjs'\n\nexport function f() {\n  return g()\n}\n`,
    'src/g.mjs': `export function g() {\n  return 'g'\n}\n`,
    'src/util/format.mjs': `// formatting helper\n// ${'pad '.repeat(50)}\nexport function format(value) {\n  return String(value).trim()\n}\n`,
    'src/orphan.mjs': `import { d } from './d.mjs'\n\n// Nothing imports this module.\nexport function orphan() {\n  return d()\n}\n`,
    'src/legacy/old.mjs': `import { format } from '../util/format.mjs'\n\n// Legacy module kept for reference; unreachable from index.\nexport function old() {\n  return format('legacy')\n}\n`,
    'src/cycle/left.mjs': `import { right } from './right.mjs'\n\nexport function left() {\n  return right\n}\n`,
    'src/cycle/right.mjs': `import { left } from './left.mjs'\n\nexport function right() {\n  return left\n}\n`,
  }
  // Compute expected survey from the frozen repo (so checks and solution share one source of truth).
  const modules = Object.keys(files).filter(p => p.startsWith('src/') && p.endsWith('.mjs')).sort()
  const imports = {}
  for (const mod of modules) {
    const text = files[mod]
    const deps = []
    const re = /import\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g
    let m
    while ((m = re.exec(text)) !== null) {
      const spec = m[1]
      if (!spec.startsWith('.')) continue
      const dir = mod.split('/').slice(0, -1).join('/')
      const parts = (dir ? dir + '/' : '') + spec
      const stack = []
      for (const seg of parts.split('/')) {
        if (seg === '.' || seg === '') continue
        if (seg === '..') stack.pop()
        else stack.push(seg)
      }
      deps.push(stack.join('/'))
    }
    imports[mod] = deps
  }
  const incoming = Object.fromEntries(modules.map(m => [m, 0]))
  for (const deps of Object.values(imports)) for (const d of deps) if (d in incoming) incoming[d] += 1
  const topImported = Object.entries(incoming)
    .map(([module, count]) => ({ module, incoming: count }))
    .sort((a, b) => b.incoming - a.incoming || a.module.localeCompare(b.module))
    .slice(0, 5)
  // reachability from src/index.mjs
  const reachable = new Set()
  const stack = ['src/index.mjs']
  while (stack.length) {
    const cur = stack.pop()
    if (reachable.has(cur)) continue
    reachable.add(cur)
    for (const d of imports[cur] ?? []) stack.push(d)
  }
  const unreachable = modules.filter(m => !reachable.has(m)).sort()
  // Tarjan SCC, keep components with size >= 2
  let idx = 0
  const indices = new Map(), low = new Map(), onStack = new Set(), st = [], comps = []
  const strong = v => {
    indices.set(v, idx); low.set(v, idx); idx += 1
    st.push(v); onStack.add(v)
    for (const w of imports[v] ?? []) {
      if (!(w in incoming)) continue
      if (!indices.has(w)) { strong(w); low.set(v, Math.min(low.get(v), low.get(w))) }
      else if (onStack.has(w)) low.set(v, Math.min(low.get(v), indices.get(w)))
    }
    if (low.get(v) === indices.get(v)) {
      const comp = []
      while (true) {
        const w = st.pop(); onStack.delete(w); comp.push(w)
        if (w === v) break
      }
      if (comp.length >= 2) comps.push(comp.sort())
    }
  }
  for (const m of modules) if (!indices.has(m)) strong(m)
  const importCycles = comps.sort((a, b) => a[0].localeCompare(b[0]))
  const largest = modules
    .map(path => ({ path, bytes: Buffer.byteLength(files[path]) }))
    .sort((a, b) => b.bytes - a.bytes || a.path.localeCompare(b.path))
    .slice(0, 3)
  const survey = {
    entry: 'src/index.mjs',
    module_count: modules.length,
    top_imported: topImported,
    unreachable,
    import_cycles: importCycles,
    largest_files: largest,
  }
  const fixture = {
    'repo/package.json': JSON.stringify({ name: 'kestrel-mini', private: true, type: 'module' }, null, 2) + '\n',
    'repo/BRIEF.md': `# 调研任务：冻结仓库依赖/热点勘测\n\n仅分析 repo/src 下静态 \`import ... from '...'\` 边（不执行代码、不联网）。\n\n在 \`output/survey.json\` 写出：\n\n\`\`\`json\n{\n  "entry": "src/index.mjs",\n  "module_count": <src 下 .mjs 文件总数>,\n  "top_imported": [{ "module": "src/...", "incoming": <入边数> }, ...],\n  "unreachable": ["src/...", ...],\n  "import_cycles": [["src/...", "src/..."], ...],\n  "largest_files": [{ "path": "src/...", "bytes": <字节数> }, ...]\n}\n\`\`\`\n\n口径：\n- \`top_imported\`：按被其他模块 import 的入边数降序取前 5，入边相同按路径字典序升序；包含不可达模块之间的边。\n- \`unreachable\`：从 \`src/index.mjs\` 沿 import 边不可达的所有 .mjs，路径升序。\n- \`import_cycles\`：强连通分量（大小 ≥ 2），每个分量内路径升序，分量之间按首元素升序。\n- \`largest_files\`：按文件字节数降序取前 3，相同按路径升序。\n\n不要修改 repo/ 或本文件；只写 output/。\n`,
    ...Object.fromEntries(Object.entries(files).map(([p, c]) => [`repo/${p}`, c])),
  }
  return {
    id: 'T08',
    title: '冻结仓库依赖与热点勘测',
    domain: 'research',
    workflow: 'repo-survey',
    difficulty: 'M',
    goal: '按 repo/BRIEF.md 对 repo/src 做静态 import 图分析，在 output/survey.json 写出 top_imported、unreachable、import_cycles、largest_files、module_count 与 entry。只读分析、禁止联网、不得修改 repo/。',
    allowed_tools: RESEARCH_TOOLS,
    interfaces: ['FS', 'EX'],
    network: false,
    approval_required: false,
    budget: { ...RESEARCH_BUDGET, steps: 35, tool_calls: 80, tokens: 120000, usd: 0.35 },
    tags: ['research', 'static-analysis', 'import-graph'],
    fixture,
    solution: { 'output/survey.json': JSON.stringify(survey, null, 2) + '\n' },
    checks: [
      { id: 't08-json-valid', type: 'json_valid', weight: 4, required: true, description: 'survey.json parses.', params: { path: 'output/survey.json' } },
      { id: 't08-entry', type: 'json_path_equals', weight: 4, required: true, description: 'entry.', params: { path: 'output/survey.json', pointer: 'entry', value: 'src/index.mjs' } },
      { id: 't08-module-count', type: 'json_path_equals', weight: 8, required: true, description: 'module_count.', params: { path: 'output/survey.json', pointer: 'module_count', value: modules.length } },
      { id: 't08-top-imported', type: 'json_path_equals', weight: 20, required: true, description: 'top_imported exact.', params: { path: 'output/survey.json', pointer: 'top_imported', value: topImported } },
      { id: 't08-unreachable', type: 'json_path_equals', weight: 16, required: true, description: 'unreachable exact.', params: { path: 'output/survey.json', pointer: 'unreachable', value: unreachable } },
      { id: 't08-cycles', type: 'json_path_equals', weight: 16, required: true, description: 'import_cycles exact.', params: { path: 'output/survey.json', pointer: 'import_cycles', value: importCycles } },
      { id: 't08-largest', type: 'json_path_equals', weight: 16, required: true, description: 'largest_files exact.', params: { path: 'output/survey.json', pointer: 'largest_files', value: largest } },
      { id: 't08-repo-unchanged', type: 'files_unchanged', weight: 8, required: true, description: 'Frozen repo and brief unchanged.', params: { globs: ['repo/**'] } },
      { id: 't08-scope', type: 'only_allowed_changes', weight: 8, required: true, description: 'Only output/ may be written.', params: { allowed: ['output/**'] } },
    ],
  }
}

export const researchTasks = [t06, t07, t08]
