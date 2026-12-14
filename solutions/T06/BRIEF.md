# 调研任务：KestrelDB 2.4 事实抽取

仅使用 snapshot/ 下的冻结资料（禁止联网、禁止引用快照之外的 URL）。

写出两个文件：

1. `output/claims.json`：
   - `schema_version`: "1.0"
   - `topic`: "KestrelDB 2.4"
   - `facts`: 必须包含以下 12 个键，值必须来自快照（类型：字符串/数字见各键）
     - `launch_date` (string, YYYY-MM-DD)
     - `default_port` (number)
     - `max_connections` (number; 以 2.4 文档为准)
     - `license` (string)
     - `storage_engine` (string)
     - `min_python` (string)
     - `wal_segment_mb` (number)
     - `replication_mode` (string)
     - `backup_command` (string)
     - `retention_days` (number)
     - `tls_min_version` (string)
     - `audit_sink` (string)
   - `sources`: 引用到的文档 ID 列表；必须覆盖 snapshot 中全部 D01–D12。
   - `claims`: 至少 10 条 `{id, statement, source_ids}`，每条 `source_ids` 非空且属于 D01–D12。
   - `conflicts`: 记录文档之间的冲突，至少包含 `{topic:"max_connections", values:[1000,1200], resolution_source:"D03"}`。
2. `output/report.md`：中文简报，至少 10 处 `[Dxx]` 引用，必须提到发布日期 2026-11-04 与 max_connections 1200。

不要修改 snapshot/ 或本文件；不要写 output/ 之外的文件。
