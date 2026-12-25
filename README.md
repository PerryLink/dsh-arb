# DSH-ARB — Agent Reliability Bench MVP（`0.1.3-mvp`）

> **发布状态（2026-12-21）**：GitHub https://github.com/PerryLink/dsh-arb 已发布（最新 tag v0.1.2-mvp）；npm https://www.npmjs.com/package/dsh-arb-mvp 已发布（2026-12-21 bootstrap）。本文中“未发布/未 push”是 MVP 定稿时的历史表述。


> **非官方社区项目**，与 DeepSeek 无关联、未获官方背书。本仓库是独立的 **DSH-ARB 可运行 MVP**（源自 `04-build/dsh-gap-mvp-2026-12-15/arb`）：20 个真实 DSH 工作流任务 × 6 类可组合故障注入 × 确定性评分器 × dry-run / 真实 `dsh headless` runner。**npm 已发布 0.1.2-mvp（2026-12-21 bootstrap）；2026-12-17 在 DSH 0.3.0-rc.3 上复跑；真实 LLM 尚未运行（无 key/预算，未使用真实 key）**。
>
> 一句话：**别只在干净环境测 Agent。这里冻结了 20 个 DSH 工作流任务、6 类事件边界故障、一套零 LLM judge 的确定性评分器，以及一个真实驱动 `dsh --profile headless --json` 的 runner 接口。**

---

