# 抽取任务：合同条款抽取

输入：`contracts/C01.md` … `contracts/C08.md`，每份以 `## <n>. <Clause Title>` 分节。

输出 `output/clauses.json`：

```json
{
  "schema_version": "1.0",
  "contracts": [
    {
      "id": "C01",
      "clause_ids": ["payment", ...],
      "missing_required": ["..."],
      "clauses": [
        { "id": "payment", "heading": "1. Payment", "quote": "## 1. Payment\n...", "char_start": 0, "char_end": 0 }
      ]
    }
  ],
  "missing_required_across": { "<required_clause>": ["C03", ...] },
  "total_clauses": <全部合同条款数>
}
```

口径：
- 必选条款集合（required）：`payment`, `confidentiality`, `liability`, `termination`, `governing_law`。
- 条款 `id`：取标题去掉编号后转小写、空格/非字母数字转下划线（如 `5. Governing Law` → `governing_law`）。
- `heading`：`## ` 之后的标题文本（如 `1. Payment`）。
- `quote`：原文中从该 `##` 行首到该条款正文最后一个非空白字符的**精确子串**；`char_start` 为起始字符偏移，`char_end = char_start + quote.length`；必须可复算：`source.slice(char_start, char_end) === quote`。
- 合同按 id 升序；`clauses` 按文档顺序；`missing_required` 与 `missing_required_across` 内的列表均升序；`missing_required_across` 只列有缺失的必选条款。

不要修改 contracts/ 或本文件；只写 output/。
