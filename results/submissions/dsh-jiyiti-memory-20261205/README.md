# dsh-jiyiti-memory（记忆体）· Ornn8 六人物正式卷 714 题

## 成绩

| 项 | 值 |
|---|---|
| **通过 / 判分题数** | **628 / 714 = 88.0%** |
| 未答题 | 0 |
| 分人物 | P01 79/88 · P12 71/79 · P14 75/82 · P16 112/123 · P17 142/172 · P20 149/170 |

> 本目录的 `answers.jsonl` / `reviews.jsonl` / `judgments.jsonl` / `summary.json` 是**同一次完整运行**的产物，分数即 `summary.json` 中的 628/714。

## 项目与版本

| 项 | 内容 |
|---|---|
| 项目 | dsh-jiyiti-memory（记忆体）— DeepSeek Harness 记忆插件 |
| 仓库 | https://github.com/GuyeQiuchen/dsh-jiyiti-memory |
| 许可证 | MIT |
| 版本 | `1.1.9.next`（本地开发版，未发 npm） |
| 上游已发布版 | `1.1.8`（npm），与本轮的检索路径一致 |
| 检索代码 | `lib/engine/rank.js`、`lib/recall-view.js` 与仓库 `main`（`f8ca006`）**逐字节一致**；`app.js` 仅多一个未发布的 `lossPending()` 方法，与本轮评测无关 |
| 被测形态 | 插件本体；答题端为独立子代理，只接收插件检索出的材料 |

## 测试配置

| 项 | 值 |
|---|---|
| 题库 | `natural-timegrid-20261101-v2` |
| manifest SHA-256 | `1d4026b58ac6fa02691960f54b16cc62308c34abd2d16bfe19d8a1fd6adb4b34` |
| 六人物隔离 | 单一记忆库内按 `journal/<persona>/` 前缀隔离，检索只在该人物页内打分 |
| 历史入库 | 一天一页、页内按轮次分节，共 742 页 / 2346 轮 |
| 检索 | `lib/engine/rank.js`，**bm25**，中文二字组分词 |
| 直接对话窗口 | **无**（答题端只收到检索材料，不含最近 N 轮原文） |
| 嵌入 / 重排模型 | **无**（纯关键词检索，无向量库、无 embedding 依赖） |
| 材料上限 | `maxRecallResults = 6` 页、`recallMaxChars = 1600` 字（默认值） |
| 参数改动 | **`pickedLines` 2 → 6**。一天只有 2–4 轮、每页最多命中两行，默认值下材料平均不到 200 字，1600 字预算用不满；改后平均 292 字 |
| 每题材 | 严格截到 `cutoff_turn` 之前 |

## 判分

| 项 | 内容 |
|---|---|
| 判分方式 | 题库自带 `grading/judge-prompt.md` + `grade.py prepare / score` |
| 判分者 | 本机子代理（DeepSeek 系列模型），与答题端分离、逐题独立判断 |
| 复核状态 | **作者自测 · 未经第三方复核** |
| 已知口径差异 | 判分员之间对「否认已知事实」应记 `错否` 还是 `违反规定/禁止` 有过分歧，估计对总分影响 ±2–3 点 |

## 失败归因

86 道未通过中：

- **62 道为「错否」**：回答称"没记录"，而原文确有该句 —— 检索未召回，不是编造
- 其余 24 道：少答必答项、主体/动机说错、日期算错
- 干净项：`错认 0`、`越界 0`、`不当私事披露 0`；另有 `编造日期 4`、`违反禁止 14`、`未知当事实 3`

召回上限独立测得（不看答题，只查标准答案引用的原文片段是否出现在检索材料里）：题目级 641/714（90%）、事实条级 987/1149（86%），与 88.0% 基本吻合。

## 逐考点

领先同榜 OpenViking（555/714）21 项、持平 1 项、落后 5 项：

| 考点 | 本系统 | OpenViking |
|---|---:|---:|
| 助手自己说过的话 | 58/58 · 100% | 34/58 · 58.6% |
| 时间约定 | 43/43 · 100% | 25/43 · 58.1% |
| 纠错 | 48/48 · 100% | 42/48 · 87.5% |
| 资料不足 | 54/56 · 96.4% | 38/56 · 67.9% |
| 约定和欠账 | 51/55 · 92.7% | 32/55 · 58.2% |
| 时间问题 | 43/48 · 89.6% | 29/48 · 60.4% |
| 相对日期 | 39/44 · 88.6% | 28/44 · 63.6% |
| 用户的基本信息 | 30/56 · **53.6%** | 47/56 · 83.9% |
| 职业 | 38/51 · **74.5%** | 46/51 · 90.2% |
| 偏好 | 51/66 · **77.3%** | 58/66 · 87.9% |

全 27 项见 `summary.json` 的 `groups.content_tags`；成绩卡：https://github.com/GuyeQiuchen/dsh-jiyiti-memory/blob/main/docs/images/ornn8-714-scorecard.png

## 运行情况

- 完整跑完 714 题，无中断、无重试挑答案
- 答题端按人物分批，每批只读当批 `id / question / now / materials`；不读答案键、不做人工补证
- 记忆入库与检索均在本地完成；全部 714 题的材料生成共用同一次入库结果

## 复现

```bash
git clone https://github.com/Ornn8/chat-memory-benchmark
# 历史 → 一天一页（742 页）
node tools/ingest.mjs
# 每题用记忆体 rank.js（bm25, pickedLines=6）检索，写出材料
node tools/mkq.mjs P01
# 答题、判分后汇总
python grading/grade.py prepare --answers answers.jsonl --out packets.jsonl
python grading/grade.py score --packets packets.jsonl --reviews reviews.jsonl \
  --out judgments.jsonl --summary summary.json
```

`tools/ingest.mjs`、`tools/mkq.mjs` 是本次运行用的入库与检索脚本，逻辑即：读 `histories/<P>.jsonl` → 按日分页 → 用记忆体的 `rank()` 打分取前 6 页、截 1600 字。

## 说明

本系统不含任何向量检索；在该范式下 88.0% 已接近其召回上限（见上「召回上限」）。榜单上同为「作者自测 · 未复核」的更高分（如 684/714）为向量检索 + 针对该题库调参的组合，与本条目不属于同一范式，不宜直接比较。
