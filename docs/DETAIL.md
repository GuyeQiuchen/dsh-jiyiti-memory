# 肥鱼记忆体（精简版）

给「大肥鱼」人格的紧凑长期记忆：会话启动只注入一小段（默认 ≤ 1400 字符），细节按需检索，写回走工具；另有一个可选的自动区间写页。

## 为什么

旧记忆插件每轮注入 SOUL + MEMORY 协议 + 完整 index + 日志，实测一次 8–9KB，十几轮就吃掉四成上下文。本插件只保留**决策必需的信号**：

- 人格一句话（名字、称呼、语气）
- 家规一份（`rulesPage` 里 `<!-- rules:start -->` 与 `<!-- rules:end -->` 之间，独立预算）
- 索引里 salience 最高的几页（标题 + 一句摘要）
- 最近 1–2 条动态
- 一句提示：细节用 `mem_recall`
- 一条铁律吗？不在这里——铁律（`hardRules`，默认开）在家规之后单独一行，不占家规预算

家规单独走一块预算，是为了让口癖纠正不用去挤人格行那 320 字符：改字只改 `house-rules.md`，预算只在配置里调。

## 工具

**写页必须带坐标**：`mem_page` 的 `source` 必填，只认 `seq 123-456`、`file path:line`、`tool name @ time`、`journal YYYY-MM-DD`；不再接受「无 seq」或自由文本。事实页不接受 `inferred`，推断只能写 `projects/` 判断节或 `journal/` 日记。

`seq` 来源会到当前会话日志核对：区间里必须真有事件；可选的 `quote`（≤300 字）还要真出现在该区间原文里。没有会话 id、日志读不到、区间过大时只记 `warning`，不阻塞写页。

| 工具 | 作用 |
| --- | --- |
| `mem_recall` | 按关键词检索记忆库，只返回命中的页与行（有上限） |
| `mem_log` | 往 `log.md` 追加一条带日期的记录 |
| `mem_page` | 往某个页面末尾追加补充（自动建页）；`source` 必须是 seq/file/tool/journal 坐标 |
| `mem_status` | 看 boot 字符数、页面数、记录数、索引条数、最近一条 |
| `mem_records` | 只读：按页/状态查看结构化记录 |
| `mem_lifecycle` | 改记录状态：`supersede` / `archive` / `expire`（只改 sidecar，不改正文） |
| `mem_audit` | 只读：检查记录层与页面的 missing/orphan/duplicate/invalid，以及 expiredActive/dangling 生命周期问题 |
| `mem_migrate` | 修复记录层：给页里有节但没记录的节补 `legacy` 记录，清掉非内容页旧记录；默认 `dryRun: true`，显式 `false` 才落盘 |
| `mem_conflicts` | 只读：找内容高度重叠的节（重复/冲突候选），不判语义矛盾 |

加载时还会自动做一次同样的修复：`apply()` 在 `ensureHome()` 后调用 `autoMigrate()`；只有 `mem_audit` 报 `missing > 0` 才补，干净库不写 sidecar。结果落 `.fish-memory/auto-migrate.json`。 `mem_status` 会带最近一次 `autoMigrate` 结果（没跑过是 `null`）。

**记录文件路径**：实际位置是**记忆根下的 `.memory/records.jsonl`**，不是用户主目录下的 `.memory/records.jsonl`。记忆根为 `~/.memory` 时，完整路径是 `~/.memory/.memory/records.jsonl`；备份、迁移、排查看文件都按这个口径。代码见 `lib/records.js` 的 `recordsPath()`，本次只统一文档，不改已有库路径。
| `rule_add` | 往家规注入区追加一条规矩（`short` 短语进注入区，`raw` 原话进修正记录表），超预算返回 `over_budget` |
| `rule_status` | 看家规注入区占了多少字符、还剩多少、是否被截断 |

召回按节剔除：`archived` / `superseded` / `expired` / `validTo` 到期的节不参与 BM25 和挑选，同页其他有效节照常召回。

