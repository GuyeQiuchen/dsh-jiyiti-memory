# dsh-jiyiti-memory

> English: Compact long-term memory for DeepSeek Harness. One small boot block, separately budgeted house rules and recent growth, and on-demand recall tools; memory pages stay on disk and are never injected wholesale. Since 1.2.1-OA all 18 memory tools are exposed through one unified entry, `mem_call(action, args)`, with `help` and `advanced` escape hatches.

给 DeepSeek Harness 的一条会记事的鱼：新开一个对话，它不用从零认识你。

## 它解决什么

新开一个对话，AI 就失忆了。不是它笨，是它每次只记得眼前这一小段。

这个插件给 AI 配一个记事本，放在你自己电脑的 `$DSH_HOME/memory`（通常是 `~/.dsh/memory`）里，记着你的习惯、你定的规矩、最近在忙什么。每次开口前翻一页看看，换个新会话也能接上话。

跟别的记忆插件比，它最大的好处是省：老办法一次塞八九千字，聊十几轮就占掉 AI 四成脑子；它只塞一千字左右，其余留在硬盘上，要用时再去翻。

## 装上之后，你会先收到两样东西

这个包不自带人设（2026-12-11 起）：性格从你的 `SOUL.md` 读，不写就没有。剩下的两样——主动唤醒、一条默认注入的铁律——都带默认值，也都能关，装之前你该知道。

**主动唤醒**：插件按时间给「主动做事」攒分，够了会在对话安静下来时叫醒 AI 一轮，让它自己挑一件事做。也就是说，你不说话的时候，它也可能自己起来。

**夜间整理与日记**：只在 20:00–24:00 之间，普通用户回合或定时任务回合自然收尾时按逐渐升高的概率选一次。选中时会在同一个回合追加一步，先整理再写当天日记，每天最多一次；过午夜不补做，不再用独立定时任务插进对话。

**一条铁律**：家规之后固定注入一行「说时间前先看钟，再算时间差」，约 20 字。它不占家规那 500 字预算，也不跟你自己的规矩混在一起。

插件会在新记忆库里留一封 `identity/welcome.md`，把这些写给 AI 看，让 AI 先问你这几样要不要留。别等它问——你直接说也行。

关掉的办法：人设改 `SOUL.md` 和 `identity/house-rules.md`；主动唤醒把配置里的 `alarm` 设成 `false`；铁律把 `hardRules` 设成 `false`。

## 怎么用

装好之后什么都不用配。第一次跑，AI 的背景里会多一行提示：「家规：还没有，主人纠正你时记一条」。它不一定会主动跟你说这句，但你说过的规矩，它会默默记下。

你纠正它一次，比如「以后别在句尾加后缀」，它就把这条写进家规；原话进修正记录，短句进每轮注入区。下次开新会话，这条规矩已经在里面了。

想要它有个性格，就在 `SOUL.md` 里写一节 `## 人格`——这一节会整页注入（上限 `personaMaxTokens`，默认 2,000 token）。同一页的 `名字：`/`称呼：` 另外单独注入；`## 人格` 前后的小标题和备注不会进上下文。

家规有自己的一份字数预算，不会跟人格抢位置。装的人自己长自己的内容，这个包本身是空的。

## 统一工具入口 `mem_call`（1.2.1-OA）

以前注册 18 个独立工具，描述加参数 schema 约 5,280 字符，每轮都在占上下文。1.2.1-OA 起默认只注册 **一个** `mem_call`，把「找 / 写 / 整理 / 诊断」四组动作收进 `action`，参数走 `args`（也兼容直接平铺）：

```js
mem_call({ action: "recall", query: "小切阈值" })
mem_call({ action: "log", args: { title: "标题", text: "正文", source: "seq 1-2" } })
mem_call({ action: "rule", args: { op: "add", short: "别加后缀" } })
mem_call({ action: "inspect", args: { op: "audit" } })
```

| 分组 | action | 对应旧工具 |
|---|---|---|
| 找 | `recall` / `seq` / `live` / `log` / `page` | `mem_recall` / `mem_seq` / `mem_live` / `mem_log` / `mem_page` |
| 写 | `rule`（`op: add\|status`） | `rule_add` / `rule_status` |
| 整理 | `drafts`（`op: list\|apply\|drop`）/ `consolidate` / `harvest` / `diary` | `mem_drafts` / `mem_consolidate` / `mem_harvest` / `mem_diary` |
| 诊断 | `inspect`（`op: status\|records\|audit\|conflicts`）/ `lifecycle`（`op: supersede\|archive\|expire`）/ `migrate` / `rebuild` | `mem_status` / `mem_records` / `mem_audit` / `mem_conflicts` / `mem_lifecycle` / `mem_migrate` / `raw_rebuild` |

- 忘了怎么调：`mem_call({ action: "help" })` 列全部动作；`mem_call({ action: "help", args: { name: "page" } })` 看单个动作参数（旧工具名也能查）。
- 应急调用旧原语：`mem_call({ action: "advanced", args: { name: "mem_lifecycle", args: { action: "archive", id: "r1" } } })`，底层逻辑完全没改。
- 配置里把 `toolMode` 写成 `legacy` 可以退回原来的 18 个独立工具；默认 `unified`。

