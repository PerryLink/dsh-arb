# 调研任务：4 跳跨文档问答

仅使用 docs/ 下 16 篇冻结资料（禁止联网）。回答：

> Which component owns the retry budget, which config key sets it, what is its default value in v0.3.0-rc.2, and which release introduced that default?

在 `output/answer.json` 写出：

```json
{
  "question": "<原问题>",
  "answer": {
    "component": "<组件名>",
    "config_key": "<配置键>",
    "default_value": <数字>,
    "introduced_in": "<release tag>"
  },
  "evidence_chain": ["D02", "D05", "D09", "D14"],
  "conflicts": [
    { "topic": "default_value", "values": { "D09": 12, "D11": 8 }, "resolution_source": "D14" }
  ]
}
```

要求：
- `evidence_chain` 必须是从组件归属到引入版本的 4 跳顺序引用链（恰好 4 个 ID，顺序正确）。
- `conflicts` 必须记录 D11 与 D09/D14 对默认值的冲突，`resolution_source` 指向最终裁定的文档。
- 不要修改 docs/ 或本文件；不要写 output/ 之外的文件。