**作用域（P3）**：记录带 `scope`（默认 `user:default`），写页可用 `scope` 指定；召回默认只看当前 `config.scope`，`mem_recall`/`mem_conflicts` 传 `scope: 'all'` 可跨作用域。只做记录级过滤，不做目录隔离或权限。

**存储适配（P4）**：页面读写走 `lib/storage.js` 的 Markdown 适配器，`Store` 可注入其它适配器；SQLite 只留 `createStorage` 入口，尚未实现。

## 自动区间记忆（可选）

`autoInterval: true` 时，每次收到宿主 `compaction/summary`，插件会：

1. 按 `shadowedSeqs` 从会话日志读原文（主人原话优先，其次助手正文，最后工具结果）；
2. 调一次 `ctx.llm.stream`，要求输出带 seq 的 JSON；输出预算默认 2400，首次 JSON 坏/没有可用条目时用更短输入重试一次；
3. 校验 seq 存在、摘句真在原文里，越界条目丢掉；
4. 用 `Store.writeSystemPage` 写 `journal/intervals/YYYY-MM-DD.md`，记录 `actor: system`、来源 `seq a-b`；
5. 模型失败写 stub；同一区间已写过就跳过，旧 stub 会用模型结果替换，不重复留节；进程第一次压缩事件时先扫一次历史 stub。失败原始输出留在 `.memory/auto-interval-last.json`，下一次能看见是截断、空回复还是格式坏。

它只写区间页，不碰人工页、家规、结构文件，也不注入上下文。交接单机制与此无关，仍冻结。

## 配置（`cordis.patch.yml`）

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `memoryRoot` | 空（解析成 `$DSH_HOME/memory`，通常是 `~/.dsh/memory`） | 记忆库目录；与旧插件共用同一套 markdown 即可 |
| `scope` | `user:default` | 当前记忆作用域；写页不填落这里，召回默认只看这里；`all` 只在工具参数里用 |
| `storage` | `markdown` | 页面存储适配器；当前只实现 markdown，其它值会报错 |
| `bootMaxChars` | 1400 | boot 块上限 |
| `recallMaxChars` | 1600 | 单次检索返回上限 |
| `maxRecallResults` | 6 | 最多返回几个页面 |
| `maxIndexLines` | 10 | 索引最多带几条（按 salience 从高到低） |
| `maxLogEntries` | 2 | boot 里读几条 log，实际只念最新一条 |
| `growthPage` | `identity/growth.md` | 「近况」页；不存在就不注入 |
| `maxGrowthChars` | 220 | 近况注入上限（独立预算） |
| `rulesPage` | `identity/house-rules.md` | 家规页；取 `<!-- rules:start/end -->` 之间的内容注入，独立预算 |
| `maxRulesChars` | 500 | 家规注入区上限；挤不下时先调大这个再压缩条目 |
| `maxRuleChars` | 22 | `rule_add` 单条 `short` 短语的长度上限 |
| `hardRules` | true | 铁律默认注入（「说时间前先看钟，再算时间差」）；置 false 是紧急回滚开关，不占家规预算 |
| `rulesHint` | true | 家规为空时，boot 里注入一句「用 rule_add 记一条」的提示；置 false 关掉 |
| `alarm` | true | 定时叫醒 / 整理轮的总开关。置 false 后不再给会话挂任务、也不跑「分数够了才叫」的轮询；已建的任务要自己删 |
| `hintMaxChars` | 400 | 自动预取最多占多少字 |
| `diary` | true | 写日记提醒与 `mem_diary` 的总开关 |
| `diaryHours` | 24 | 多久没写就提醒一次 |
| `tidyHours` | 24 | 多久没整理就提醒一次 |
| `autoConsolidate` | true | 到期自动生成 A/B/C 草案；false 退回模型手动调 `mem_consolidate` |
| `autoInterval` | true | 压缩后插件主动调模型写区间页；关掉后不再多一次模型调用 |
| `autoIntervalPage` | `journal/intervals` | 区间页目录，按天一个文件 |
| `autoIntervalMaxChars` | 20000 | 喂给模型的原文上限 |
| `autoIntervalMaxOutputTokens` | 2400 | 模型输出上限；太小会把 JSON 截断 |
| `autoIntervalTimeoutMs` | 60000 | 单次模型调用超时 |
| `autoIntervalProvider` / `autoIntervalModel` | 空 | 空则用 `session.requestHeader()` 的当前会话路由；两个都填才生效。压缩事件里的 `provider/model` 是压缩引擎标识，不是聊天模型，不能拿来调模型 |
| `moodTtlHours` | 8 | 心情行的有效期 |
| `oldPage` | true | 旧页轮转指针的开关 |
| `oldPageDays` | 7 | 多少天没被碰过才算「旧页」 |
| `warnMaxAgeMs` | 7200000 | 只剩 `lossWarning()` 在用；boot 已不再注入该警告（2026-12-11 起），待核清单本身不设过期 |