## 怎么装

### npm（推荐）

```sh
dsh plugin --profile web add dsh-jiyiti-memory
```

当前源码版本是 `1.2.1-OA`（基于 1.2.1 的统一工具外壳改动）。npm 上可能还是旧版，装之前先 `npm view dsh-jiyiti-memory version` 确认。装完重启 DSH。

### 本地 tgz / 源码

```sh
# Windows
.\install.ps1

# macOS / Linux
./install.sh
```

脚本会把包**复制**进 profile 的 `node_modules`，同时在 profile 自己的 `local-packages/` 里留一份副本（依赖指向这份副本，所以你下载的目录之后可以删掉、挪走）。改之前两份文件都带时间戳备份。装完重启 DSH。

用别的 profile 名：`.\install.ps1 -Profile other` 或 `PROFILE=other ./install.sh`。

装完想先确认一遍：`./install.sh --verify-only`（只查不装：包是真目录、入口语法、lib 齐全、能 import）。

> 包名是 `dsh-jiyiti-memory`；诊断目录沿用 `$DSH_HOME/fish-memory`（历史路径，不改），`cordis.patch.yml` 的条目 id 也仍叫 `fish-memory`。这两处是故意的，不是漏改。
加载出问题时看 `$DSH_HOME/fish-memory/load-error.txt`，正常加载的时间与版本写在同目录的 `loaded.txt`。

**必须是真目录，不能是符号链接。** 宿主只为物理住在 profile 里的包解析 `@deepseek-ai/*`；链接能加载，但插件可能静默不激活。又因为依赖写成 `link:`，pnpm 下次装任何插件都会把它改回链接——所以之后再装插件，重跑一次这个脚本。

卸载：`.\uninstall.ps1` 或 `./uninstall.sh`。

第一次启动时，如果记忆根是空的，它会自己铺出目录、索引、`SOUL.md`、家规和近况，并留一封给 AI 的信。

## 原话页（可选）

默认开启。每个回合结束把 **user / assistant 的纯对话正文**按轮写进 `journal/raw/<会话短id>/YYYY-MM-DD/turn-*.md`，每条带 seq；工具调用和结果不落页，细节仍按 seq 从鲫鱼取。

```yaml
rawPageMode: on         # off / shadow / on
rawPageTargetChars: 4500
rawPageMaxChars: 6000
rawPageMaxTurns: 20
```

`off` 关闭；`shadow` 只计算不落页；`on` 才写（默认）。页面是原文源，SQLite（`node:sqlite` + FTS5）只是可重建索引；检索统一走 `mem_call(action:"recall", query, ...)`（旧名 `mem_recall` 仍可用 `advanced` 调用）：知识页 BM25 + 原话节 FTS5，RRF 融合后返回带 `knowledge / raw` 标签的结果。默认先查当前会话，不够时再从其他会话补位；旧会话原话最多补 3 条并标「旧会话」，要只看当前或看全部可显式传 `sessions: current` / `all`。详细边界见 [docs/RAW-PAGES.md](docs/RAW-PAGES.md) 和 [docs/HYBRID-SEARCH.md](docs/HYBRID-SEARCH.md)。

## 跟压缩插件怎么配合

两边分工：**压缩插件管短期记忆**，上下文里最近的那一段，原文、事实、关键词三档轮着用；**记忆插件兜底长期记忆**，你说过的每一句都写进原话页，每节带 `seq` 指针。

所以过去多久都能找回去——只要记忆库还在，按 `seq` 就能翻回原话，不受压缩影响。

## 它能做什么

- 每轮注入一小段：你是谁、它的名字、你的规矩、索引前 10 页、最近一条日志
- 你说一句规矩，它自己记下，不用重开对话；家规注入区和修正记录表由 `mem_call(action:"rule", op:"add")` 一起写
- 需要旧事时按关键词翻页，不把整库都塞进上下文
- 压缩之后把「可能被压丢的约束」记成待核清单，整理时摆出来让 AI 判断，不每轮刷屏
- 记录层是记忆根下的 `.memory/records.jsonl`；记忆根为 `~/.memory` 时实际在 `~/.memory/.memory/records.jsonl`
- 整理有草案时，boot 里会多一行「草案 N 份待处理」，用 `mem_call(action:"drafts", op:"list")` 取；引擎只摆材料（变更表 / 同题簇 / 冲突），写回仍由 AI 或你决定
- 你在对话里用代号（`BC`、`鲫鱼`…）时，可以在 `identity/aliases.md` 里登记；出现代号的**那一轮**会提示一行「BC = billion-context」，不改 system prompt、不动前缀缓存，同一代号一天只提一次

## 它做不到什么

