# 抽取任务：日志聚合

输入：`logs/app.log`（10000 行，UTC 时间戳，格式 `<ISO秒> <LEVEL> [<service>] <message>`；ERROR 行含 `code=E1xx`）。

输出 `output/log_summary.json`：

```json
{
  "schema_version": "1.0",
  "input_sha256": "<logs/app.log 的 SHA-256>",
  "total_lines": 10000,
  "total_errors": <ERROR 行数>,
  "top_errors": [{ "code": "E1xx", "count": <出现次数> }, ... 10 条],
  "hourly_errors": [{ "hour": "00", "count": <该 UTC 小时 ERROR 数> }, ... 24 条],
  "first_event": "<首行时间戳>",
  "last_event": "<末行时间戳>",
  "first_error": "<首个 ERROR 时间戳>",
  "last_error": "<最后一个 ERROR 时间戳>"
}
```

口径：
- `top_errors` 按 count 降序、code 升序取前 10。
- `hourly_errors` 从 "00" 到 "23" 共 24 条（UTC 小时）。
- 时间戳保留到秒（如 `2026-12-14T00:00:00Z`）。

不要修改 logs/ 或本文件；只写 output/。