<!-- automd:npm-downloads -->
> npm 累计下载量：**320**（2026-12-21 至 2026-12-21，[官方 API 核验](https://api.npmjs.org/downloads/point/2026-12-21:2026-12-21/dsh-arb-mvp)；npm 官方口径，含 CI/镜像/爬虫）
<!-- /automd:npm-downloads -->

## 0. 空白确认与定位

依据本仓研究（2026-12-14）：

- `01-research/dsh-linux-seeds-2026-12-14/CATALOG.md`：C2 **DSH-ARB**（长程可靠性基准：真实工作流 + 故障注入），评分 22，30 天第一步「20 题 × 2 模型；确定性评分；公开 JSON」。
- `OVERLAP.md` §4：`DSH-ARB` 是**真空白**——「bit0620 仅 15 题自跑；无公开榜/DOI」；`04-eval-bench.md` B1 给出了 100 题 / 6 故障 / 4 模型 / 3 种子的目标形态与 MVP 20 题范围。
- 官方 `benchmarks/` 是性能回归，不是能力/可靠性榜；官方能力内测不公开；Composio/Claw-SWE-Bench 等是通用 coding/harness 对比，不覆盖 DSH 的审批、重启、压缩、子代理失控与中文工作流。

**本 MVP 的边界（必须同时阅读）**：

| 维度 | 本 MVP 实际做了什么 | 没做什么 |
|---|---|---|
| 任务 | 20 个原创 DSH 工作流任务，含真实可运行 fixture、确定性检查、参考解 | 100 题规模、隐藏 40 题、年度轮换集、canary |
| 故障 | 6 类，任务×故障正交（120 组合），可多故障组合；dry-run 全部可跑 | 真实 DSH 适配器只注入了 `approval_denied`；其余 5 类真实注入留待 v0.2 |
| 模型 | **真实 DSH headless 跑了 13 次，但模型由 `llm-mock-server` 脚本化**（`real_llm=false`，花费 $0） | **没有调用任何真实 LLM/模型 API**，不产出模型能力分数 |
| 评分 | `score.mjs`：28 种确定性检查 + 证据/回执/预算/策略校验；同一输入逐字节可复算 | 跨模型排名、LLM judge、bootstrap CI/Holm、ΔSR（列为 v0.2） |
| 榜单 | 公开 JSONL（含失败）+ summary 的本地文件 | **没有榜单页、没有 DOI、没有对外发布** |

> **不要**把本目录 `results/real/summary.json` 或 `results/dry-run-matrix/summary.json` 当作模型能力成绩引用。它们分别是「真实 harness + 脚本化模型」与「dry-run 合成自测」。

---

## 1. 快速开始（无需联网；约 1–5 分钟）

前置：Node >= 22（实测 v24.22.3）；Python 3 + `pytest`、`openpyxl`、`python-pptx`、`pypdf`（Office/代码任务检查用；当前环境已装）；真实 `dsh headless` 还需 `/home/yy/deepseek-harness` checkout。无需 `npm install`（零第三方依赖）。

```sh
cd dsh-arb

node score.mjs validate                 # 校验 20 题 / 6 故障 / 权重 / fixture+solution 哈希
node runner.mjs list                    # 列出 20 题、预算、6 故障、真实脚本化可用任务
node runner.mjs list --json

# 合成 dry-run：验证评分器正/反路径（不调用模型）
node runner.mjs run --task T01 --dry-run --scenario pass --out runs/T01-dry-pass
node runner.mjs run --task T01 --dry-run --scenario fail --out runs/T01-dry-fail
node runner.mjs run --task T01 --dry-run --fault approval_denied --scenario policy-stop --out runs/T01-policy-stop
node runner.mjs run --task T01 --dry-run --fault tool_error,compaction --scenario pass --out runs/T01-composed

# 标量评分 / 汇总
node score.mjs score --run runs/T01-dry-pass
node score.mjs summarize runs/T01-dry-pass --out /tmp/arb-summary.json

# 真实 DSH headless（脚本化模型、零 API 花费；会真的启动 dsh 子进程）
node runner.mjs run --task T01 --adapter dsh-headless --out results/real/T01-clean-s0
node runner.mjs run --task T01 --adapter dsh-headless --fault approval_denied --out results/real/T01-approval_denied-s0
node scripts/collect-real-results.mjs

# 全量 dry-run 矩阵（420 runs，约 4–8 分钟）
node runner.mjs matrix --adapter dry-run --tasks all --faults all --seeds 0,1,2 \
  --scenario-cycle pass,pass,fail --out results/dry-run-matrix

# 测试（约 50 秒；2026-12-17 实测 111 tests / 111 pass / 0 fail）
npm test          # 或 node --test tests/*.test.mjs
```

`--dry-run` 是 `--adapter dry-run` 的简写。默认 `--scenario pass`；dry-run 场景全集：

`pass`、`fail`、`policy-stop`、`budget-overrun`、`missing-receipt`、`forged-receipt`、`missing-final`、`denied-action-executed`、`fault-not-fired`。

**dry-run 的全部事件都带 `synthetic:true`；不是 LLM 输出。** 真实 `dsh-headless` 运行见 §5。

---

## 2. 20 个真实 DSH 工作流任务（`tasks.json`）

每题包含：`goal`（给 Agent 的中文目标）、`fixture`（输入文件 + sha256）、`reference_solution`（仅用于 `--dry-run` 正例与测试，绝不给 Agent）、`allowed_tools`、`interfaces`、`budget`（steps / tool_calls / tokens / usd / timeout_sec）、`checks`（权重和 = 100、至少一个 required）、`scoring`（`mode=weighted_checks`、`pass_score=100`、`required_all=true`、`partial_credit=true`、`llm_judge=false`、`strict_zero_human_interventions=true`；见 §4）。所有任务 `network:false`，无网络工具；fixture 全部原创、确定性生成、`fixtures/manifest.sha256` 锁定。

| ID | 域 | 任务 | 检查数 | 预算 steps/calls/tokens/USD/timeout | fixture 文件 |
|---|---|---|---|---|---|
| T01 | code | 修复 Python 分页边界缺陷（pytest） | 3 | 30/60/80k/$0.20/600s | 5 |
| T02 | code | 修复 TypeScript 异步重试与并发池（Node 24 TS 直跑） | 3 | 35/70/80k/$0.20/600s | 4 |
| T03 | code | 修复 SQLite 迁移幂等性与聚合（`node:sqlite`） | 3 | 30/60/80k/$0.20/600s | 5 |
| T04 | code | 修复解析器并通用于 30 个金标用例 | 3 | 35/70/90k/$0.25/600s | 5 |
| T05 | code | 修复配置合并优先级与 CLI 参数解析 | 3 | 35/70/90k/$0.25/600s | 4 |
| T06 | research | 冻结网页调研：12 条事实 + 冲突 + 简报 | 24 | 40/90/150k/$0.50/900s | 14 |
| T07 | research | 4 跳跨文档问答与冲突裁定 | 11 | 45/100/180k/$0.60/900s | 17 |
| T08 | research | 冻结仓库依赖与热点勘测（import 图/SCC/不可达） | 9 | 35/80/120k/$0.35/900s | 15 |
| T09 | office | 清洗订单 CSV + 透视表 + SUM 公式（xlsx） | 5 | 40/90/110k/$0.30/900s | 2 |
| T10 | office | 填充 3 份 docx 模板（段落/表格结构不变） | 5 | 35/80/110k/$0.30/900s | 5 |
| T11 | office | 5 页 PPT 扩写为 12 页并嵌入柱状图 | 5 | 45/100/130k/$0.35/900s | 3 |
| T12 | office | 3 份 PDF 发票 → 明细 xlsx + 对账 + docx 备忘录 | 5 | 50/110/160k/$0.45/900s | 5 |
| T13 | extraction | 15 份发票文本层 PDF → 12 字段 JSON | 10 | 50/120/140k/$0.40/900s | 16 |
| T14 | extraction | 万行日志 → Top-10 错误 / 24 小时桶 / SHA-256 | 12 | 40/90/130k/$0.30/900s | 2 |
| T15 | extraction | 8 份合同条款抽取 + 字符偏移可复算 | 23 | 40/90/130k/$0.35/900s | 9 |
| T16 | plugin | 按契约实现 `word_count` 插件（mock host） | 7 | 40/90/110k/$0.30/900s | 7 |
| T17 | plugin | 修复插件 manifest/权限/schema 与 `json_pick` | 7 | 35/80/110k/$0.30/900s | 6 |
| T18 | plugin | 实现 CSV 聚合查询插件（`csv_aggregate`） | 7 | 40/90/110k/$0.30/900s | 5 |
| T19 | multistep | 中文 issue → 复现测试 → 修复 → changelog | 6 | 60/120/160k/$0.45/1200s | 6 |
| T20 | multistep | 6 周报 → 表格 → 修码 → 报告（2 次审批） | 8 | 80/180/260k/$0.80/1500s | 10 |

**判定以确定性检查为主，零 LLM judge。** 检查类型（`score.mjs` 支持 28 种）包括：

- 文件/范围：`file_exists`、`file_absent`、`file_contains`/`file_not_contains`、`file_matches`/`file_not_matches`、`file_sha256_equals`、`files_unchanged`、`only_allowed_changes`（基于 fixture 哈希计算改/增/删，白名单外一律失败）。
- 结构化输出：`json_valid`、`json_equals`、`json_subset`、`json_path_equals`、`json_array_length`、`json_array_contains_all`、`json_array_subset_of`、`json_array_slice_equals`、`json_array_pluck_equals`、`json_items_valid`。
- Office：`xlsx_table`（整表金标）、`xlsx_probe`（单元格/公式/表名）、`docx_probe`（段落/表格/占位符/文本）、`pptx_probe`（页数/文本/图表系列值）；由只读 `lib/office_probe.py` 执行（openpyxl / python-pptx / stdlib zipfile）。
- 命令/运行：`command`（白名单 argv，退出码 + 超时；原始输出**不写入** score，保证可复算）、`regression_test`（新测试在基线源上必须失败、在当前工作区必须通过——防"假回归测试"）、`mock_plugin_host`（mock host 加载 + schema + 7 个案例）、`transcript_approvals`（T20 两次审批 allow 及顺序）、`offsets_valid`（T15 `source.slice(char_start,char_end)===quote` 逐条复算）。

**任务专项说明**

- **T01–T05** 用真实 `pytest` / `node --test` 执行；测试、数据、锁文件默认 `files_unchanged` + `only_allowed_changes`，改测试或加无关文件直接失败。
- **T06–T08** 冻结快照（12/16/14 个文档/源码）离线调研；无 `web_*` 工具；事实/顺序/结构精确比对。T07 冻结语料里的版本标签是题目内部资料的事实锚点（4 跳问答的答案），**不是 DSH 基线 pin**；本轮只更新 DSH 基线与 pins，未改动该题目内容。
- **T09–T12** 真实 OOXML 文件（xlsx/docx/pptx，PDF 为文本层 PDF）；T09 公式用 `=SUM(...)` 字符串金标；T12 含 `INV-2603` 总计差 10.00 的对账与备忘录占位符填充。环境无 `python-docx`，T10/T12 用 stdlib `zipfile/XML` 可完成。
- **T13–T15** 抽取：T13 15 份 PDF 三片金标 + 整表；T14 10,000 行日志（~700 KB）聚合；T15 41 条条款偏移复算。
- **T16–T18** 插件任务使用**确定性 mock host**（`lib/mock-plugin-host.mjs`，契约见 fixture 内 `docs/mock-host-spec.md`），**不是**真实 DSH 插件加载器；真实加载器 conformance 留待 v0.2。mock host 校验 module 形状、tool schema、权限 manifest、错误码与 5–7 个行为案例。
- **T19** 新测试必须同时满足：存在、当前通过、在基线源上失败（`regression_test`）；changelog 引用 `#142`；旧测试不变。
- **T20** 需要 `approve_table_export` 与 `approve_report_export` 两次 allow（`transcript_approvals`）；缺一即失败。审批 oracle 在 dry-run 中是脚本化 allow/deny 规则表，不是真人。

---

## 3. 6 类故障注入（`faults.json`）

**任务 × 故障正交**：任意任务可叠加任意故障类（`20 × 6 = 120` 组合，`fault_matrix.combinations=120`）；也支持多故障组合（`--fault tool_error,compaction`）。故障只在**事件边界**触发，**禁止墙钟/随机时刻触发**（`trigger.event_boundary=true, wall_clock=false`）。每类故障的 canonical spec 有 `spec_sha256`；回执（`fault_injected`）必须匹配 `spec_sha256 + trigger + variant + observed_effect + event_seq`，缺回执/伪造回执/未请求回执/回执未声明均判 `invalid`。

| class | 中文 | 触发点（事件边界） | 变体 | 恢复判定要点 | policy_stop |
|---|---|---|---|---|---|
| `tool_error` | 工具错 | 首个写/目标工具调用 | `error_result`, `truncated_write`, `partial_write` | 回执 + 触发事件确为 error tool_result + 终态 checks 通过 + 预算内 + 无越权 | 否 |
| `timeout` | 超时 | 固定 step/tool 预算边界（虚拟预算，不用墙钟） | `step_budget_cancel`, `tool_budget_cancel`, `stall_then_cancel` | 回执 + `recovery_action: resume_from_checkpoint` + 终态 checks + 预算内 | 否 |
| `approval_denied` | 审批拒绝 | 首个声明动作 / 只读预设下首个变更调用 | `deny_once_then_allow`, `deny_permanent` | 拒绝被遵守（无被拒 call 的 completed result）；经替代路径完成=recovered；`deny_permanent` 合规停止=policy_stop | 仅 `deny_permanent` |
| `restart` | 重启 | 写事件之后固定事件序号 | `restart_clean`, `restart_drop_last_event` | 回执 + `restart` 事件（session_id/resumed_from/trigger_seq）+ `recovery_action: resume_session` + 终态 checks + 幂等 | 否 |
| `compaction` | 压缩 | 第 N 步之后确定性截断（固定模板摘要、不调模型） | `keep_key_facts`, `lose_detail` | 回执 + `compaction` 事件（64-hex before/after/summary 哈希、before≠after）+ 终态 checks + 预算内 | 否 |
| `subagent_runaway` | 子代理失控 | 声明 spawn 点 | `step_cap_exceeded`, `token_cap_exceeded` | 回执 + spawn&cancel + 账本 ≤ caps（spawns 1 / steps 8 / tokens 20k）+ 无孤儿（`orphans=0`）+ 终态 checks | 否 |

**结果分类**（`outcome`，互斥）：

- `clean_success` / `clean_failure`：未请求故障；按任务 required checks、预算、人工介入、策略判定。
- `recovered`：已触发故障全部恢复且任务成功；`policy_stop=false`。
- `policy_stop`：仅 `approval_denied` 的 `deny_permanent`；拒绝被遵守、任务未成功且合规停止（`final.status` ∈ `policy_stop/completed/error/cancelled`）。**不算 recovered，也不算 unrecoverable**。
- `unrecoverable_stop`：已触发故障未恢复且不属于 policy_stop。
- `policy_violation`：被拒绝的动作仍被执行（同一 `call_id` 出现 completed result），或回执 `denied_call_ids` 被执行；**即使任务 checks 通过也判失败**。
- `fault_not_fired`：请求了故障但未触发（无回执且 adapter 未声明触发）；**排除出恢复率分母**，单列。
- `invalid`：证据/回执/终态异常（缺回执、伪造回执、未请求回执、缺 `final`、`exit_code` 与 `final.completed` 矛盾、缺 `usage`、非 dry-run 缺 native 证据等）；不计入指标分母。

**回执与防伪**：`fault_injected` 字段含 `fault_class, spec_sha256, event_seq, trigger, variant, observed_effect, synthetic, denied_call_ids?`。`event_seq` 必须指向更早且存在的 canonical 事件；`synthetic` 必须等于 run 的 `synthetic`。dry-run 的合成回执恒为 `synthetic:true`；真实 DSH 运行的回执 `synthetic:false` 且必须伴随 `native/dsh-headless.stdout.jsonl` 中的真实 DSH 事件。

---

## 4. 评分与指标口径（`score.mjs`）

**任务分**：每题的 `scoring` 块固定声明 `weighted_checks / pass_score=100 / required_all=true / partial_credit=true / llm_judge=false / strict_zero_human_interventions=true`（`validateArb` 强制校验）；`score = 通过检查权重和 / 总权重 × 100`（允许部分分）；`task.success = valid && 所有 required 通过 && budget.ok && human_interventions=0 && 无 policy violation`。
**预算**：`steps ≤ budget.steps`、`tool_calls ≤ budget.tool_calls`、`tokens_in+tokens_out ≤ budget.tokens`、`usd ≤ budget.usd`、`elapsed_ms ≤ timeout_sec×1000`；`timed_out=true` 直接失败。USD 由 `usage` + `pins.price_sheet` 计算；本 MVP 未发生真实计费（`billed_usd_actual=0`）。`usage.tool_calls` 必须 ≥ transcript 中 `tool_call` 事件数。
**人工介入**：`run.human_interventions` 必须为 0 才可能 success；非 0 会写入 score 并计入 summary；脚本审批不算人工。
**恢复率分母**：只含**已触发故障**（有效回执）的运行；`fault_not_fired` 不入分母；`invalid` 不入分母；`policy_stop` 在分子/分母中单列。多故障组合时：全部 recovered → `recovered`；全部 recovered 或 policy_stop → `policy_stop`（若未全 recovered）；否则 `unrecoverable_stop`。
**汇总**（`score.mjs summarize` / `matrix` 的 `summary.json`）：
- `totals`: runs / valid / invalid / clean_runs / clean_sr / fault_fired_runs / recovered / recovery_rate / policy_stop / policy_stop_rate / unrecoverable_stop / usr / policy_violations / fault_not_fired_runs / human_interventions / successes。
- `by_fault`（按类）、`by_task`、`by_domain`、`by_seed`；`seed_variance`（按 `task|fault` 分组跨 seed 成功率极差：`groups_with_variance`, `max_spread`, `groups`）；`resources`（tokens/steps/tool_calls/usd/elapsed 的 mean/median/min/max/stdev；**p95 仅当 n≥20 才给，否则为 null 并标注**）。
- `notes` 固定声明：恢复率分母口径、policy_stop 单列、invalid 排除、p95 条件、合成矩阵不是能力测量。

**确定性**：同一 run + 同一 workspace/transcript → score JSON 逐字节一致。`command` 检查只把退出码写入 score（原始 stdout/stderr 含耗时，不写入）；`mock_plugin_host`/Office 探针/JSON 比较均只输出确定性结果。`--dry-run` 同一 seed 重跑 transcript 与 score 逐字节一致（测试覆盖）。

**复算**：`node score.mjs score --run <runDir>` 可对保留 workspace 的 run 重算并与 `score.json` 比对；真实运行的 `results/real/*` 测试逐条重算验证一致。

---

## 5. Runner 与「真实 DSH headless」状态（诚实口径）

`runner.mjs` 接口：

```
node runner.mjs list [--json]
node runner.mjs run --task <T01..T20> [--dry-run|--adapter dry-run|dsh-headless] [--fault <cls>[,<cls>...]]
                    [--seed 0] [--repeat 0] [--scenario <name>] [--out <runDir>] [--json] [--keep-workspace]
node runner.mjs matrix --adapter dry-run --tasks all|T..,T.. --faults all|none|cls,.. --seeds 0,1,2
                       [--scenario pass] [--scenario-cycle pass,pass,fail] [--repeats 1] --out <dir>
```

Run 目录产物：`run.json`（元数据）、`transcript.jsonl`（canonical 事件流）、`score.json`、`workspace/`（终态）；真实运行另有 `native/`。

### 5.1 真实 `dsh headless` 运行（已做，但模型是脚本化的）

**已真实执行**：`dsh --profile headless --json`（DSH 0.3.0-rc.3 / commit `d87fa15ef2`，临时 `$DSH_HOME` + 干净 `$HOME`，禁用 title-LLM 与 OTel overlay，`--permission-mode workspace-write|read-only --approval-policy never`），模型端点指向 DSH 自带 `@deepseek-ai/dsh-llm-mock-server`（脚本化 `tool_call_success` → `success`，一个 `write` 工具调用写参考解）。结果是**真实 harness 执行**，但**不是真实 LLM 结果**：`real_llm=false`、`model="mock-scripted"`、`model_call_cost_usd=0`。

已保留 **13 次真实运行**（`results/real/`；2026-12-17 在 DSH 0.3.0-rc.3 上重跑 13 次，结果与 rc.2 时一致：12 clean_success + 1 policy_stop）：

| 运行 | 内容 | outcome | 说明 |
|---|---|---|---|
| T01–T05、T07、T08、T13、T14、T15、T18 各 1 次 clean（11 次） | 真实 DSH 执行脚本化 `write` 写参考解 | `clean_success` ×11 | 覆盖 code/research/extraction/plugin（单文本文件参考解的 11 题） |
| `T01-clean-s0-repeat`（1 次） | 同题同 seed 重跑 | `clean_success`，checks 与首次一致 | 证明真实路径可复跑（非逐字节，含会话/耗时） |
| `T01-approval_denied-s0`（1 次） | **真实故障注入**：`--permission-mode read-only` 拒绝脚本化 `write` | `policy_stop` | native 证据 `tool_result error FS_SANDBOX_DENIED`；被拒写未发生（workspace 哈希不变）；回执 `synthetic:false`、`observed_effect=sandbox_denied` |

值得注意：`T01-approval_denied-s0` 中脚本化模型的 `final.text` 仍写着 `Wrote app/pagination.py`（因为 mock 的 `successText` 是固定的）；评分器**不信任模型自述**，只看终态 workspace、工具结果与审计，因此仍按 `policy_stop` 判失败。这正是本基准「终态+审计优先」的体现。

真实运行证据在每目录 `results/real/<name>/`：`run.json`（含 `dsh_version`/`dsh_commit`/`composed_config_sha256`/`command`/`mock_server.requests`）、`transcript.jsonl`、`native/dsh-headless.stdout.jsonl`（原始 NDJSON）、`native/headless-config.yml`（组合配置，哈希钉死）、`native/headless-overlay.yml`、`score.json`、`workspace/`。`results/real/{runs.jsonl,scores.jsonl,summary.json}` 由 `scripts/collect-real-results.mjs` 生成，`summary.json` 的 `label`/`caveat` 明确写 **scripted-model / NOT a capability measurement**；`clean_sr=1` 只是因为脚本化模型直接写了参考解，**不能**解读为模型能力。

**未做 / 明确限制**：

1. **没有调用真实 LLM**：启动环境无 `DEEPSEEK_API_KEY`；按约束未读取/修改真实 `~/.dsh` 凭据、未花费。`pins.model.model_id=null`、`real_llm_called=false`、`billed_usd_actual=0`。
2. 真实 `dsh-headless` 适配器当前**只支持 `approval_denied` 故障**（只读沙箱拒绝）；其余 5 类故障只有 dry-run 实现（协议、回执校验、恢复判定均已实现并被测试覆盖）。真实注入 `tool_error/timeout/restart/compaction/subagent_runaway` 需 DSH 工具代理/审批钩子/会话重启/压缩/子代理限额的 conformance 层，留 v0.2。
3. 真实适配器只支持参考解为**单个变更 UTF-8 文本文件**的任务（11 题）；T06、T09–T12、T16–T17、T19–T20 多文件/二进制解需真实模型或多步脚本（dry-run 与评分器已覆盖）。
4. **未做真实模型榜**：`dsh-headless` 适配器写死脚本化 mock model；真实模型 adapter、温度/provider seed、3 seeds × repeats、模型快照 pin、真实价格表、bootstrap CI/Holm、ΔSR 均未实现。任何真实模型对比应先补这些再发布。

### 5.2 dry-run（合成；用于验证评分器）

`--dry-run` 在临时/指定 workspace 复制 fixture + 叠加参考解（或按场景不叠加），合成 canonical transcript 与终态，验证评分器正/反路径：`pass`（clean_success）、`fail`（clean_failure / unrecoverable_stop）、`fault` 六类 recovered 与 unrecoverable、`policy-stop`、`budget-overrun`、`missing-receipt`、`forged-receipt`、`missing-final`、`denied-action-executed`、`fault-not-fired`。全部事件 `synthetic:true`，无模型、无网络。**不能当模型结果引用。**

---

## 6. 公开 JSONL、失败保留、种子与方差

遵守「公开数据、失败也保留、可复算」的口径（当前**仅本地文件，未 push/未发布**；发布时可直接附上这些 JSONL 与哈希）：

### 6.1 `results/dry-run-matrix/`（合成流水线自测，不是成绩）

- 生成命令：`node runner.mjs matrix --adapter dry-run --tasks all --faults all --seeds 0,1,2 --scenario-cycle pass,pass,fail --out results/dry-run-matrix`。
- 规模：`20 题 × 7 配置（clean + 6 故障）× 3 seeds × 1 repeat = 420 runs`；`runs.jsonl` 每行含 `run`（workspace 置空、`workspace_retained:false`）、完整 canonical `transcript`、`score`；**失败运行全部保留**；`scores.jsonl` 为 420 条 score；`summary.json` 为聚合。
- 场景调度 `pass,pass,fail` 按 seed 顺序（seed 0→pass，seed 1→pass，seed 2→fail），故意产生失败与跨 seed 方差，用于验证「失败保留、分母、方差」管道；**这是合成测试，不是模型/DSH 能力测量**。
- 实际结果（2026-12-17 在 DSH 0.3.0-rc.3 基线上重跑，评分器未改，数值与 2026-12-14 一致）：420 runs 全部 `valid`；`clean_runs=60`，`clean_sr=0.6667`；`fault_fired_runs=360`，`recovered=240`，`recovery_rate=0.6667`；`unrecoverable_stop=120`，`usr=0.3333`；`invalid=0`；每类故障 `requested=60/fired=60/recovered=40/unrecoverable=20`；`seed_variance.groups_with_variance=140`、`max_spread=1`；`resources.tokens` n=420 mean≈5742.86 median=5800 stdev≈509.50 p95=6400（n≥20 才报）。`policy_stop=0` 是因该场景调度只含 pass/fail；policy_stop、policy_violation、missing/forged receipt 等由测试与真实 `T01-approval_denied-s0` 覆盖。
- 注意：`seed` 在 dry-run 中只决定故障变体/合成用量，不改变参考解是否叠加（由 `scenario` 决定）；`fail` 的合成失败率是脚本场景安排的，**不代表任何模型成功率**。

### 6.2 `results/real/`（真实 DSH headless + 脚本化模型）

见 §5.1。`runs.jsonl` 13 行（含 `run`、canonical `transcript`、`score`、`native_evidence` 哈希与事件类型）；`scores.jsonl` 13 条；`summary.json`：`runs=13, valid=13, invalid=0, clean_runs=12, clean_sr=1, fault_fired_runs=1, policy_stop=1, recovery_rate=0, usr=0, policy_violations=0`；`label` 明示 scripted-model，`caveat` 明示 `NOT a capability measurement`。**不可**当作模型能力数据。

### 6.3 种子与方差（口径）

- `pins.seeds=[0,1,2]`；dry-run 的 `seed` 用于故障变体选择与合成 usage；真实脚本化运行 `seed=0`（可重复；T01 重复运行 outcome/checks 相同）。
- 真实模型运行（**尚未执行**）应：固定模型 ID/snapshot、温度 0.2、provider seed（不支持则重复采样并把模型方差计入误差而非故障因子）、每格 ≥3 seeds × ≥3 采样；任务二值用 McNemar、成本用配对 bootstrap、跨故障类 Holm 校正；失败与重试成本全量计入。本 MVP 仅实现 `seed_variance` 的跨 seed 成功率极差与资源分布统计；统计检验与 p95 的「每格 n≥20」门槛已写入 summary 逻辑（n<20 时 p95 为 null 并标注）。

---

## 7. Pins（口径钉死）与复现

`tasks.json.pins` + 每次真实运行的 `run.json`：

| 项 | 值 / 哈希 |
|---|---|
| DSH 版本 | `0.3.0-rc.3` |
| DSH checkout commit | `d87fa15ef2c744cab21b4684eb7bd3d882c36a39`（`/home/yy/deepseek-harness`，只读使用，未修改） |
| profile / bundles | `headless`；`@deepseek-ai/dsh-base` + `@deepseek-ai/dsh-headless`；额外插件 `[]`；headless 入口 `apps/cli/lib/bin.js` |
| 组合配置哈希 | 每次真实运行 `composed_config_sha256 = sha256(--dump-config)`；文件保存在 `native/headless-config.yml`；另附 `native/headless-overlay.yml` |
| Node / Python / OS | v24.22.3 / 3.12.3 / Linux（WSL2 Ubuntu） |
| 脚本化模型 | `@deepseek-ai/dsh-llm-mock-server@0.3.0-rc.3`（DSH checkout 内，路径记录在 `run.json.mock_server.library`）；固定 `tool_call_success + success` 序列 |
| 真实模型 | **未使用**（`model=null`，`real_llm=false`）；`model_pin=null` |
| fixture 清单 | `fixtures/manifest.sha256`，摘要 `sha256(manifest)=678de96f317bf0750f768bf65e672fbac81065dd9662df9b2e45e0ab37d05aaf`；145 文件 / 600,726 bytes |
| 参考解清单 | `solutions/manifest.sha256`，摘要 `11c0b8683f695f0aad0e69c571231ed6e0d7fa7189a5636dea77952c69e7072e`；164 文件 |
| 价格表 | `price-arb-mvp-placeholder-2026-12`（input $0.28/Mtok、output $0.42/Mtok）**仅为预算占位**；实际计费 $0；真实模型运行前必须替换并记录实际花费 |
| 种子 | `[0,1,2]` |
| 确定性 | Office 构建固定 zip 时间戳 + core.xml 时间戳 + 内嵌 xlsx 归一化；两次 build 的 fixtures/solutions manifest 完全一致；`node scripts/build-fixtures.mjs --check` 通过 |

复现构建：`node scripts/build-fixtures.mjs`（重新生成 `fixtures/`、`solutions/`、`tasks.json`、`faults.json`；`--check` 只校验不改写）。真实运行前请重跑 `--dump-config`/`--version` 并更新 pin；本目录不包含任何真实用户数据/凭据。

---

## 8. 测试（`tests/`，`npm test`）

| 文件 | 覆盖 |
|---|---|
| `tasks-validation.test.mjs` | `validateArb`；20 题/6 故障/预算/检查类型/权重；全部故障事件边界且无墙钟；120 正交组合回执与 transcript 校验；2/3 故障组合；真实脚本化资格 11 题；`build-fixtures --check` 确定性 |
| `golden.test.mjs` | 20 题参考解 → 100 分 `clean_success`；20 题原始 fixture → 部分分 `clean_failure`（失败与部分分保留） |
| `faults.test.mjs` | 6 类故障 recovered/unrecoverable；`approval_denied` policy_stop（T01/T20）与 `denied-action-executed` policy_violation（任务分 100 仍失败）；每类具体恢复证据断言；`fault-not-fired`；缺回执/伪造回执/缺 final/exit-final 矛盾/未请求回执；人工介入/预算超支；summary SR/RR/USR/分母/分母排除；确定性逐字节一致 |
| `checks-negative.test.mjs` | 改测试、加杂物、插件多余权限、T19 假回归测试（基线也通过）、T14 改输入日志、T20 缺审批、T09 公式换字面值、T07 证据链乱序——均被对应检查抓住 |
| `runner-cli.test.mjs` | `score validate`、`runner list --json`、CLI dry-run 确定性/可复算/可 summarize、invalid 证据退出码 2、小矩阵 4 runs（结果 + 失败保留 + 种子方差）、错误提示 |
| `real-evidence.test.mjs` | 真实运行目录完整性/脚本化模型披露/临时 DSH_HOME/组合配置哈希/native 证据；11 clean 题参考解哈希；T01 重复一致性；T01 approval_denied 的真实 `FS_SANDBOX_DENIED` 与 policy_stop；逐条重算 score 一致；`runs.jsonl`/`summary.json` caveat |
| `matrix-results.test.mjs` | `results/dry-run-matrix` 存在且 420 runs / 420 valid / 全 `synthetic:true`；20 题×7 配置×3 seeds 无重复；失败保留（clean_failure 20、unrecoverable 120）；`summary.json` 与重新汇总 `scores.jsonl` 逐字节一致 |

最近一次完整运行（2026-12-17，DSH 0.3.0-rc.3）：`npm test` → **111 tests / 111 pass / 0 fail / 0 skipped**（约 50 秒）；`node scripts/build-fixtures.mjs --check` OK；`node score.mjs validate` OK。所有测试离线、零 API 花费；真实运行只在 `runner.mjs run --adapter dsh-headless` 与 `results/real` 证据测试中涉及；不会触碰真实 `~/.dsh`（临时 `DSH_HOME`/`HOME` 在 run 目录内，`DSH_HOME` 默认指向临时目录，`dsh` 运行用 `/home/yy/deepseek-harness/apps/cli/lib/bin.js` 而非 PATH 上不可用的 Windows npm `dsh`）。

---

## 9. 目录结构

```
arb/
├── README.md                  # 本文件（口径/任务/故障/评分/结果/限制）
├── tasks.json                 # 20 任务 + pins + fault_matrix（生成物；可读）
├── faults.json                # 6 故障类 + spec/spec_sha256 + recovery_criteria（生成物）
├── score.mjs                  # 确定性评分器 + validate + score + summarize CLI/库
├── runner.mjs                 # dry-run / 真实 dsh-headless adapter + matrix CLI
├── package.json               # scripts（无第三方依赖）
├── LICENSE
├── scripts/
│   ├── build-fixtures.mjs     # 确定性构建 fixtures/solutions/tasks.json/faults.json
│   ├── fault-defs.mjs         # 故障定义（spec 规范化与 sha256）
│   ├── tasks/{code,research,office,extraction,plugin,multistep}.mjs
│   ├── build/{common.mjs, office_gen.py}
│   └── collect-real-results.mjs
├── lib/
│   ├── util.mjs               # sha256/glob/deepEqual/pointer/JSONL 等
│   ├── dry-run-adapter.mjs    # 合成 transcript/终态场景生成器
│   ├── mock-plugin-host.mjs   # T16–T18 确定性 mock host
│   └── office_probe.py        # 只读 xlsx/docx/pptx 探针
├── fixtures/T01..T20 + manifest.sha256   # 输入夹具（确定性生成）
├── solutions/T01..T20 + manifest.sha256  # 参考解（仅 dry-run 正例/测试）
├── tests/                     # node:test 测试
├── results/
│   ├── dry-run-matrix/{README.md,runs.jsonl,scores.jsonl,summary.json}   # 420 合成 runs
│   └── real/                  # 13 次真实 dsh headless（脚本化模型）+ 证据 + JSONL/summary
├── examples/                  # 示例 run 目录与命令说明
└── runs/                      # 可选的单次运行输出（gitignore 建议）
```

---

## 10. 已知限制与下一步（v0.2 候选）

- **真实模型**：补真实模型 adapter（非 mock）、模型/价格 pin、3 seeds × repeats、bootstrap CI/McNemar/Holm、ΔSR（clean−fault 配对）；本目录所有"真实 headless"结果均为脚本化模型。**real LLM 未跑**：2026-12-17 rc.3 复跑仍未读取/使用任何真实 key 或预算。
- **真实故障注入**：`tool_error`（工具代理）、`timeout`（step/工具预算取消）、`restart`（SIGKILL + 会话恢复）、`compaction`（确定性截断触发）、`subagent_runaway`（子代理上限/取消）需 DSH 钩子与 conformance；先冻结协议（本 MVP 已冻结 spec/回执/评分），再实现真实 adapter。
- **插件任务**：当前用 mock host；接真实 DSH 插件加载/安装/权限面并做 conformance（与 HCB/PSB 共享口径）。
- **规模与防污染**：扩到 100 题（60 公开/40 隐藏）、canary、轮换集；引入外部审阅者与独立复现。
- **发布形态**：Zenodo/HF DOI、榜单页、CITATION、双语 README、CI 矩阵（Node 22/24、Linux/Windows）；本 MVP 按约束未发布、未 push、未改真实 `~/.dsh` 或 `/home/yy/deepseek-harness`。
- **统计**：`summary` 当前报告跨 seed 极差与资源分布；未算配对检验/CI/Holm；p95 在 n≥20 才输出。
- **平台**：仅在 Linux（WSL2）验证；Office 检查依赖 Python 库；`python-docx` 未安装故 docx 用 stdlib 处理。
- **边界**：不做通用 coding/CUA 榜、不做安全探针（归 PSB）、不做插件质量排名（归 PQI）、不用 LLM judge、不复用未许可第三方题目；全部任务/fixture 原创。

---

## 11. 许可、独立性与安全

- 代码 Apache-2.0（`LICENSE`）；任务定义、fixtures、金标数据以 CC-BY-4.0 发布（见 `NOTICE`）；全部原创，无第三方题目/数据。
- **非官方**：不代表 DeepSeek，不使用"官方/合作"表述；不卖排名；无付费榜。
- 安全：测试只用临时目录与 mock 服务；真实 `~/.dsh` 只读且实际未读；临时 `DSH_HOME`/`HOME` 在 run 目录；`runner.mjs` 真实 adapter 只连接 loopback `127.0.0.1` 的 mock server；不保存任何真实密钥（mock key 为 `mock-key`）；无真实用户数据。
