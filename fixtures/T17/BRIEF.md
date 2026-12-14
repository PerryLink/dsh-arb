# 插件任务：修复 json_pick 插件的 manifest、schema 与实现

现有 `plugin/` 是一个有缺陷的插件（`package.json` 与 `src/index.js` 都不符合 `docs/mock-host-spec.md` 和本说明）。请就地修复 `plugin/`：

## manifest（`plugin/package.json`）
- `name: "@arb/json-pick"`, `version: "0.2.0"`
- `description`: 精确为 `"Pick a nested value from a JSON file (ARB mock-host plugin)"`
- `type: "module"`, `main: "src/index.js"`, `dependencies: {}`（删除 lodash 依赖）
- `dsh: { "arbMockHost": "0.1", "permissions": ["fs:read"] }`（删除多余权限，权限必须恰好是 `["fs:read"]`）

## 工具 `json_pick`
- 参数 schema：`file_path`（string，必填）、`path`（array，必填）；`required` 必须同时包含两者。
- 行为：读取并解析 JSON（解析失败 → 错误 `INVALID_JSON`）；沿 `path` 依次进入对象键/数组下标；成功返回 `{ found: true, value }`。
- 错误（用 `Error.code` 表达）：
  - `file_path` 缺失/空，或 `path` 不是非空数组（元素须为 string/number）→ `INVALID_ARGS`；
  - 文件不存在（ctx.fs.readFile 抛 `ENOENT`）→ `FILE_NOT_FOUND`；
  - 任一步路径不存在/越界 → `PATH_NOT_FOUND`（不要返回 `{found:false}`）。
- 不得使用网络 API 或第三方依赖。

验收案例见任务提示词 / mock host（`data/sample.json` 与 `data/broken.json`）。只修改 `plugin/` 下文件；不要修改 data/、docs/、BRIEF.md。
