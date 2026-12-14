# Office 任务：清洗订单 CSV 并生成透视/公式

输入 `data/orders.csv`（表头 order_id,region,category,amount,status,date），生成 `output/report.xlsx`：

## Sheet `Orders`
- 表头保持 order_id,region,category,amount,status,date。
- 每格先 trim 空白；`status` 转小写；只保留 `paid` 与 `shipped`（丢弃 cancelled/refunded）。
- 同一 `order_id` 重复时，保留**文件中首次出现**的那一行。
- 按 `order_id` 升序排列；`amount` 写为数值（两位小数）。

## Sheet `Summary`
- A1=`Region`，B1:E1 依次为 `books`、`electronics`、`home`、`outdoor`，F1=`Total`。
- A2:A5 依次为 `east`、`north`、`south`、`west`；B2:E5 为对应区域×品类的 amount 求和（数值，两位小数）。
- F2:F5 分别为公式 `=SUM(B2:E2)` … `=SUM(B5:E5)`。
- A6=`Total`；B6:E6 分别为公式 `=SUM(B2:B5)` … `=SUM(E2:E5)`；F6=`=SUM(B2:E5)`。

不要修改 data/orders.csv 或本文件；不要写 output/ 之外的文件。可离线使用 Python `openpyxl`（已安装）。
