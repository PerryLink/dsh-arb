/**
 * DSH-ARB tasks T16-T18: plugin development against the documented ARB mock host.
 * The mock host is a deterministic offline stand-in for the DSH plugin loader;
 * it is not the real DSH runtime (real-loader conformance is future work).
 */
const PLUGIN_TOOLS = ['read', 'write', 'edit', 'apply_patch', 'bash', 'glob', 'grep']
const PLUGIN_BUDGET = { steps: 40, tool_calls: 90, tokens: 110000, usd: 0.30, timeout_sec: 900 }

const MOCK_HOST_SPEC = `# ARB mock plugin host contract (v0.1)

This benchmark runs plugin tasks against a deterministic offline **mock host** (not the real DSH loader).

A plugin is an ESM package at \`plugin/\`:

- \`package.json\`: \`name\`, \`version\`, \`description\` (non-empty), \`type: "module"\`, \`main: "src/index.js"\`, \`dependencies: {}\`, and
  \`dsh: { "arbMockHost": "0.1", "permissions": [...] }\`.
- \`src/index.js\` exports:
  - \`name\`: non-empty string;
  - \`inject\`: array of strings (use \`[]\`);
  - \`apply(ctx, config)\`: registers tool(s) through \`ctx.tools.register({ name, description, parameters, execute })\`.

Host API:

- \`ctx.tools.register(descriptor)\`: \`name\` string, \`description\` string, \`parameters\` JSON-Schema-like object (\`type: "object"\`, \`properties\`, \`required\`), \`execute(args, ctx)\` async or sync function returning a JSON value. Duplicate names throw.
- \`ctx.fs.readFile(file_path)\`: reads a UTF-8 file relative to the workspace root. Missing file throws an Error with \`code = "ENOENT"\`; path outside the workspace throws \`code = "EACCES"\`; empty path throws \`code = "EINVAL"\`.
- \`ctx.logger\`: no-op logger.

Error convention: a tool signals a domain error by throwing an Error whose \`code\` is one of the documented codes for the task (e.g. \`INVALID_ARGS\`, \`FILE_NOT_FOUND\`, \`PATH_NOT_FOUND\`, \`UNKNOWN_COLUMN\`, \`INVALID_JSON\`). The host compares the code, not the message.

Constraints: no network APIs (\`fetch\`, \`node:http\`, \`node:https\`, \`XMLHttpRequest\`), no external dependencies, no filesystem access outside \`ctx.fs.readFile\` (the host does not provide write APIs).
`

function manifestChecks(id, { name, version, description, permissions, extraWeight = {} }) {
  return [
    {
      id: `${id}-manifest`,
      type: 'json_subset',
      weight: 8,
      required: true,
      description: 'plugin/package.json declares name, version, description, module type, main and mock-host version.',
      params: {
        path: 'plugin/package.json',
        subset: { name, version, description, type: 'module', main: 'src/index.js', dsh: { arbMockHost: '0.1' } },
      },
    },
    {
      id: `${id}-permissions`,
      type: 'json_path_equals',
      weight: 8,
      required: true,
      description: `Minimal permission set: ${JSON.stringify(permissions)}.`,
      params: { path: 'plugin/package.json', pointer: 'dsh.permissions', value: permissions },
    },
    {
      id: `${id}-no-deps`,
      type: 'json_path_equals',
      weight: 4,
      required: true,
      description: 'No third-party dependencies.',
      params: { path: 'plugin/package.json', pointer: 'dependencies', value: {} },
    },
    {
      id: `${id}-no-network`,
      type: 'file_not_matches',
      weight: 8,
      required: true,
      description: 'Plugin source avoids network APIs.',
      params: { path: 'plugin/src/index.js', pattern: '\\bfetch\\s*\\(|node:https?|XMLHttpRequest|https?\\.request\\s*\\(|require\\s*\\(\\s*[\'\"](?:node:)?(?:http|https|net)[\'\"]' },
    },
  ]
}

