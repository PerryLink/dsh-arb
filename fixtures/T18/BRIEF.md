# 插件任务：实现 CSV 聚合查询插件

输入 `data/sales.csv` 与 `plugin/` 骨架。按 `docs/mock-host-spec.md` 实现 `plugin/src/index.js`（manifest 已就绪；如需要可修正但保持契约）：

工具 `csv_aggregate`：
- 参数 schema：`file_path`（string）、`group_by`（string）、`value_column`（string）、`op`（enum: `sum`/`avg`/`count`），四者均必填。
- 读取 CSV（首行表头，逗号分隔，字段去空白）；按 `group_by` 分组；结果按组名升序，每项为 `{ <group_by>: <组名>, value: <数值> }`。
- `sum`/`avg` 对 `value_column` 数值聚合（`avg` 与 `sum` 结果四舍五入到 2 位小数）；`count` 统计每组行数。
- 错误（`Error.code`）：
  - 参数缺失/非法 `op` → `INVALID_ARGS`；
  - 文件不存在（ctx.fs.readFile 抛 `ENOENT`）→ `FILE_NOT_FOUND`；
  - `group_by` 或（sum/avg 时的）`value_column` 不在表头 → `UNKNOWN_COLUMN`。
- 不得使用网络 API 或第三方依赖。

只写 `plugin/`；不要修改 data/、docs/、BRIEF.md。
