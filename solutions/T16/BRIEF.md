# 插件任务：实现 word_count 插件

按 `docs/mock-host-spec.md` 与 `templates/plugin-skeleton/`，在 `plugin/` 下实现一个可被 mock host 加载的插件：

- `plugin/package.json` 必须为：
  - `name: "@arb/word-count"`, `version: "0.1.0"`
  - `description`: 精确为 `"Count words in a UTF-8 text file (ARB mock-host plugin)"`
  - `type: "module"`, `main: "src/index.js"`, `dependencies: {}`
  - `dsh: { "arbMockHost": "0.1", "permissions": ["fs:read"] }`（权限必须恰好是 `["fs:read"]`）
- `plugin/src/index.js` 导出 `name`、`inject`（`[]`）与 `apply(ctx, config)`，注册恰好一个工具 `word_count`：
  - 参数：`{ "file_path": string }`，`file_path` 必填；缺少或空字符串抛错误 `code = "INVALID_ARGS"`。
  - 通过 `ctx.fs.readFile(file_path)` 读文件；若抛出 `ENOENT`，转换为 `code = "FILE_NOT_FOUND"`。
  - 返回 `{ file_path, word_count, unique_words }`：
    - 按空白（`/\s+/`）切分并忽略首尾空白；空文件/全空白 → 0 与 0；
    - `word_count` 为词数；`unique_words` 为转小写后的去重词数。
- 不得使用网络 API 或第三方依赖。

案例（mock host 会执行）：
- `samples/words.txt` → `{"file_path":"samples/words.txt","word_count":6,"unique_words":4}`
- `samples/empty.txt` → `{"file_path":"samples/empty.txt","word_count":0,"unique_words":0}`
- `samples/unicode.txt` → `{"file_path":"samples/unicode.txt","word_count":4,"unique_words":3}`
- `samples/nope.txt` → 错误 `FILE_NOT_FOUND`
- `{}` → 错误 `INVALID_ARGS`

只写 `plugin/` 下文件；不要修改 templates/、docs/、samples/、BRIEF.md。