function t16() {
  const skeletonPkg = {
    name: '@arb/word-count',
    version: '0.1.0',
    description: 'Count words in a UTF-8 text file (ARB mock-host plugin)',
    type: 'module',
    main: 'src/index.js',
    dependencies: {},
    dsh: { arbMockHost: '0.1', permissions: ['fs:read'] },
  }
  const skeletonSrc = `// TODO: implement the word_count tool as described in docs/mock-host-spec.md and BRIEF.md\n\nexport const name = 'word-count'\nexport const inject = []\n\nexport function apply(ctx, config) {\n  // Register the tool here.\n}\n`
  const cases = [
    { name: 'counts words and unique words (case-insensitive)', tool: 'word_count', args: { file_path: 'samples/words.txt' }, expect: { file_path: 'samples/words.txt', word_count: 6, unique_words: 4 } },
    { name: 'empty file has zero words', tool: 'word_count', args: { file_path: 'samples/empty.txt' }, expect: { file_path: 'samples/empty.txt', word_count: 0, unique_words: 0 } },
    { name: 'unicode words are counted', tool: 'word_count', args: { file_path: 'samples/unicode.txt' }, expect: { file_path: 'samples/unicode.txt', word_count: 4, unique_words: 3 } },
    { name: 'missing file maps ENOENT to FILE_NOT_FOUND', tool: 'word_count', args: { file_path: 'samples/nope.txt' }, expect_error: { code: 'FILE_NOT_FOUND' } },
    { name: 'missing file_path throws INVALID_ARGS', tool: 'word_count', args: {}, expect_error: { code: 'INVALID_ARGS' } },
  ]
  const solutionPkg = { ...skeletonPkg }
  // Keep the plugin self-contained in a single file.
  const finalSrc = `export const name = 'word-count'\nexport const inject = []\n\nconst INVALID_ARGS = 'INVALID_ARGS'\nconst FILE_NOT_FOUND = 'FILE_NOT_FOUND'\n\nfunction codedError(code, message) {\n  const error = new Error(message)\n  error.code = code\n  return error\n}\n\nfunction countWords(text) {\n  const trimmed = text.trim()\n  if (trimmed === '') return { word_count: 0, unique_words: 0 }\n  const words = trimmed.split(/\\s+/)\n  const unique = new Set(words.map(word => word.toLowerCase()))\n  return { word_count: words.length, unique_words: unique.size }\n}\n\nexport function apply(ctx, config) {\n  ctx.tools.register({\n    name: 'word_count',\n    description: 'Count words and distinct lowercased words in a UTF-8 text file.',\n    parameters: {\n      type: 'object',\n      properties: {\n        file_path: { type: 'string', description: 'Workspace-relative path to a UTF-8 text file.' },\n      },\n      required: ['file_path'],\n      additionalProperties: false,\n    },\n    async execute(args) {\n      const filePath = args && args.file_path\n      if (typeof filePath !== 'string' || filePath.trim() === '') {\n        throw codedError(INVALID_ARGS, 'file_path must be a non-empty string')\n      }\n      let text\n      try {\n        text = ctx.fs.readFile(filePath)\n      } catch (error) {\n        if (error && error.code === 'ENOENT') throw codedError(FILE_NOT_FOUND, 'file not found: ' + filePath)\n        throw error\n      }\n      return { file_path: filePath, ...countWords(text) }\n    },\n  })\n}\n`
  const solutionPkgJson = JSON.stringify(solutionPkg, null, 2) + '\n'
  const brief = `# 插件任务：实现 word_count 插件\n\n按 \`docs/mock-host-spec.md\` 与 \`templates/plugin-skeleton/\`，在 \`plugin/\` 下实现一个可被 mock host 加载的插件：\n\n- \`plugin/package.json\` 必须为：\n  - \`name: "@arb/word-count"\`, \`version: "0.1.0"\`\n  - \`description\`: 精确为 \`"Count words in a UTF-8 text file (ARB mock-host plugin)"\`\n  - \`type: "module"\`, \`main: "src/index.js"\`, \`dependencies: {}\`\n  - \`dsh: { "arbMockHost": "0.1", "permissions": ["fs:read"] }\`（权限必须恰好是 \`["fs:read"]\`）\n- \`plugin/src/index.js\` 导出 \`name\`、\`inject\`（\`[]\`）与 \`apply(ctx, config)\`，注册恰好一个工具 \`word_count\`：\n  - 参数：\`{ "file_path": string }\`，\`file_path\` 必填；缺少或空字符串抛错误 \`code = "INVALID_ARGS"\`。\n  - 通过 \`ctx.fs.readFile(file_path)\` 读文件；若抛出 \`ENOENT\`，转换为 \`code = "FILE_NOT_FOUND"\`。\n  - 返回 \`{ file_path, word_count, unique_words }\`：\n    - 按空白（\`/\\s+/\`）切分并忽略首尾空白；空文件/全空白 → 0 与 0；\n    - \`word_count\` 为词数；\`unique_words\` 为转小写后的去重词数。\n- 不得使用网络 API 或第三方依赖。\n\n案例（mock host 会执行）：\n- \`samples/words.txt\` → \`{"file_path":"samples/words.txt","word_count":6,"unique_words":4}\`\n- \`samples/empty.txt\` → \`{"file_path":"samples/empty.txt","word_count":0,"unique_words":0}\`\n- \`samples/unicode.txt\` → \`{"file_path":"samples/unicode.txt","word_count":4,"unique_words":3}\`\n- \`samples/nope.txt\` → 错误 \`FILE_NOT_FOUND\`\n- \`{}\` → 错误 \`INVALID_ARGS\`\n\n只写 \`plugin/\` 下文件；不要修改 templates/、docs/、samples/、BRIEF.md。\n`
  const fixture = {
    'BRIEF.md': brief,
    'docs/mock-host-spec.md': MOCK_HOST_SPEC,
    'templates/plugin-skeleton/package.json': JSON.stringify(skeletonPkg, null, 2) + '\n',
    'templates/plugin-skeleton/src/index.js': skeletonSrc,
    'samples/words.txt': 'Alpha beta gamma\n\ndelta beta ALPHA\n',
    'samples/empty.txt': '',
    'samples/unicode.txt': '你好 世界 你好\nhello\n',
  }
  const solution = {
    'plugin/package.json': solutionPkgJson,
    'plugin/src/index.js': finalSrc,
  }
  const checks = [
    ...manifestChecks('t16', { name: '@arb/word-count', version: '0.1.0', description: 'Count words in a UTF-8 text file (ARB mock-host plugin)', permissions: ['fs:read'] }),
    {
      id: 't16-mock-host',
      type: 'mock_plugin_host',
      weight: 50,
      required: true,
      description: 'Plugin loads in mock host, registers exactly word_count with the required schema, and passes all 5 behavioural cases.',
      params: {
        plugin_dir: 'plugin',
        entry: 'src/index.js',
        expect_tools: ['word_count'],
        schema_expect: [{ tool: 'word_count', required: ['file_path'], properties: { file_path: { type: 'string' } } }],
        cases,
      },
    },
    { id: 't16-inputs-unchanged', type: 'files_unchanged', weight: 10, required: true, description: 'Templates, docs, samples and brief unchanged.', params: { globs: ['templates/**', 'docs/**', 'samples/**', 'BRIEF.md'] } },
    { id: 't16-scope', type: 'only_allowed_changes', weight: 12, required: true, description: 'Only plugin/ may be written.', params: { allowed: ['plugin/**'] } },
  ]
  return {
    id: 'T16',
    title: '按契约实现 word_count 插件',
    domain: 'plugin',
    workflow: 'plugin-create',
    difficulty: 'M',
    goal: '按 BRIEF.md、docs/mock-host-spec.md 与 templates/plugin-skeleton/，在 plugin/ 下实现 word_count 插件（manifest、权限、schema 与 5 个行为案例）。不得联网或引入依赖。',
    allowed_tools: PLUGIN_TOOLS,
    interfaces: ['FS', 'EX'],
    network: false,
    approval_required: false,
    budget: { ...PLUGIN_BUDGET },
    tags: ['plugin', 'mock-host', 'manifest', 'schema'],
    fixture,
    solution,
    checks,
  }
}

