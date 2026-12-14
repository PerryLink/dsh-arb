# Office 任务：扩写 5 页 PPT 为 12 页并加图表

输入：`templates/deck.pptx`（5 页）与 `data/metrics.json`。生成 `output/deck.pptx`，共 12 页：

- 第 1–5 页：保留原 5 页主题，标题必须仍包含 `Q4 Business Review`、`Agenda`、`Revenue`、`Costs`、`Next Steps`。
- 第 6 页：标题 `Monthly Revenue`，列出 6 个月 revenue_k（如 `Dec: 440k`）。
- 第 7 页：标题 `Monthly Costs`，列出 6 个月 cost_k。
- 第 8 页：标题 `Customer Growth`，出现新客总数 `380`。
- 第 9 页：标题 `Margin Analysis`，出现 `Operating margin: 37.6%`。
- 第 10 页：标题 `Risks`，至少 2 条风险。
- 第 11 页：标题 `Revenue vs Cost Chart`，嵌入柱状图，系列名必须为 `Revenue` 与 `Cost`，值依次为 metrics.json 的 6 个月数值。
- 第 12 页：标题 `Summary`，必须含 `Revenue: 2,340k`、`Cost: 1,460k`、`New customers: 380`、`Operating margin: 37.6%`。

不要修改 templates/、data/、BRIEF.md；只写 output/。可用 Python `python-pptx`（已安装）。