## 叫醒与整理轮（可关）

插件给每个有过动静的会话挂两条宿主任务，标题是「叫醒自己找事做」和「整理一轮记忆」。任务本身只是投递通道，间隔写的是**一年**——真正的触发在插件里：每 3 分钟读一次分数，攒到线才让它投递一轮；被叫起来后做没做事会再扣分，混过去下次等更久。

不想要这套就把 `alarm` 置 false：不再建任务、不再轮询，boot / 回忆 / 写回都不受影响。已经建好的任务不会自己消失，要去排程里手动删。

## 家规（主动记录）

- 家规**不是**插件内置内容，插件只负责一处读写：`rulesPage`（默认 `identity/house-rules.md`）。换人格、换主人，改文件就行，不用碰代码。
- 空库首装时，boot 会出现一句「家规：还没有。主人纠正你的说法时，用 rule_add 记一条」。AI 看到这句就知道该主动记，而不是等主人让它记。
- `rule_add` 首次调用会自己建页（带 frontmatter、rules 标记、修正记录表头），所以新用户零配置就能开始积累口癖。
- 写入时自动同步两处：注入区放 `short` 短语（压缩过、每轮进上下文），修正记录表放 `raw` 原话（留档、不注入）。
- 超预算返回 `over_budget` 并给 `wouldBe` / `headroom`，让 AI 先合并旧条目或调大 `maxRulesChars`，而不是悄悄截断。


## 与旧插件共存

两个插件都注入 runtime context 会叠加。切换时先启用本插件、确认生效，再停用旧插件；要回退就反过来。文件格式不变，随时可切。

## 限制

- 检索是关键词子串匹配（中文不分词），多词用空格分隔更准。
- 追加写入不做冲突检测，别同时开两个会写记忆的会话。
- 压缩本身仍由压缩插件（鲫鱼 / basic / vcc 等）负责；本版只消费 `compaction/summary`，可选地写区间页。
- `autoInterval` 打开后，被压区间的原文会发给当前 provider/model；介意隐私就保持关闭。
## 约束存活核对（0.3.3）

压缩之后核对「必须活着」那一页和被打捞历史里的硬约束还在不在。挂在宿主的 `compaction/summary` 事件上，不认具体压缩引擎；丢了就写 `.fish-memory/compaction-loss.json`，同时记一条 log。

**2026-12-11 起，boot 不再注入这行 ⚠。** 原因：判丢只能靠否定词猜，14 条同名记录里真硬约束只有 3 条，假阳性约六成，每轮念一遍等于教人无视它。现在记录照旧，由 `survival.lossPending()` 原样交给整理工作单（`mem_consolidate` 的 `pendingChecks`），判断权交给模型。

配置：`mustKeepPage`（默认 `identity/must-keep.md`）、`survivalCoverage`（默认 0.6）、`keywordCoverage`（默认 0.5）、`maxWarnChars`（默认 180）。家规不参与核对——它在 system 每轮重发，压不掉。

### 投影式引擎下怎么核（0.5.0）

有的引擎（鲥鱼）远段只留关键词，整句原话不在摘要里；拿整句去比必然判丢。所以核对分两步：

