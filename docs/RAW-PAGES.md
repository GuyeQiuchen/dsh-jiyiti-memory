# 原话页（2026-12-02 起）

把「我们俩的纯对话原话」按轮写进 Markdown，并用 SQLite + FTS5 做节级检索。

## 边界

```text
写：user/message（source.kind=user）+ assistant/message 的 text 块
不写：reasoning、tool/call、tool/result、system prompt、插件注入、叫醒提示
```

工具细节仍由鲫鱼按 seq 取；原话页不重复存工具输出。

## 页面

```text
journal/raw/<会话短id>/YYYY-MM-DD/turn-<from>-<to>.md
```

每轮一节：

```markdown
## turn 2233

[seq 76001] 用户：……
[seq 76002] 助手：……
```

分页：

```text
软目标 4,500 字
硬上限 6,000 字
最多 20 轮
按回合边界切；单轮超长拆子节，不截断
```

## 写入顺序

```text
1. 写 Markdown（tmp → rename）
2. 写 SQLite sections + sections_fts
3. 最后更新 .memory/raw-writer-state.json
```

失败时 state 不前进，下一轮重写同一 turn；页面覆盖写，索引整页替换。

## 索引

```text
<memoryRoot>/.memory/raw-index.sqlite
```

SQLite 只是索引，Markdown 是原文源。删掉 DB 后可用 `mem_call(action:"rebuild")`（旧名 `raw_rebuild`）从页面重建。

中文按「词 + 单字」进 FTS5：词表（14 万条）做前置最大匹配给整词，单字跟在后面保覆盖。

```text
压缩阈值 → 压缩 阈值 压 缩 阈 值
溯那边   → 那 边 溯 那 边      （词表没有"溯"，字照样进索引，所以查「溯」能中）
```

2026-12-12 之前只有二元组：「溯」在 98 个节里出现，FTS 只命中 4 个——
因为单字查询要去比索引里的二元组，只有"前后是空格/标点"的行能中。
切法变了会触发一次自动重建（`schemaVersion` 对不上时清空并从 `journal/raw/**` 重灌）。

## 工具（统一入口 `mem_call`）

| action | 作用 |
| --- | --- |
| `recall` | 唯一检索入口：知识页 BM25 + 原话节 FTS5，默认当前会话优先、不够时从其他会话补位，返回带 `knowledge / raw` 和会话标签的结果 |
| `rebuild`（旧名 `raw_rebuild`） | 维护用：从 `journal/raw/**.md` 重建索引 |

整理引擎会在 `consolidate`（旧名 `mem_consolidate`）/ 自动整理的 D 段读取当前会话的原话节，按日期 + turn 归组；只做原料，不自动写页。

原文细节：

```text
mem_call(action:"recall") 命中原话节 → 拿 seq → mem_call(action:"seq") 取回原始事件
```

## 配置

```yaml
rawPageMode: on         # off / shadow / on
rawPageDir: journal/raw
rawPageTargetChars: 4500
rawPageMaxChars: 6000
rawPageMaxTurns: 20
```

默认 `on`。`off` 关闭；`shadow` 只计算不落页；`on` 才写页面和索引。

第一次打开时从当前 turn 开始，不回溯整段历史；要补历史，用离线脚本或先从旧会话写。

## 已知边界

```text
Node < 22 没有 node:sqlite：页面照写，mem_recall 只返回知识页结果
页内 user/assistant 正文不截断；单轮超长拆子节
页面是原文源；SQL 损坏只影响检索，不影响原文
```

## 验证

```sh
node --test test/raw-pages.test.mjs
```

覆盖：中文词+字切分、按轮分页、超长单轮不截断、写页 + 检索、幂等/重启续写、shadow 不落页、同页索引替换与重建。
