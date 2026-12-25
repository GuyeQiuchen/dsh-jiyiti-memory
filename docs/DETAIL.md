# 肥鱼记忆体

给 AI 一本记事本：每轮只注入一小段（默认 ≤1400 字符），其余留在硬盘上，要用时按关键词翻。

## 为什么

旧做法每轮注入整页协议和索引，一次 8–9 KB，十几轮就吃掉四成上下文。
这里只注入决策要用的信号：人设、名字、家规、索引前几行、最近一条动态、一句「细节用 mem_call」。

## 开机注什么

按顺序拼进 boot：

- 人设：`SOUL.md` 的 `## 人格` 一节（没写就不注）；同名页里的 `名字：`/`称呼：` 单独一行
- 家规：`identity/house-rules.md` 里 `<!-- rules:start -->` 与 `<!-- rules:end -->` 之间，独立预算 500 字
- 铁律：家规之后固定一行「说时间前先看钟，再算时间差」，`hardRules: false` 可关
- 时态声明：「下面这些是过去的记录，不是此刻的状态」，插在历史内容前面
- 近况：`identity/growth.md`，上限 220 字
- 索引：按 salience 取前 10 页（标题 + 一句摘要）
- 最近动态：`log.md` 最新一条
- 旧页指针：最久没碰过的一页，只给名字
- 唤醒（分数够时）：最前面顶一段「可以自己挑一件事做」

索引、近况、旧页都受 1400 字上限约束；家规、人设、铁律各有独立预算，不抢位置。

## 工具

1.2.1-OA 起默认只注册一个统一入口 `mem_call(action, args)`，全部动作按「找 / 写 / 整理 / 诊断」分组；旧 18 个工具名仍可用 `mem_call({ action: "advanced", args: { name: "mem_recall", ... } })` 应急调用。配置 `toolMode: "legacy"` 可整体回退旧工具列表。

写页必须带坐标。`page` 的 `source` 只认四种：`seq 123-456`、`file path:line`、`tool name @ time`、`journal YYYY-MM-DD`。
序号会去会话日志核对，可选 `quote` 还得真在原文里；核不了只记 warning，不拦写页。

| action | 作用 |
| --- | --- |
| `recall` / `seq` / `live` | 按关键词检索命中的页与节 / 按 seq 读原文 / 看并行会话近况 |
| `log` / `page` | 往 `log.md` 追加一条带日期的记录 / 往某页末尾追加（自动建页） |
| `rule`（`op: add\|status`） | 追加家规 / 看预算占用 |
| `drafts`（`op: list\|apply\|drop`） | 取、应用或丢弃待处理的整理草案 |
| `consolidate` | 生成整理工作单：log、页面、未进索引的页、久没动的页 |
| `harvest` | 抽最近会话里主人亲手打的字，只读 |
| `diary` | 写完日记打点，让「该写日记」那行消失 |
| `inspect`（`op: status\|records\|audit\|conflicts`） | 看状态 / 查记录 / 查记录层是否对得上 / 找内容高度重叠的节 |
| `lifecycle`（`op: supersede\|archive\|expire`） | 改记录状态（只改 sidecar） |
| `migrate` / `rebuild` | 补 legacy 记录 / 从原话页重建索引 |
| `help` / `advanced` | 列出动作与参数 / 按旧工具名应急调用原语 |

记录层在记忆根下的 `.memory/records.jsonl`（记忆根是 `~/.memory` 时就是 `~/.memory/.memory/records.jsonl`）。
召回会剔除 `archived`、`superseded`、`expired` 和已过期的节，同页其他节照常召回。

## 检索

关键词匹配，不做语义理解。中文按「词 + 单字」切：词表约 14 万条（和鲫鱼同一份），词给精度、字保覆盖。
命中按命中的不同词计分，行数只加成；`log.md` 永远排最后。

同义词认不出（「极限」找不到「尽头」），页标题和 tags 也没有额外加权。

## 原话页

默认开。每回合结束把双方正文按轮写进 `journal/raw/<会话>/YYYY-MM-DD/turn-*.md`，每条带 seq；工具调用和结果不落页。