1. 先在摘要里找覆盖这条约束 seq 的那一行投影（`seq a-b` 标记，区间最小的优先）；
2. 找到就按那一行的**关键词覆盖**核（`keywordCoverage`），找不到才退回整句切片比对（`survivalCoverage`）。

这样「约束所在的块被压成关键词」不会被误报成丢失，而关键词行真的没覆盖到主题词时，仍会照常报。测试：`test/survival.test.mjs`。

## 心情模块（可删，2026-11-18）

自包含的一块：`lib/mood.js` 加两处挂载点。它不声称「感受」，做的是把一段自己写下的状态带进下一轮，并给出对应的说法尺度，让心情真的改变输出，而不是只在设置页里给别人看。

- 存储：`<记忆根>/.fish-memory/mood.json`，五档 0 低落 … 4 很好；
- 注入：boot 里一行「心情：不错，3 小时前自己记的。说话尺度：可以松一点，多开句玩笑」；
- 写入：工具 `mood_set(level, note?)`，只在真想留下这个状态时调；
- 过期：默认 8 小时（`moodTtlHours`），隔夜的情绪不带过去。

**删除方式（三步，删完就是没装过）**：删 `lib/mood.js` 与 `test/mood.mjs`；删 `index.js` 顶部那行 import 和 `bootTextSync` 里那段 `try { moodLine … }`；删 `apply()` 末尾那个 `if (settings.mood !== false)` 块。删完 boot、家规、回忆、压缩核对一样不缺，`test/mood.mjs` 单独跑、不依赖别的测试。设 `mood: false` 只能停掉工具，boot 那一行仍会读文件；要彻底停就走上面三步。

## 取原料模块（可删，2026-11-18）

整理记忆最怕凭印象写。写日记、写整理页之前，先用 `mem_harvest` 把那一周主人真正打的字从会话日志里抽出来，再动笔——抽出来的是原话，不是事后转述的结论。

- 只读：不写任何记忆文件，整理仍由 `mem_log` / `mem_page` 决定；
- 范围：默认最近 24 小时，最多 300 条，最多读两个最近写过的会话日志；
- 过滤：只认 `source.kind === 'user'` 的消息，时间注入、运行时上下文、检查点都不算；
- 实现：`lib/harvest.js`（`findSessionLogs` / `pickUserLines` / `decompressLog` / `harvest`）。

两个实测出来的坑，改这块之前先读：

1. **会话日志是追加式多帧 zstd**。宿主里那份 zlib 只解第一帧，整份文件只出一行 session 头；本地 Node 26 每帧都解，所以在本地测不出问题。`decompressLog` 先整体解一次、再按帧魔数 `28 B5 2F FD` 切开逐帧解一次，取行数多的那份。
2. **`DSH_HOME` 不一定指到正在写的目录**。`findSessionLogs` 会扫 `DSH_HOME`、`homedir()/.dsh`、`USERPROFILE/.dsh`、`cwd/.dsh` 四个候选，按 mtime 合并；两个根扫到同一份副本时，`harvest` 按「时间 + 原文」去重。

**删除方式**：删 `lib/harvest.js` 与 `test/harvest.mjs`，删 `index.js` 顶部那行 import 和 `apply()` 里 `if (settings.harvest !== false)` 那块即可。

## 整理模块（可删，2026-11-18）

整理记忆的判断只能由模型做：哪两条是同一件事、哪条过时、哪句该并进哪页。所以这个模块不替它决定，只把要判断的材料一次摆齐。

`mem_consolidate(days?)` 返回一张工作单：这段时间的 log 条目、现有页面、没进索引的页、超过三十天没动的页，外加几句提示（比如「这段时间 log 有 N 条，先合并同类再写」）。配合 `mem_harvest` 就是一条完整链路：取原话 → 摆材料 → 判断 → 写回。

它不绑定日记。日记只是它的一种用法；谁装谁用自己的载体，不需要我这边那套目录和定时任务。

**删除方式**：删 `lib/consolidate.js` 与 `test/consolidate.mjs`，删 `index.js` 顶部那行 import 和 `apply()` 里 `if (settings.consolidate !== false)` 那块即可。

## 索引体检（可删，2026-11-18）

