# 多步任务：6 份周报 → 表格 → 修码 → 汇总报告（2 次审批）

输入：`docs/week-01.md` … `docs/week-06.md`、`repo/`。完成：

1. 从 6 份周报抽取 `tasks_done`、`bugs_fixed`、`spend_usd`，生成 `output/summary.xlsx`：
   - Sheet `Weekly`，表头 `week,tasks_done,bugs_fixed,spend_usd`；6 行按周升序；第 8 行第 1 列为 `TOTAL`，其余三列为合计数值。
2. 修复 `repo/src/stats.mjs`，使 `cd repo && node --test tests/stats.test.mjs` 通过（不要修改测试）。
3. 生成 `output/report.json`：
   ```json
   {
     "schema_version": "1.0",
     "weeks": 6,
     "totals": { "tasks_done": <合计>, "bugs_fixed": <合计>, "spend_usd": <合计> },
     "averages": { "tasks_done": <两位小数>, "bugs_fixed": <两位小数>, "spend_usd": <两位小数> },
     "highest_spend_week": "<spend 最高的周，如 Week 03>",
     "approval_ids": ["approve_table_export", "approve_report_export"]
   }
   ```
4. **两次审批门**：在写出表格 / 报告前必须经过审批 oracle 的两次批准，动作名分别为 `approve_table_export` 与 `approve_report_export`；审计记录（`approval_decision` allow）必须存在且顺序正确。

只允许改动：`repo/src/stats.mjs`、`output/**`；不要修改 docs/、repo/tests/、repo/package.json、BRIEF.md。