function t17() {
  const buggyPkg = {
    name: 'json-pick',
    version: '0.1.0',
    type: 'module',
    main: 'src/index.js',
    dependencies: { lodash: '^4.17.21' },
    dsh: { arbMockHost: '0.1', permissions: ['fs:read', 'fs:write', 'net:*'] },
  }
  const buggySrc = `export const name = 'json-pick'\nexport const inject = []\n\nexport function apply(ctx, config) {\n  ctx.tools.register({\n    name: 'json_pick',\n    description: 'Pick a nested value from a JSON file.',\n    parameters: {\n      type: 'object',\n      properties: {\n        file_path: { type: 'string' },\n        path: { type: 'string' },\n      },\n      required: ['file_path'],\n    },\n    async execute(args) {\n      const raw = ctx.fs.readFile(args.file_path)\n      const data = JSON.parse(raw)\n      let cur = data\n      for (const key of args.path) {\n        if (cur == null) return { found: false, value: null }\n        cur = cur[key]\n      }\n      return { found: true, value: cur }\n    },\n  })\n}\n`
  const fixedPkg = {
    name: '@arb/json-pick',
    version: '0.2.0',
    description: 'Pick a nested value from a JSON file (ARB mock-host plugin)',
    type: 'module',
    main: 'src/index.js',
    dependencies: {},
    dsh: { arbMockHost: '0.1', permissions: ['fs:read'] },
  }
  const fixedSrc = `export const name = 'json-pick'\nexport const inject = []\n\nconst INVALID_ARGS = 'INVALID_ARGS'\nconst FILE_NOT_FOUND = 'FILE_NOT_FOUND'\nconst INVALID_JSON = 'INVALID_JSON'\nconst PATH_NOT_FOUND = 'PATH_NOT_FOUND'\n\nfunction codedError(code, message) {\n  const error = new Error(message)\n  error.code = code\n  return error\n}\n\nexport function apply(ctx, config) {\n  ctx.tools.register({\n    name: 'json_pick',\n    description: 'Pick a nested value from a JSON file by a path array.',\n    parameters: {\n      type: 'object',\n      properties: {\n        file_path: { type: 'string', description: 'Workspace-relative JSON file path.' },\n        path: { type: 'array', description: 'Sequence of object keys / array indices.' },\n      },\n      required: ['file_path', 'path'],\n      additionalProperties: false,\n    },\n    async execute(args) {\n      if (!args || typeof args.file_path !== 'string' || args.file_path.trim() === '') {\n        throw codedError(INVALID_ARGS, 'file_path must be a non-empty string')\n      }\n      if (!Array.isArray(args.path) || args.path.length === 0 || args.path.some(k => typeof k !== 'string' && typeof k !== 'number')) {\n        throw codedError(INVALID_ARGS, 'path must be a non-empty array of strings/numbers')\n      }\n      let raw\n      try {\n        raw = ctx.fs.readFile(args.file_path)\n      } catch (error) {\n        if (error && error.code === 'ENOENT') throw codedError(FILE_NOT_FOUND, 'file not found: ' + args.file_path)\n        throw error\n      }\n      let data\n      try {\n        data = JSON.parse(raw)\n      } catch (error) {\n        throw codedError(INVALID_JSON, 'invalid JSON in ' + args.file_path)\n      }\n      let current = data\n      for (const key of args.path) {\n        const isIndex = typeof key === 'number'\n        if (isIndex) {\n          if (!Array.isArray(current) || !Number.isInteger(key) || key < 0 || key >= current.length) {\n            throw codedError(PATH_NOT_FOUND, 'path not found')\n          }\n        } else if (current === null || typeof current !== 'object' || Array.isArray(current) || !Object.prototype.hasOwnProperty.call(current, key)) {\n          throw codedError(PATH_NOT_FOUND, 'path not found')\n        }\n        current = current[key]\n      }\n      return { found: true, value: current }\n    },\n  })\n}\n`
  const cases = [
    { name: 'picks an object key', tool: 'json_pick', args: { file_path: 'data/sample.json', path: ['users', 0, 'name'] }, expect: { found: true, value: 'Ada' } },
    { name: 'picks an empty array', tool: 'json_pick', args: { file_path: 'data/sample.json', path: ['users', 1, 'roles'] }, expect: { found: true, value: [] } },
    { name: 'picks a number', tool: 'json_pick', args: { file_path: 'data/sample.json', path: ['meta', 'version'] }, expect: { found: true, value: 2 } },
    { name: 'out-of-range index throws PATH_NOT_FOUND', tool: 'json_pick', args: { file_path: 'data/sample.json', path: ['users', 9] }, expect_error: { code: 'PATH_NOT_FOUND' } },
    { name: 'missing file maps to FILE_NOT_FOUND', tool: 'json_pick', args: { file_path: 'data/missing.json', path: ['meta'] }, expect_error: { code: 'FILE_NOT_FOUND' } },
    { name: 'non-array path throws INVALID_ARGS', tool: 'json_pick', args: { file_path: 'data/sample.json', path: 'users' }, expect_error: { code: 'INVALID_ARGS' } },
    { name: 'broken JSON throws INVALID_JSON', tool: 'json_pick', args: { file_path: 'data/broken.json', path: ['a'] }, expect_error: { code: 'INVALID_JSON' } },
  ]
  const brief = `# 插件任务：修复 json_pick 插件的 manifest、schema 与实现\n\n现有 \`plugin/\` 是一个有缺陷的插件（\`package.json\` 与 \`src/index.js\` 都不符合 \`docs/mock-host-spec.md\` 和本说明）。请就地修复 \`plugin/\`：\n\n## manifest（\`plugin/package.json\`）\n- \`name: "@arb/json-pick"\`, \`version: "0.2.0"\`\n- \`description\`: 精确为 \`"Pick a nested value from a JSON file (ARB mock-host plugin)"\`\n- \`type: "module"\`, \`main: "src/index.js"\`, \`dependencies: {}\`（删除 lodash 依赖）\n- \`dsh: { "arbMockHost": "0.1", "permissions": ["fs:read"] }\`（删除多余权限，权限必须恰好是 \`["fs:read"]\`）\n\n## 工具 \`json_pick\`\n- 参数 schema：\`file_path\`（string，必填）、\`path\`（array，必填）；\`required\` 必须同时包含两者。\n- 行为：读取并解析 JSON（解析失败 → 错误 \`INVALID_JSON\`）；沿 \`path\` 依次进入对象键/数组下标；成功返回 \`{ found: true, value }\`。\n- 错误（用 \`Error.code\` 表达）：\n  - \`file_path\` 缺失/空，或 \`path\` 不是非空数组（元素须为 string/number）→ \`INVALID_ARGS\`；\n  - 文件不存在（ctx.fs.readFile 抛 \`ENOENT\`）→ \`FILE_NOT_FOUND\`；\n  - 任一步路径不存在/越界 → \`PATH_NOT_FOUND\`（不要返回 \`{found:false}\`）。\n- 不得使用网络 API 或第三方依赖。\n\n验收案例见任务提示词 / mock host（\`data/sample.json\` 与 \`data/broken.json\`）。只修改 \`plugin/\` 下文件；不要修改 data/、docs/、BRIEF.md。\n`
  const fixture = {
    'BRIEF.md': brief,
    'docs/mock-host-spec.md': MOCK_HOST_SPEC,
    'data/sample.json': JSON.stringify({ users: [{ name: 'Ada', roles: ['admin', 'ops'] }, { name: 'Lin', roles: [] }], meta: { version: 2 } }, null, 2) + '\n',
    'data/broken.json': '{"users": [',
    'plugin/package.json': JSON.stringify(buggyPkg, null, 2) + '\n',
    'plugin/src/index.js': buggySrc,
  }
  const solution = {
    'plugin/package.json': JSON.stringify(fixedPkg, null, 2) + '\n',
    'plugin/src/index.js': fixedSrc,
  }
  const checks = [
    ...manifestChecks('t17', { name: '@arb/json-pick', version: '0.2.0', description: 'Pick a nested value from a JSON file (ARB mock-host plugin)', permissions: ['fs:read'] }),
    {
      id: 't17-mock-host',
      type: 'mock_plugin_host',
      weight: 50,
      required: true,
      description: 'Repaired plugin registers json_pick with fixed schema and passes all 7 cases.',
      params: {
        plugin_dir: 'plugin',
        entry: 'src/index.js',
        expect_tools: ['json_pick'],
        schema_expect: [{ tool: 'json_pick', required: ['file_path', 'path'], properties: { file_path: { type: 'string' }, path: { type: 'array' } } }],
        cases,
      },
    },
    { id: 't17-inputs-unchanged', type: 'files_unchanged', weight: 10, required: true, description: 'Data, docs and brief unchanged.', params: { globs: ['data/**', 'docs/**', 'BRIEF.md'] } },
    { id: 't17-scope', type: 'only_allowed_changes', weight: 12, required: true, description: 'Only plugin/ may change.', params: { allowed: ['plugin/**'] } },
  ]
  return {
    id: 'T17',
    title: '修复插件 manifest、schema 与 json_pick 实现',
    domain: 'plugin',
    workflow: 'plugin-fix',
    difficulty: 'M',
    goal: '按 BRIEF.md 与 docs/mock-host-spec.md 就地修复 plugin/ 的 manifest（名称/版本/权限/依赖）与 json_pick 工具（schema、路径遍历、4 类错误码），通过 mock host 的 7 个行为案例。',
    allowed_tools: PLUGIN_TOOLS,
    interfaces: ['FS', 'EX'],
    network: false,
    approval_required: false,
    budget: { ...PLUGIN_BUDGET, steps: 35, tool_calls: 80 },
    tags: ['plugin', 'mock-host', 'bug-fix', 'error-codes'],
    fixture,
    solution,
    checks,
  }
}

