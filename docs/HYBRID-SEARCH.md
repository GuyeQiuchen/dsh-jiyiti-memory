# 混合检索：知识页 BM25 + 原话节 FTS5

## 一个入口

`mem_call(action:"recall")`（旧名 `mem_recall`，统一入口见 `README.md`）是唯一检索工具。两个索引仍分开存：

```text
知识页      projects / identity / journal   BM25
原话页      journal/raw/**/*.md              SQLite FTS5（节级）
```

只融合排序，不混存储，也不把原话页写进 `index.md`。

## 为什么不用分数直接相加

知识页 BM25 是页级、分数约 1–8；原话 FTS5 是节级、bm25 为负值且量纲不同。直接相加会让一边吃掉另一边。

所以先用 **RRF（Reciprocal Rank Fusion）**：

```text
score = w_k / (60 + rank_knowledge) + w_r / (60 + rank_raw)
```

只看排名，不看原始分，两个索引的分数尺度不影响配比。

## 配比

当前默认：

```text
knowledgeWeight 0.5
rawWeight       0.5
k               60
```

离线回放（2233–2252，8 条知识查询 + 8 条原话查询）：

| 方案 | 知识 MRR | 原话 MRR | 总 MRR |
|---|---:|---:|---:|
| RRF 0.5 / 0.5 | 0.8125 | 0.2188 | 0.5156 |
| 分数混合 0.6 / 0.4 | 0.7366 | 0.1771 | 0.4568 |
| 纯知识（raw=0） | 0.8375 | 0.0365 | 0.4370 |

结论：

```text
用 RRF，不用分数直接加
知识 0.5 / 原话 0.5 是这组样本的最优
原话 MRR 仍低，说明查询标签和分页粒度还要继续看
```

样本只有 20 轮、8+8 条查询，配比是**临时值**；原话页到 100 页后要重新扫一遍，不要把这个比例当成永久结论。

## 会话区分

同一个记忆根会被多个窗口写。默认是 `auto`：先查**当前会话**，当前会话的结果不够（没到 `maxRecallResults`）时，再从其他会话补位。

```text
原话      当前会话优先；其他会话补位时最多补 3 条，排在当前结果之后，并标「旧会话」和日期
知识页    当前会话优先；其他会话的页在补位时按检索顺序加入，排在当前结果之后并标「旧会话」
旧页      没有 session 记录的仍按共享页处理
```

知识页不适用原话那条 3 条上限，补位时按检索顺序加入，直到总结果达到上限。

要看当前或全部，显式传参数：

```text
mem_call({ action: "recall", query, sessions })           默认 auto，当前会话优先，不够再补其他会话
mem_call({ action: "recall", query, sessions: "current" })   只查当前会话
mem_call({ action: "recall", query, sessions: "all" })       跨所有会话
mem_call({ action: "recall", query, sessions: "ca07c6d5" })  指定会话
```

结果带标签，跨会话时也能看出出处：

```text
## 知识：journal/2026-12-02.md · 会话 ca07c6d5
## 原话：turn 17（seq 719-767） · 会话 ca07c6d5
## 原话：turn 3（seq 88-90） · 旧会话 · 会话 87654321 · 2026-12-18
```

## 输出

```text
## 知识：projects/xxx.md
  ## 六、失败摘要：36 字
  2026-12-10（主人定）：失败摘要压到 36 字，格式是「类型 · 短语 · 文件:行」……

## 原话：turn 2313（seq 79246-79248） · 会话 7d722d01
  [seq 79246] 用户：……
  我：……
```

两边都给「那一节」，不是命中那一行（2026-12-10 起）：

- 知识页：按 markdown 小标题切节，给节标题 + 那一节的开头，上限 600 字 / 12 行；页里没有小标题时退回命中那几行。
- 原话节：给命中的那一节的第一句；若这一节里有你说话，先给你那一方，再补另一方的开头。

都不返回整页或整轮，细节用 `mem_call(action:"seq")`（旧名 `mem_seq`）按 seq 取。

## 工具边界

```text
recall         唯一检索入口（`mem_call(action:"recall")`，知识 + 原话）
seq            按 seq 读原始事件（`mem_call(action:"seq")`）
rebuild        只管重建索引，不参与检索（`mem_call(action:"rebuild")`，旧名 `raw_rebuild`）
```

`raw_rebuild` 保留为维护工具，正常检索不会用到。

## 进整理引擎

`mem_consolidate` 和到期自动整理会把当前会话的原话页也读进来，作为草案的 **D. 原话素材**：按日期 + turn 邻近度归组，带 page / turn / seq。原话只作为原料，不会自动写页。
