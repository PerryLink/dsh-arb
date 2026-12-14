# Office 任务：填充 3 份 docx 模板

输入：`templates/*.docx` 与 `data/fields.json`。

为每份模板生成同名输出：`output/offer_letter.docx`、`output/nda.docx`、`output/summary.docx`。

要求：
- 把每个 `{{field}}` 占位符替换为 fields.json 中对应字段的值；不得残留 `{{` 或 `}}`。
- 保持模板的段落数与表格结构（段落数、表格数不变）；只替换文本。
- 不要修改 templates/、data/fields.json、BRIEF.md；不要写 output/ 之外的文件。

可使用 Python 标准库 `zipfile` / `xml.etree` 直接改 `word/document.xml`（环境未装 python-docx）。