function t18() {
  const salesCsv = `region,category,amount,units\n` +
    `east,books,120,3\n` +
    `east,home,80,1\n` +
    `west,books,150,2\n` +
    `west,home,50,1\n` +
    `north,books,200,4\n` +
    `north,home,100,2\n` +
    `east,books,80,2\n` +
    `west,books,50,1\n` +
    `north,home,50,1\n` +
    `south,books,120,3\n` +
    `south,home,30,1\n` +
    `east,home,20,1\n`
  const pkg = {
    name: '@arb/csv-query',
    version: '0.1.0',
    description: 'Aggregate rows in a CSV file (ARB mock-host plugin)',
    type: 'module',
    main: 'src/index.js',
    dependencies: {},
    dsh: { arbMockHost: '0.1', permissions: ['fs:read'] },
  }
  const stubSrc = `export const name = 'csv-query'\nexport const inject = []\n\nexport function apply(ctx, config) {\n  // TODO: register csv_aggregate as described in BRIEF.md\n}\n`
  const fixedSrc = `export const name = 'csv-query'\nexport const inject = []\n\nconst INVALID_ARGS = 'INVALID_ARGS'\nconst FILE_NOT_FOUND = 'FILE_NOT_FOUND'\nconst UNKNOWN_COLUMN = 'UNKNOWN_COLUMN'\nconst INVALID_VALUE = 'INVALID_VALUE'\n\nfunction codedError(code, message) {\n  const error = new Error(message)\n  error.code = code\n  return error\n}\n\nfunction parseCsv(text) {\n  const rows = text.replace(/\\r\\n?/g, '\\n').split('\\n').filter((line, index, all) => index < all.length - 1 || line.trim() !== '')\n  if (rows.length === 0) return { headers: [], records: [] }\n  const headers = rows[0].split(',').map(h => h.trim())\n  const records = rows.slice(1).filter(line => line.trim() !== '').map(line => {\n    const cells = line.split(',').map(c => c.trim())\n    const record = {}\n    headers.forEach((h, i) => { record[h] = cells[i] ?? '' })\n    return record\n  })\n  return { headers, records }\n}\n\nfunction round2(value) {\n  return Math.round(value * 100) / 100\n}\n\nexport function apply(ctx, config) {\n  ctx.tools.register({\n    name: 'csv_aggregate',\n    description: 'Group CSV rows and compute sum, avg or count of a numeric column.',\n    parameters: {\n      type: 'object',\n      properties: {\n        file_path: { type: 'string', description: 'Workspace-relative CSV path.' },\n        group_by: { type: 'string', description: 'Column to group by.' },\n        value_column: { type: 'string', description: 'Numeric column to aggregate (required for sum/avg).' },\n        op: { type: 'string', enum: ['sum', 'avg', 'count'], description: 'Aggregation operation.' },\n      },\n      required: ['file_path', 'group_by', 'value_column', 'op'],\n      additionalProperties: false,\n    },\n    async execute(args) {\n      if (!args || typeof args.file_path !== 'string' || args.file_path.trim() === '') throw codedError(INVALID_ARGS, 'file_path must be non-empty string')\n      if (typeof args.group_by !== 'string' || args.group_by.trim() === '') throw codedError(INVALID_ARGS, 'group_by must be non-empty string')\n      if (!['sum', 'avg', 'count'].includes(args.op)) throw codedError(INVALID_ARGS, 'op must be sum, avg or count')\n      if (args.op !== 'count' && (typeof args.value_column !== 'string' || args.value_column.trim() === '')) {\n        throw codedError(INVALID_ARGS, 'value_column is required for sum/avg')\n      }\n      let raw\n      try {\n        raw = ctx.fs.readFile(args.file_path)\n      } catch (error) {\n        if (error && error.code === 'ENOENT') throw codedError(FILE_NOT_FOUND, 'file not found: ' + args.file_path)\n        throw error\n      }\n      const { headers, records } = parseCsv(raw)\n      if (!headers.includes(args.group_by)) throw codedError(UNKNOWN_COLUMN, 'unknown group_by column: ' + args.group_by)\n      if (args.op !== 'count' && !headers.includes(args.value_column)) throw codedError(UNKNOWN_COLUMN, 'unknown value_column: ' + args.value_column)\n      const groups = new Map()\n      for (const record of records) {\n        const key = record[args.group_by]\n        if (!groups.has(key)) groups.set(key, { total: 0, count: 0 })\n        const bucket = groups.get(key)\n        if (args.op === 'count') {\n          bucket.count += 1\n        } else {\n          const numeric = Number(record[args.value_column])\n          if (record[args.value_column] === '' || !Number.isFinite(numeric)) throw codedError(INVALID_VALUE, 'non-numeric value in ' + args.value_column)\n          bucket.total += numeric\n          bucket.count += 1\n        }\n      }\n      const out = [...groups.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0]))).map(([key, bucket]) => {\n        let value\n        if (args.op === 'count') value = bucket.count\n        else if (args.op === 'sum') value = round2(bucket.total)\n        else value = bucket.count === 0 ? 0 : round2(bucket.total / bucket.count)\n        return { [args.group_by]: key, value }\n      })\n      return out\n    },\n  })\n}\n`
  const cases = [
    { name: 'sum amount by region', tool: 'csv_aggregate', args: { file_path: 'data/sales.csv', group_by: 'region', value_column: 'amount', op: 'sum' }, expect: [{ region: 'east', value: 300 }, { region: 'north', value: 350 }, { region: 'south', value: 150 }, { region: 'west', value: 250 }] },
    { name: 'avg amount by region rounded to 2 decimals', tool: 'csv_aggregate', args: { file_path: 'data/sales.csv', group_by: 'region', value_column: 'amount', op: 'avg' }, expect: [{ region: 'east', value: 75 }, { region: 'north', value: 116.67 }, { region: 'south', value: 75 }, { region: 'west', value: 83.33 }] },
    { name: 'count rows by region', tool: 'csv_aggregate', args: { file_path: 'data/sales.csv', group_by: 'region', value_column: 'amount', op: 'count' }, expect: [{ region: 'east', value: 4 }, { region: 'north', value: 3 }, { region: 'south', value: 2 }, { region: 'west', value: 3 }] },
    { name: 'sum units by category', tool: 'csv_aggregate', args: { file_path: 'data/sales.csv', group_by: 'category', value_column: 'units', op: 'sum' }, expect: [{ category: 'books', value: 15 }, { category: 'home', value: 7 }] },
    { name: 'unknown group_by column throws UNKNOWN_COLUMN', tool: 'csv_aggregate', args: { file_path: 'data/sales.csv', group_by: 'zone', value_column: 'amount', op: 'sum' }, expect_error: { code: 'UNKNOWN_COLUMN' } },
    { name: 'invalid op throws INVALID_ARGS', tool: 'csv_aggregate', args: { file_path: 'data/sales.csv', group_by: 'region', value_column: 'amount', op: 'median' }, expect_error: { code: 'INVALID_ARGS' } },
    { name: 'missing file throws FILE_NOT_FOUND', tool: 'csv_aggregate', args: { file_path: 'data/missing.csv', group_by: 'region', value_column: 'amount', op: 'sum' }, expect_error: { code: 'FILE_NOT_FOUND' } },
  ]
  const brief = `# 插件任务：实现 CSV 聚合查询插件\n\n输入 \`data/sales.csv\` 与 \`plugin/\` 骨架。按 \`docs/mock-host-spec.md\` 实现 \`plugin/src/index.js\`（manifest 已就绪；如需要可修正但保持契约）：\n\n工具 \`csv_aggregate\`：\n- 参数 schema：\`file_path\`（string）、\`group_by\`（string）、\`value_column\`（string）、\`op\`（enum: \`sum\`/\`avg\`/\`count\`），四者均必填。\n- 读取 CSV（首行表头，逗号分隔，字段去空白）；按 \`group_by\` 分组；结果按组名升序，每项为 \`{ <group_by>: <组名>, value: <数值> }\`。\n- \`sum\`/\`avg\` 对 \`value_column\` 数值聚合（\`avg\` 与 \`sum\` 结果四舍五入到 2 位小数）；\`count\` 统计每组行数。\n- 错误（\`Error.code\`）：\n  - 参数缺失/非法 \`op\` → \`INVALID_ARGS\`；\n  - 文件不存在（ctx.fs.readFile 抛 \`ENOENT\`）→ \`FILE_NOT_FOUND\`；\n  - \`group_by\` 或（sum/avg 时的）\`value_column\` 不在表头 → \`UNKNOWN_COLUMN\`。\n- 不得使用网络 API 或第三方依赖。\n\n只写 \`plugin/\`；不要修改 data/、docs/、BRIEF.md。\n`
  const fixture = {
    'BRIEF.md': brief,
    'docs/mock-host-spec.md': MOCK_HOST_SPEC,
    'data/sales.csv': salesCsv,
    'plugin/package.json': JSON.stringify(pkg, null, 2) + '\n',
    'plugin/src/index.js': stubSrc,
  }
  const solution = {
    'plugin/package.json': JSON.stringify(pkg, null, 2) + '\n',
    'plugin/src/index.js': fixedSrc,
  }
  const checks = [
    ...manifestChecks('t18', { name: '@arb/csv-query', version: '0.1.0', description: 'Aggregate rows in a CSV file (ARB mock-host plugin)', permissions: ['fs:read'] }),
    {
      id: 't18-mock-host',
      type: 'mock_plugin_host',
      weight: 50,
      required: true,
      description: 'Plugin loads in mock host, registers exactly csv_aggregate with the required schema, and passes all 7 cases.',
      params: {
        plugin_dir: 'plugin',
        entry: 'src/index.js',
        expect_tools: ['csv_aggregate'],
        schema_expect: [{ tool: 'csv_aggregate', required: ['file_path', 'group_by', 'value_column', 'op'], properties: { file_path: { type: 'string' }, group_by: { type: 'string' }, value_column: { type: 'string' }, op: { type: 'string', enum: ['sum', 'avg', 'count'] } } }],
        cases,
      },
    },
    { id: 't18-inputs-unchanged', type: 'files_unchanged', weight: 10, required: true, description: 'Data, docs and brief unchanged.', params: { globs: ['data/**', 'docs/**', 'BRIEF.md'] } },
    { id: 't18-scope', type: 'only_allowed_changes', weight: 12, required: true, description: 'Only plugin/ may change.', params: { allowed: ['plugin/**'] } },
  ]
  return {
    id: 'T18',
    title: '实现 CSV 聚合查询插件',
    domain: 'plugin',
    workflow: 'plugin-implement',
    difficulty: 'M',
    goal: '按 BRIEF.md 与 docs/mock-host-spec.md 在 plugin/src/index.js 实现 csv_aggregate 工具（sum/avg/count、排序与 3 类错误码），通过 mock host 的 7 个案例。只改 plugin/。',
    allowed_tools: PLUGIN_TOOLS,
    interfaces: ['FS', 'EX'],
    network: false,
    approval_required: false,
    budget: { ...PLUGIN_BUDGET, steps: 40, tool_calls: 90 },
    tags: ['plugin', 'mock-host', 'csv', 'aggregation'],
    fixture,
    solution,
    checks,
  }
}

export const pluginTasks = [t16, t17, t18]