```yaml
rawPageMode: on          # off / shadow / on
rawPageTargetChars: 4500
rawPageMaxChars: 6000
rawPageMaxTurns: 20
```

Markdown 是原文源，SQLite（FTS5）只是可重建的索引。检索统一走 `mem_call(action:"recall", ...)`（旧名 `mem_recall`）：知识页用 BM25，原话节用 FTS5，融合后带 `knowledge` / `raw` 标签。
默认先查当前会话，不够时从其他会话补位（旧会话原话最多补 3 条）；只看当前或跨全部用 `sessions: current` / `all`。

## 压缩后写区间页（默认开）

收到压缩事件时，插件按被压掉的 seq 从日志读原文，调一次模型写成带 seq 的条目，落到 `journal/intervals/YYYY-MM-DD.md`。
模型失败写 stub，同一区间不重复写；原始输出留在 `.memory/auto-interval-last.json`。

它只写区间页，不碰人工页和家规，也不注入上下文。关掉就不会多那次模型调用。

## 整理

- **工作单**：`mem_call(action:"consolidate")` 摆材料（log、页面、未进索引、久没动），判断仍由模型做。
- **草案**：到期（默认 24 小时）自动生成 A/B/C 草案，boot 只留一行「整理草案 N 份待处理」。
- **索引体检**：只报不改——页在硬盘没进索引、索引指向不存在的页、同一页登记两遍。
- **日记**：到期提醒写当天日记；整理没做完就让路，等下一轮。

## 小模块（都能单删）

| 模块 | 干什么 | 默认 |
| --- | --- | --- |
| 心情 | 读主人这一轮的话给情绪打分，≥2 分才改语气，8 小时过期 | `moodAuto` 关 |
| 唤醒 | 每 10 分钟 +1 分，满分 7；过 3 提示、过 5/7 再叫一次 | 开 |
| 旧页 | 挑最久没碰的一页顶一行指针，按文件修改时间算，7 天门槛，轮转不重复 | `oldPage` 开 |
| 别名 | 主人说 `BC`、`鲫鱼` 这类代号时，命中当轮提示一行；同一代号一天一次 | 开 |
| 约束核对 | 压缩后查「必须活着」那页的硬约束还在不在，丢了交给整理工作单 | 开 |
| 压缩线 | 读鲫鱼的报告，在 boot 里提一句「上次压掉了哪段 seq」，只在 12 小时内提 | 开 |

心情没有手动工具（12-12 删了 `mood_set`）：要清零就删 `.fish-memory/mood.json`。

## 配置

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `memoryRoot` | `$DSH_HOME/memory` | 记忆库目录 |
| `scope` | `user:default` | 写页落这里，召回只看这里；`all` 只在工具参数里用 |
| `bootMaxChars` | 1400 | boot 块上限 |
| `recallMaxChars` | 1600 | 单次检索返回上限 |
| `maxRecallResults` | 6 | 最多返回几页 |
| `maxIndexLines` | 10 | 索引带几条 |
| `maxRulesChars` | 500 | 家规注入区上限 |
| `personaMaxTokens` | 2000 | 人设预算，按 token |
| `hardRules` | true | 铁律那一行 |
| `moodAuto` | false | 心情自动推断 |
| `oldPage` / `oldPageDays` | true / 7 | 旧页指针与门槛 |
| `alarm` | true | 叫醒与整理任务总开关 |
| `autoConsolidate` | true | 到期自动生成草案 |
| `autoInterval` | true | 压缩后调模型写区间页 |
| `rawPageMode` | on | 原话页 |

其余键见 `cordis.patch.yml` 注释。

## 限制

- 检索是字面匹配，同义词不过去。
- 同时开两个会话往里写没有锁，会打架。
- 压缩本身归压缩插件；这里只消费它的报告。
- `autoInterval` 打开后，被压区间的原文会发给当前 provider，介意就关。

## 测试

```sh
node --test test/*.mjs        # 26 个文件 / 185 项
node tools/eval.mjs           # 检索尺子：100 正例 + 15 负例 + 10 跨页
```

生效要三个证据：进程启动晚于文件 mtime、`$DSH_HOME/fish-memory/loaded.txt` 已更新、一次真实调用通过。