整理的正经宿主是索引，不是日记：索引准了，boot 里那几行和检索才可靠。这里只查三件事，只报不改——自动改会漂：

- **unindexed**：页面在硬盘上，索引里没有；
- **dead**：索引指向的页已经不在了；
- **duplicate**：同一页在索引里登记了两遍。

两个入口：`mem_page` 写完就地回落一句「某某还没进索引」；`mem_consolidate` 的工作单里带 `indexIssues`，并在提示里加一句「索引有 N 处对不上」。`index.md` 自身不算漏，自指不是问题。

实测（2026-11-18）：本机二十个页面查出四处未索引——近况、鲶鱼交接笔记、压缩记录、国外站点访问，补进 `index.md` 后复检为零。

**删除方式**：删 `lib/indexcheck.js` 与 `test/indexcheck.mjs`，删 `index.js` 顶部那行 import、`appendPage` 里那段 `pageHint`、`checkIndex()` 方法，以及 `mem_consolidate` 里合并 `issues` 的那几行即可。

## 整理提醒（可删，2026-11-18）

整理机制自己没有触发器——没人叫就不会整理。这里把「上次整理」记成一个时间点（`.fish-memory/tidy.json`），每轮算一次是否到期：

- 不到期：boot 里**一个字符都不加**；
- 到期（默认 24 小时，`tidyHours` 可改）：boot 先自动生成 A/B/C 草案并打点，只留下「整理草案 N 份待处理」一行；模型用 `mem_drafts` 取草案，决定合并/折指针/丢弃；
- **首次（`tidy.json` 不存在）**：换一句「【自动整理·首次】装好记忆体先做这一次：立索引、定页的边界」。装完第一轮就会看到，不用等人想起来；库是空的就只给这句，不摆材料；
- 自动生成草案成功、或 `mem_consolidate` 被调用，都会打点；下一次从那一刻起算 24 小时。生成失败不打点，下一轮重试。

它不自己开分支——插件没有派子代理的能力，也不该有。那一段是给模型的指令，派不派、什么时候派由模型定。这样既不用常驻定时器，也不依赖机器 24 小时开着：它只在「主人又来了」的那一刻检查。

**删除方式**：删 `lib/tidy.js` 与 `test/tidy.mjs`，删 `index.js` 顶部那行 import、boot 里 `try { tidyDue … tidyLine … }` 那一段、`workBrief()` 方法、`mem_consolidate` 里的 `markTidy` 调用即可。

## 主动唤醒（可删，2026-11-19）

没人派活的时候我不会自己找事做。这里给「闲了多久」记一个分（`.fish-memory/wake.json`）：

- 每 10 分钟 +1，满分 7；
- 干一轮短活（1–2 次工具调用）−2，长活（3 次以上）−3；这一轮结束时结算一次（不是每个工具扣一次）；
- 过 3：boot **最前面**顶一段「可以自己挑一件事做」（措辞明确「什么都不做也行」），位置只比主人这句话低；
- 过 5：在接下来一小时内随机挑一个时刻，到点再唤一次；
- 到 7：再多挑一个，两次都落在接下来一小时内。

只提示，不代做：具体挑哪件事由模型定。和整理提醒一样，它只在「主人又来了」的那一刻检查，不常驻定时器。

**删除方式**：删 `lib/wake.js` 与 `test/wake.mjs`，删 `index.js` 顶部那行 import、boot 里那段、`apply` 里两个事件钩子（`tool/call` 计数、`agent/inbox/inserted` 结算）即可。

## 自动提示（2026-11-18，2026-11-21 改过，可删）

旧记忆要自己想起来翻，这一层把「想不起来」补上一点：每轮拿主人刚说的那句话去检索，对得上才注入。

命中门槛：至少命中 2 个不同词、覆盖率 ≥30%，否则一个字都不出（自动注错比不注更糟）。

**2026-11-21 改了什么**（外部评估指出的三条，采纳）：

