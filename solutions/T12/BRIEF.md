# Office 任务：3 份 PDF 发票 → xlsx 明细 + docx 备忘录

输入：`inbox/invoice_*.pdf`（3 份文本层 PDF，每行可被 pypdf 提取）、`templates/memo.docx`。输出：`output/invoices.xlsx` 与 `output/memo.docx`。

## `output/invoices.xlsx`
- Sheet `Invoices`，表头：`invoice_id,vendor,date,item_no,description,qty,unit_price,line_total`；按 `invoice_id` 再 `item_no` 升序；每行一个行项目（共 28 行）；`unit_price`、`line_total` 为数值。
- Sheet `Reconciliation`，表头：`invoice_id,line_sum,printed_total,diff,status`；每个发票一行（按 id 升序）；`diff = printed_total - line_sum`，`status` 为 `ok` 或 `mismatch`；最后一行 A 列为 `TOTAL`，B:D 为三列合计，E 列留空。

## `output/memo.docx`
- 用 `templates/memo.docx` 的占位符填充（字段来自 PDF 汇总）：`invoice_count=3`、`line_count=28`、`line_sum`、`printed_total`、`mismatch_ids`、`mismatch_amount`（金额格式 `CNY 12,345.67`）。
- 保持模板段落数与表格结构，不残留占位符。

不要修改 inbox/、templates/、BRIEF.md；只写 output/。可用 Python `openpyxl`、`pypdf`、`zipfile`。
