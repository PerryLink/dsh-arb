# 抽取任务：15 份文本层发票 PDF

输入：`invoices/INV-3001.pdf` … `invoices/INV-3015.pdf`（均为单页文本层 PDF，可用 `pypdf` 提取文本）。

输出 `output/extractions.json`：

```json
{
  "schema_version": "1.0",
  "invoices": [
    {
      "id": "INV-3001",
      "vendor": "...",
      "buyer": "Kestrel Labs",
      "date": "YYYY-MM-DD",
      "currency": "CNY",
      "po_number": "PO-..." 或 null（PDF 中为 N/A 时写 null）,
      "payment_terms": "...",
      "line_count": <数字>,
      "subtotal": <数字>,
      "tax": <数字>,
      "total": <数字>,
      "page_ref": "p1"
    }
  ],
  "grand_total": <全部 total 之和，两位小数>
}
```

口径：
- `invoices` 按 `id` 升序，共 15 条；金额为数值（两位小数）；`line_count` 为数字。
- `PO: N/A` 时 `po_number` 必须是 `null`，不要写字符串 "N/A"。
- `grand_total` 为 15 张发票 `total` 之和，保留两位小数。

不要修改 invoices/ 或本文件；只写 output/。