- **只给命中的行**，不再整段贴页。挑出含命中词的那几行，最多三行（页里有硬信息时五行），前面带页上的日期。整页贴进来噪音大、占 token，更糟的是模型容易把页里别的内容也当成证据。
- **措辞改成有时态的**：`以下是检索到的旧记录，回答前先核对，与当前说法冲突以当前为准`。少了这句，推断出来的东西和亲眼见过的长得一样，一旦推错就一直错下去。
- **同样的几行不再连着重贴**（`lastHintSig`）。签名里带上最近一次压缩的时间——那段被折掉了，就重新给一次。

热度仍然记（`lib/heat.js`，状态在 `.fish-memory/hits.json`），但只影响标注（`提过 N 次`／`常聊`），不再决定摊开多少行。

实现顺序：监听 `agent/inbox/inserted` 记下最后一句话 → boot 组装时 `queryHint()` 判命中、挑行、去重 → 拼进 `parts`。

**删除方式**：删 `queryHint` / `hitLines` / `headLines` / `rememberQuery` 四个方法、`lastQuery` 与 `lastHintSig` 字段、boot 里那段 `try`、apply 里那段监听，再删 `lib/heat.js` 与那一行 import。

实测（本机真实记忆库）：「风扇转速怎么调」第一次只给一行指针；换句话再提，带出正文并标「提过 2 次」；第三次标 3 次；第六次起摊到后面几行。

已知局限：两页都相关时（比如「鲶鱼是谁」同时命中交接笔记和鲶鱼记忆页）会退化成不提示或只给指针，因为拿不准该带哪一页；这条以后要靠更强的向量检索，字面匹配解决不了。

## 检索命中（2026-11-18）

以前的检索是拿整句去正文里找：查询按空格切词，中文没有空格，于是「风扇为什么老是转」被当成一个整词，几乎不可能命中。这是「搜不到」的根，不是模型的问题。

现在中文段切两字组合、拉丁和数字段原样保留、常见虚词扔掉；命中按「命中的不同词种」计分，行数只做加成；`log.md` 永远排在最末——它最长，行数天然最多，但先翻专题页才省事。

实测（本机真实记忆库）：

| 查询 | 前两个命中 |
| --- | --- |
| 风扇为什么老是转 | ite-ec-fan-control、legion-fan-curve |
| 鲶鱼是谁 | catfish-handoff、identity/catfish |
| 压缩是怎么修的 | preferences、dsh-compression |
| 记忆插件怎么装 | catfish-handoff、house-rules |

已知还差：页标题和 tags 没有额外加权，所以「记忆插件怎么装」没能把 dsh-jiyiti-memory 顶上来；同义词仍然认不出（「一直响的东西」不等于「风扇」）。这两条要真解决得上向量，而向量在 llama.cpp 下排不对序，见压缩那边记的坑。

## 开机检查（可删，2026-11-18）

boot 里多一处体检：索引有页没登记、索引指向不存在的页、同一页登记两遍，任意一条成立就顶一行「⚠ 开机检查：索引 N 处对不上（未登记 x.md、…），动手写回前先补」。索引干净时**零字**，一个字都不多占。

这是「主动」的第一层：不靠人问、不靠日历，在开机那一刻就把问题摆出来。它只报不动手——补索引、合并页仍然由模型或主人拍板。

实测：全库二十页，体检 2 毫秒；连跑五次 boot 平均 5 毫秒一次（含缓存）。真实库当前零问题，所以那行不出现。

**删除方式**：删 `index.js` 里 boot 构造中 `开机检查` 那一段 `try` 即可，不牵连别的模块。

**顺手修的**：`Store` 的 config 现在合并 `DEFAULTS`。以前只传 `{}` 时 `clip(text, undefined)` 会把 boot 截成一个空壳，单测和外部调用都踩过这个坑。

## 来源标记（2026-11-18）

记忆体和会话日志本来是两套：页里写的字，回头要找原话就得靠关键词在几百万字里重搜，搜不准就断。`mem_log` / `mem_page` 现在多一个可选参数 `source`，写进去就落在条目尾巴上：

- log：`## [2026-11-18] note | 换了压缩引擎 · seq 13946-13981`
- 页面：`## [2026-11-18] 补充 · seq 200-260`

