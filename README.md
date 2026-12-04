# dsh-jiyiti-memory

> English: Compact long-term memory for DeepSeek Harness. One small boot block, separately budgeted house rules and recent growth, and on-demand recall tools; memory pages stay on disk and are never injected wholesale.

给 DeepSeek Harness 的一条会记事的鱼：新开一个对话，它不用从零认识你。

## 它解决什么

新开一个对话，AI 就失忆了。不是它笨，是它每次只记得眼前这一小段。

这个插件给 AI 配一个记事本，放在你自己电脑的 `$DSH_HOME/memory`（通常是 `~/.dsh/memory`）里，记着你的习惯、你定的规矩、最近在忙什么。每次开口前翻一页看看，换个新会话也能接上话。

跟别的记忆插件比，它最大的好处是省：老办法一次塞八九千字，聊十几轮就占掉 AI 四成脑子；它只塞一千字左右，其余留在硬盘上，要用时再去翻。

## 评测：Ornn8 中文长对话记忆题库 714 题

```text
628 / 714 = 88.0%
纯关键词检索：没有向量、没有 embedding、没有向量库
```

2026-12-05 用 [Ornn8/chat-memory-benchmark](https://github.com/Ornn8/chat-memory-benchmark) 的 714 题公开题库跑了一次完整评测。

![成绩卡](docs/images/ornn8-714-scorecard.png)

分项最强的是「助手自己说过的话、时间约定、纠错、资料不足」这几类（96%–100%），最弱的是「用户的基本信息、职业、偏好」（54%–77%）——后者正是同义改写（问「全名」而原文写「我叫沈知夏」），关键字桥不过去。

这轮是 **A 口径**：答题端只拿到本插件检索出来的材料（bm25，6 页 / 1600 字；`pickedLines` 由默认 2 调到 6，其余默认），没有角色卡、没有日期桶、没有为该题库定制的提示。判分为作者自测、未经第三方复核。

失败 86 题里 62 题是「答没记录、原文其实有」——检索没召回，不是编造。

完整数据、口径、失分归因与复现步骤见 [docs/benchmark-ornn8-714.md](docs/benchmark-ornn8-714.md)。

## 装上之后，你会先收到两样东西

这个包不是空壳，它带了一副示例人设和一个主动唤醒机制。两样都可以关，但你在装之前该知道。

**默认人设**：开机块最前面那几行——名字、怎么称呼你、说话风格——是示例，写死在插件里。它能用，但不是你挑的。装上后 AI 会读到自己有一副性格，可能会照它说话。

**主动唤醒**：插件按时间给「主动做事」攒分，够了会在对话安静下来时叫醒 AI 一轮，让它自己挑一件事做。也就是说，你不说话的时候，它也可能自己起来。

插件会在新记忆库里留一封 `identity/welcome.md`，把这些写给 AI 看，让 AI 先问你这两样要不要留。别等它问——你直接说也行。

关掉的办法：人设改 `SOUL.md` 和 `identity/house-rules.md`；主动唤醒把配置里的 `alarm` 设成 `false`。

## 怎么用

装好之后什么都不用配。第一次跑，AI 的背景里会多一行提示：「家规：还没有，主人纠正你时记一条」。它不一定会主动跟你说这句，但你说过的规矩，它会默默记下。

你纠正它一次，比如「以后别在句尾加后缀」，它就把这条写进家规；原话进修正记录，短句进每轮注入区。下次开新会话，这条规矩已经在里面了。

家规有自己的一份字数预算，不会跟人格抢位置。装的人自己长自己的内容，这个包本身是空的。

## 怎么装

### npm（推荐）

```sh
dsh plugin --profile web add dsh-jiyiti-memory
```

npm 上的版本是 `1.1.8`，对应本地源码。装完重启 DSH。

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

`off` 关闭；`shadow` 只计算不落页；`on` 才写（默认）。页面是原文源，SQLite（`node:sqlite` + FTS5）只是可重建索引；检索统一走 `mem_recall`：知识页 BM25 + 原话节 FTS5，RRF 融合后返回带 `knowledge / raw` 标签的结果。原话默认只查当前会话；要跨会话看分支/其他窗口，传 `sessions: all`。详细边界见 [docs/RAW-PAGES.md](docs/RAW-PAGES.md) 和 [docs/HYBRID-SEARCH.md](docs/HYBRID-SEARCH.md)。

## 跟压缩插件怎么配合

对话长了要压缩，压缩会把旧聊天变成一段摘要。你交代过的硬话——「别动那个文件」「以后先查再答」——很可能就跟着被压掉了，而 AI 自己不会察觉。

这个插件在压缩后回头核对：被压掉的那段里你说过的要求，摘要里还剩几条。少了的，下一轮开头直接摆在它眼前，写明「这几条可能没保住，先确认再干活」。同一条警告反复出现时，会在后面标次数，不重复刷屏。

别的记忆插件一般只做前半截，把东西塞进去；压完还有人回头核对一句，是它和压缩插件搭档的那半边。

## 它能做什么

- 每轮注入一页短文：你是谁、它的名字、你的规矩、记忆索引（9 个专题 + 1 篇最新日记）、最近一条日志
- 你说一句规矩，它自己记下，不用重开对话；家规注入区和修正记录表由 `rule_add` 一起写
- 需要旧事时按关键词翻页，不把整库都塞进上下文
- 压缩之后核对约束有没有被压丢，丢了在下一轮开头报警
- 记录层是记忆根下的 `.memory/records.jsonl`；记忆根为 `~/.memory` 时实际在 `~/.memory/.memory/records.jsonl`
- 整理有草案时，boot 里会多一行「草案 N 份待处理」，用 `mem_drafts` 取；引擎只摆材料（变更表 / 同题簇 / 冲突），写回仍由 AI 或你决定

## 它做不到什么

- 不联网，所有内容只在你本机
- 不做语义搜索，关键词匹配；中文按二字组切，**同义词桥不过去**（「极限」对不上页里的「尽头」）
- 不替你整理记忆，写什么、写多细，还是靠你和它
- 同时开两个会话往里写会打架，它没有锁

## 来源

这个包不是从零开始的。

磁盘上那套结构——`SOUL.md`、`MEMORY.md`、`BOOTSTRAP.md`、`index.md`、`log.md` 和分类目录——来自 [dsh-plugin-memory](https://github.com/LittleBlackTong/dsh-plugin-memory)（MIT，作者 LittleBlackTong）。它先把「记忆库该长什么样」立了下来。

这里把实现重写了：开机注入层、家规独立预算、压缩后核对、心情、整理提醒、取原料、自动补索引、主动唤醒，都是新代码。除了沿用那套文件约定，没有逐字搬过来的文件。

两边的差别在注入量：上游每轮把整套协议和索引注入进去，聊十几轮就吃掉四成上下文；这里只注入决策要用的那一小段，其余留在硬盘上按需翻。

## 变更

- **1.1.8（2026-12-03）**：原话页进整理引擎——整理草案新增 D 段，当前会话的原话按日期 + turn 归组，作为 `rawDrafts` 原料；工作单不再把原话页算成未进索引。测试 156 项。细节见 `docs/CHANGES-1.1.8.md`。
- **1.1.7（2026-12-02）**：检索按会话区分——原话默认只查当前会话，知识页按记录里的 `session` 过滤，结果带会话标签；`sessions: all` 才跨会话。测试 153 项。细节见 `docs/CHANGES-1.1.7.md`。
- **1.1.5（2026-12-02）**：新增原话页（默认 on）：只写 user / assistant 正文，按轮分节，4,500/6,000/20 轮跨回合缓冲，单轮超长拆子节不截断；SQLite + FTS5 节级索引，中文二元组；`mem_recall` 改为唯一混合检索入口（知识页 BM25 + 原话节 FTS5，RRF 0.5/0.5），`raw_search` 撤掉，`raw_rebuild` 只维护。原话页不进记忆索引、不混 BM25；子会话不写。测试 151 项。细节见 `docs/CHANGES-1.1.5.md` 与 `docs/HYBRID-SEARCH.md`。
- **1.1.4（2026-12-02）**：区间页从只看尾部改为整段 10 段覆盖，前中后各留代表；漏段逐段补漏，页尾写「覆盖 X/Y 段；未覆盖 seq …」，去掉「输入过长」免责；区间输入按 user/assistant/tool 配额并在时间上均匀取样。测试 141 项通过。细节见 `docs/CHANGES-1.1.4.md`。
- **1.1.3.next（2026-11-30）**：修区间页自动写页的模型路由——压缩事件里的 `provider/model` 是压缩引擎（`dsh-fish-jiyu/jiyu-v1`），不是聊天模型；现在优先用 `session.requestHeader()` 的当前会话路由，只有没有路由时才退到事件，并排除压缩引擎。另把 `finish.reason` 对象规范成 `kind` 字符串，诊断里不再出现 `[object Object]`。细节见 `docs/CHANGES-1.1.3.next.md`。
- **1.1.2.next（2026-11-30）**：修区间页自动写页——输出预算 1200→2400，prompt 收紧；首次 JSON 坏/无可用条目时短输入重试一次；`finish=length` 明确写「截断」；失败原始输出落 `.memory/auto-interval-last.json`；旧 stub 同区间原地替换，进程首次压缩时还会扫一次历史 stub；另统一记录文件路径文档，并修 Node 26 下 load-entry 测试的 file URL。细节见 `docs/CHANGES-1.1.2.next.md`。
- **1.1.1.next（2026-11-29）**：自动区间记忆（可选）。压缩完成后插件主动调一次模型，把这段写成 `journal/intervals/` 下的区间页；条目必须带真实 seq，模型失败写 stub，同一区间不重复；新增 `mem_migrate` 补 `legacy` 记录（默认 dry-run），并在加载时自动补 `missing`。默认打开，`autoInterval: false` 可关；不碰交接单、不改鲫鱼。细节见 `docs/CHANGES-1.1.1.next.md`。
- **1.1.0.next（2026-11-29）**：记忆内核验收版。seq 来源做存在性 + 摘句核对；记录层加 lifecycle 审计、`mem_conflicts` 重叠候选；P3 记录级 `scope`、P4 `lib/storage.js` 页面存储适配；旧 0.8.x 状态行清理。细节见 `docs/CHANGES-1.1.0.next.md`。
- **0.7.10（2026-11-29）**：召回按节剔除失效内容。`searchHits` 在排序前去掉 archived/superseded/expired/validTo 到期的节，同页有效节不再被连坐；BM25 不变。细节见 `docs/CHANGES-0.7.10.md`。
- **0.7.9（2026-11-29）**：加 sidecar 记录层——每个 `## [日期]` 节有稳定 id、来源、状态、有效期；支持 `supersede/archive/expire`、`mem_records`、`mem_audit`；BM25 不变，整页失效默认跳过。旧页补 100 条内容页 legacy 记录，结构页不进入；正文不动。细节见 `docs/CHANGES-0.7.9.md`。
- **0.7.8（2026-11-29）**：写页来源重做。模型写页必须给 seq/file/tool/journal，不再接受「无 seq」；事实页拒绝 inferred；系统写页自动补来源。不再做 0.8.x 的状态机、积压提示。细节见 `docs/CHANGES-0.7.8.md`。
- **0.7.7（2026-11-28）**：修 `personaLine()` 对旧 SOUL 写法（`- **我的名字**：`）的兼容，boot 里名字/称呼不再消失。细节见 `docs/CHANGES-0.7.7.md`。
- **0.7.6（2026-11-28）**：整理草案改为**到期自动生成**（boot 里 `autoConsolidate`），模型不再需要先调 `mem_consolidate`；模型只负责决定合并/折指针/丢弃。`autoConsolidate: false` 可退回旧流程。细节见 `docs/CHANGES-0.7.6.md`。
- **0.7.5（2026-11-28）**：引擎转正：`searchMode` / `answerMode` 默认 bm25 / strict；legacy 只在引擎抛错时自动兜底并告警（boot、mem_recall、`mem_status`、`.engine-fallback.log`）。细节见 `docs/CHANGES-0.7.5.md`。
- **0.7.4（2026-11-28）**：包改名 `dsh-jiyiti-memory`；封包不再携带个人评测集（`tools/eval-*.json`），`tools/` 只发脚本。细节见 `docs/CHANGES-0.7.4.md`。
- **0.7.3（2026-11-28）**：约束存活核对的切词统一到引擎，删掉重复实现；加「行内不够就看整段」的回退；压缩钩子自动保存回放样本，以后改判定用真实样本回归。细节见 `docs/CHANGES-0.7.3.md`。
- **0.7.2（2026-11-28）**：约束判定去掉「差别 / 别人 / 分别」这类假警报，「不要害怕」不算约束；核对并清掉 5 条误报，补第 14 条家规。细节见 `docs/CHANGES-0.7.2.md`。
- **0.7.1（2026-11-28）**：审查修复。`rule_add` 与自动提示的两处缺 import、草案同日撞名与并发覆盖、索引路径含空格导致的重复登记、boot 超预算时丢人格家规、`personaLine` 认不出「名字：」——全部修掉并补了回归测试；`boundary` 测试扩到 `app.js`，`app.js` 909 → 562 行。细节见 `docs/CHANGES-0.7.1.md`。
- **0.7.0（2026-11-28）**：引擎化。检索与拒答搬进 `lib/engine/`（纯函数 + `CONTRACT.md` + 方向测试），
  统一尺子 `tools/eval.mjs`：bm25 正例 @1 **72%**（legacy 42%）、拒答 strict **93%**（legacy 87%）、跨页 90%；
  另加 `searchMode` / `answerMode` 两个开关，默认仍走 legacy。`index.js` 1,931 → **898 行**、入口改成 1.6KB 薄壳
  （加载失败写 `load-error.txt` 再抛）。新增整理通道：引擎出 A 变更表 / B 同题簇 / C 冲突，草案落 `.drafts/`，
  boot 只报一行，`mem_drafts` 取用并打点。boot 1,294 → **1,079 字**（「近况」行停用、索引改成 9 专题 + 1 日记）。
  新增 `install.sh --verify-only`。人格可改用 `personaMode: 'preset'`（默认 `inline`，搬家用）。细节见 `docs/CHANGES-0.7.0.md`。
- **0.5.7（2026-11-22）**：自动提示默认关闭（`autoHint: false`）。线上度量是「自动提示 15 次、0 次真去读」，注入了没人用，等于噪声；要试就把它设 `true`。提示相关代码都保留，配置打开就回来。新增 `test/autohintoff.mjs`。
- **0.5.6（2026-11-22）**：`mem_status` 的「最近」改回取最后一条。0.5.2 退回时把 `log[0]` 一并带回来了，拿到的是倒数第二条——写完一条立刻核对会以为没写进去，然后重复写。新增 `test/status.mjs` 钉住。其余与 0.5.5 相同。
- **0.5.5（2026-11-22）**：取回自带，不依赖压缩插件。新增 `mem_seq(from,to,session)`，直接读宿主会话日志按 seq 区间取原文（zstd/jsonl 都认）；记忆页写 `source` 含 seq 时自动补上会话 id（seq 是会话内编号，不带会话会指到别的对话）；提示行改为「页 + seq + 会话」并指向 `mem_seq`。这样压缩引擎换 basic / vcc / 不压缩，取回仍然可用。
- **0.5.4（2026-11-22）**：自动提示改成「页指针 + seq」。原来命中就贴一段正文，可鲫鱼的检查点里每个块已经带 `[块 seq a-b]` 和「原文按 seq 取回」——同一件事两套坐标，模型还得猜信哪边。现在只回答「哪一页记过这件事」，原文走 `jiyu_recall`；页里没有 seq 才退回 `mem_recall`。压缩后仍会重给一次（那段历史被折掉了）；同一页同一 seq 不重复。判断门槛和 0.5.2 一致，没有动检索逻辑。
- **0.5.2（2026-11-22）**：审计后修一批真问题——索引死链在「目录读不到」时会误删（改为扫不全只补不删，并留 `index.md.bak`）；索引按 salience 排序方向反了；boot 的「最近」取成倒数第二条；`pendingHint` 未初始化导致空转计数；约束核对读 `session.events`（宿主没这个属性）改为 `snapshotEvents()`；`inject` 去掉硬依赖 `schedule`，没装 schedule 的 profile 也能加载；`mem_page` 拒绝写 index/log/SOUL 等结构文件；`schedule.run` 只认 id（改正文要先 `edit`）、返回值要检查；`install.ps1` 与 `install.sh` 对齐（不再重复插条目、没有 patch 文件也能装）；冒烟测试改用临时目录，不再写真实记忆根。
- **0.5.1（2026-11-22）**：移除引擎健康检查（按模块化回退）；`install.sh` 不再往 `cordis.patch.yml` 插条目（条目由 bundle 提供，重复插入会造成同名 id）；打包补齐 `lib/`、`test/`、`install.sh`、`uninstall.sh`。
- **0.5.0**：时态声明、来源标记 `origin`、召回度量、压缩线联动、日记、去重、旧页提醒。
- **0.4.1**：初版。

## 隐私

包里没有别人的记忆。装上去看到的一句兜底提示和几个工具，剩下的全由你本地的文件长出来。