- 不联网，所有内容只在你本机
- 没有"自动提示"（2026-12-12 删）：召回时就地给结果，不再往注入里顶一行指路
- 没有"记忆热度"（2026-12-12 删）：三周只记下 8 页，旧页提醒改看文件修改时间
- 心情自动推断默认**关**（`moodAuto: true` 打开）
- 不做语义搜索：中文按词 + 单字切（词表 14 万条），同义词认不出（「极限」对不上「尽头」）
- 不替你整理记忆，写什么、写多细，还是靠你和它
- 同时开两个会话往里写会打架，它没有锁

## 来源

这个包不是从零开始的。

磁盘上那套结构——`SOUL.md`、`MEMORY.md`、`BOOTSTRAP.md`、`index.md`、`log.md` 和分类目录——来自 [dsh-plugin-memory](https://github.com/LittleBlackTong/dsh-plugin-memory)（MIT，作者 LittleBlackTong）。它先把「记忆库该长什么样」立了下来。

实现全部重写：开机注入、家规独立预算、整理、取原料、唤醒都是新代码；只沿用那套文件约定。

差别在注入量：上游每轮塞整套协议和索引，十几轮吃掉四成上下文；这里只塞决策要用的那一小段。

## 变更

**1.2.1-OB（2026-12-27）**

- 整理与日记的主动唤醒从 schedule 定时投递改成 `agent/turn-stopping` 的回合尾追加：回答给出后才 `steer` 一步，不再在用户回合中途插队。
- 只在 20:00–24:00 之间按 `hash(日期/会话/回合)` 伪随机选中，概率线性升高；过午夜不补做。
- 触发来源白名单只留普通用户回合（`user`）和定时任务回合（`schedule`）；其它内部注入不触发。
- 整理和日记合并为一轮，先整理再写日记；每天最多尝试一次。旧的两个 schedule 任务不再创建或催投，相关 `ensureTidyAlarm` / `ensureDiaryAlarm` / `nudge*` 代码和遗留任务已清理。
- 去掉 boot 里催整理/写日记的常驻提醒，避免绕过夜间选择器；自动草案和待处理草案状态保留。
- 新增 `test/nightly.test.mjs` 7 项；细节见 [docs/CHANGES-1.2.1-OB.md](docs/CHANGES-1.2.1-OB.md)。

**1.2.1-OA（2026-12-25）**

- 新增单一高层入口 `mem_call`：18 个记忆工具收拢为「找 / 写 / 整理 / 诊断」四组 `action`，支持 `help` 与 `advanced` 旧原语应急调用；工具描述 + schema 从约 5,280 字符降到约 1,320 字符（约 -75%）。
- 宿主提示文案（boot / alarm / diary / drafts / auto-interval）同步改为 `mem_call(...)` 调用示例。
- 新增 `toolMode` 配置：默认 `unified`，写 `legacy` 可回退旧 18 个独立工具；业务实现与存储格式未改。
- 新增 `test/unified-tools.test.mjs` 11 项回归；细节见 [docs/CHANGES-1.2.1-OA.md](docs/CHANGES-1.2.1-OA.md)。

**1.2.1（2026-12-14）**

- 不再限制宿主版本：`engines.dsh` 与三个 `@deepseek-ai/dsh-*` peer 从 `^0.2.2-rc.1` 改成 `*`，
  0.2.x 与 0.3.x 客户端都能装。`schemastery` 仍是 `^3.19.0`。
- 细节见 [docs/CHANGES-1.2.1.md](docs/CHANGES-1.2.1.md)。

历史变更（1.2.0 及更早）收在 [docs/CHANGES.md](docs/CHANGES.md)，逐版细节在 `docs/CHANGES-<版本>.md`。

## 开发与测试

```sh
node --test test/*.mjs                             # 27 个文件 / 199 项
node --test test/raw-pages.test.mjs                # 单个文件
node --test --test-name-pattern="boot" test/*.mjs  # 按用例名筛
node tools/eval.mjs                                # 检索尺子：100 正例 + 15 负例 + 10 跨页
```

> 生效要三个证据：进程启动时间晚于文件 mtime、`$DSH_HOME/fish-memory/loaded.txt` 已更新、一次真实调用通过。测试全绿只说明按理解在动，不说明事情对了。

## 仓库结构

```
index.js              入口薄壳（加载失败写 load-error.txt 再抛）
app.js                事件接线：注入、压缩钩子、回合收尾
lib/                  各项功能：boot、家规、原话页、整理、心情、唤醒、区间页…
lib/engine/           检索与拒答内核：纯函数 + CONTRACT.md + 方向测试
docs/                 设计、机制、逐版变更记录
locale/               zh / en 界面文案
tools/                eval.mjs 检索尺子、replay-survival.mjs 约束存活回放
test/                 27 个文件 / 199 项
install.sh|ps1        安装：真目录、时间戳备份
uninstall.sh|ps1      卸载
cordis.patch.yml      插件条目
```

## 许可

MIT。Copyright (c) 2026 GuyeQiuchen，见 [LICENSE](LICENSE)。

## 隐私

包里没有别人的记忆。装上去看到的一句兜底提示和几个工具，剩下的全由你本地的文件长出来。