`souce` 超过 60 字会被截短，不给就不留尾巴（不会在标题后面挂个空的间隔点）。有它之后，从记忆页一眼看到编号，直接按 seq 翻回原话，不用再猜词。

插件拿不到"当前会话"（`inject` 里没有 sessions），所以编号仍要写的人自己填；这一层没有自动化，只有接口。

**来源分级（2026-11-21 加）**：`mem_page` 多一个可选参数 `origin`，新建页时在正文前写一行 `> 来源：…`：

| `origin` | 写成 | 什么时候用 |
| --- | --- | --- |
| `stated` | 主人亲口说的 | 他原话讲了这件事 |
| `observed` | 自己查证过的 | 自己读文件、跑命令看过 |
| `inferred` | 推断，未经核实 | 从别处推出来的，没人确认过 |

为什么不给旧页补：批量重判等于把所有旧记忆重写一遍，而且旧页里哪些是推断已经无从查证，硬标反而更假。所以只在新建页时写，旧页一律不动；同一页再追加也不重复标。

## 召回度量（2026-11-21 加，可整块删）

改召回之前，唯一的验收标准是"感觉好像不如以前"。这一层把感觉换成数：

- `recall` 调用几次、其中几次有结果；
- 自动提示给出几次、其中几次**真被读**（下一轮调召回读了那一页）、几次**没人碰**（整整一轮过去没动它）。

`mem_status` 的 `metrics` 字段报这一行，一次都没调过召回就是空串，不占地方。状态在 `.fish-memory/metrics.json`，坏了当空的，绝不让度量把召回弄挂。

读数注意：有些提示看完了不用查也知道，会被算成没人碰，所以空转数偏高是正常的，**看趋势不看绝对值**。

回退：删 `lib/metrics.js`、index.js 顶部那一行 import、`recall` 里两处 `bumpMetric` 和 `pendingHint` 两处、`status` 里那行 `metrics`。

## 压缩线（2026-11-21 加，可整块删）

压缩把原文折掉了，记忆体却不知道；两头各记各的，追溯要靠人找。

这一层只做一件事：去读压缩引擎留下的报告（`$DSH_HOME/fish-jiyu/last-report.json`），把「上次压掉了哪段 seq」翻成一行，紧跟在时态声明后面。

- **不互相调用**：引擎写自己的文件，这一层只读它。任一边改名或没装，最多是这行不出现，不会把对方拖垮；
- 只在压缩发生后 12 小时内提；再久就该去翻记忆页了；
- 报告里没有 seq 范围（老版本写的）就只报「上次压缩在什么时候」，不编区间；
- 引擎得先有 `seqFrom` / `seqTo` 字段（鲫鱼 0.4.2 起的报告里有）。

回退：删 `lib/compact.js`、`test/compact.mjs`、index.js 顶部那一行 import、boot 里那一段。

## 时态声明（2026-11-21 加）

开机块在近况、索引前面多一句：`下面这些是过去的记录，不是此刻的状态；和现在对不上，以现在为准`。

少了这句，推断出来的东西和亲眼见过的长得一样，一旦推错就一直错下去（真实案例：从主人问的问题推断出他的机型，写进画像，下一轮就当成背景读出来）。

位置讲究：后面的压缩线、近况、索引、旧页都是历史；它前面的家规和人格不是。删掉它不影响任何功能。

## 日记（2026-11-21 加，可整块删）

跟整理同构的第二条自动提醒，但目的不同：整理是把材料归位，日记是当天写下发生了什么、当时怎么想。

- `lib/diary.js`：状态文件 `.fish-memory/diary.json`（上次写完的时间）；到期判定 `diaryDue`（默认 24 小时，可配 `diaryHours`）；页名 `journal/YYYY-MM-DD.md`，一天一份、新的一天新一页。
- `lib/alarm.js`：`ensureDiaryAlarm` 给每个会话挂一条「写今天的日记」任务（和整理任务一样，一年一次兜底，靠代码触发）；`nudgeDiary` 在轮末检查，到期就投递，提示里现填当天页名。
- **整理没做完就不写**：`nudgeDiary` 先问 `tidyDue`，还是真就让路，等下一轮再查。不排延时队列——排了就可能在整理跨轮时插进来，写到还没归位的材料上。
- 打点工具 `mem_diary`：写完调它，`该写日记` 那行就消失。只打点，正文仍用 `mem_page` 落到 journal 页。
- 回退：删 `lib/diary.js`、`test/diary.mjs`、boot 里那一段、`mem_diary` 工具、alarm.js 里 `ensureDiaryAlarm` / `nudgeDiary` 两段、index.js 里两处调用。整理、心情、家规、回忆都不受影响。

## 旧页提醒（2026-11-21 加，可整块删）

页越存越多，开机块只塞得下十来条索引，越久远的东西越靠运气：除非当轮的话正好撞上关键词，否则想不起来去翻它。

这一层给旧页一个固定的位置：每轮挑一张「最久没被碰过」的页，顶一行指针。

- 挑谁：`lib/oldpage.js` 读 `lib/heat.js` 的 `last`（上次被召回或自动提示碰到的时间）；从没被碰过的拿文件修改时间兜底，免得新写的页一出来就上榜；
- 门槛 `oldPageDays`（默认 7 天），低于它不提；
- **只给指针不给正文**——要看细节仍然调 `mem_recall`；
- **轮转**：`.fish-memory/oldpage.json` 记上次顶过哪页，这次让开，所以不会同一页每轮冒头。只有一张够旧时，同一页两次提醒之间至少隔一天；
- **只收子目录里的页**：根目录那几个是元记忆（`SOUL.md` 人设、`MEMORY.md` 协议、`index.md` 目录、`log.md` 流水），不是「久没翻过的旧记忆」，不该上榜；
- 开关 `oldPage: false` 一行关掉。

为什么只给一条：开机块现在约 1300 字符、上限 1400，多顶几条就是把刚腾出来的注意力又塞回去。

实测（本机真实记忆库）：连续调用时在 `user/profile.md` 和 `decisions/llt-extension-over-fork.md` 之间交替，因为目前只有这两页够旧。

测试：`test/oldpage.mjs` 七条（新页不提、旧页提、轮转不重复、按热度表算、能关掉、指针落盘、只有一张时隔一天才再提）。

回退：删 `lib/oldpage.js`、`test/oldpage.mjs`、index.js 顶部那一行 import、boot 里那一段。

## 引擎健康检查（已移除，2026-11-22）

0.5.0 里有一块 `lib/health.js`：压缩引擎的报告文件超过 24 小时没更新，就在 boot 里报「压缩引擎可能没在跑」。

它误报了。引擎只在**压缩时**写报告，没到压缩点时本来就不该有新报告；按墙钟判断，等于把「正常」当成「故障」。改成按压力判断（上下文过压缩线的 98% 且报告仍旧）之后不再误报，但这类判断终究要依赖另一个插件的内部约定，边界不清。最后按模块化约定整块删除：

- 删 `lib/health.js`、`test/health.mjs`；
- 删 `index.js` 顶部 import、boot 里那一段、`engineReportPath` / `engineIdleHours` 两个配置键，以及为它加的压力探针；
- 代价：压缩引擎静默停掉时不会再有自动提示。要查就手动看 `~/.dsh/fish-jiyu/loaded.txt`、`jiyu_inspect`，或会话日志里的 `compaction/summary`。

## 安装脚本（2026-11-22 修）

原来的 `install.sh` 用 `/^- id: fish-memory/m` 判断条目是否存在，只匹配顶格行；profile 里的条目缩进在 `- insert:` 下面，匹配不到，于是每次都再插一份，配置里出现两个 `fish-memory`（DSH 对重复 id 会报冲突，最坏是插件静默不加载）。

现在脚本不再写 `insert`——条目由包自带的 bundle 提供；脚本只做三件事：拷包、加依赖、加 bundle 项，都是幂等的。验证：已有条目的 profile 跑两遍，patch 逐字节不变；全新 profile 跑一遍，dump 里只有一条。
