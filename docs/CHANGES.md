# 历史变更

当前版本见 [../README.md](../README.md) 的「变更」一节。这里收 1.2.0 及更早的条目，逐版细节在 `CHANGES-<版本>.md`。

- **1.2.0（2026-12-11）**：约束丢失告警改走待核清单，boot 不再每轮注入 `⚠`；新增默认注入的铁律「说时间前先看钟，再算时间差」，`hardRules: false` 可关；检索命中返回「那一节」而非命中行；原话节摘录改为节首语；整理草案 C 段改称「需模型判断」；唤醒与叫醒的措辞从「必须做」改成「可以不做」。测试 185 项。细节见 `docs/CHANGES-1.2.0.md`。
- **1.1.9（2026-12-03）**：记忆页和 log 的每一节标题改为 `YYYY-MM-DD HH:mm:ss`，不再只写日期；旧页的日期节仍然可读。测试 159 项。细节见 `docs/CHANGES-1.1.9.md`。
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
- **0.5.7（2026-11-22）**：自动提示默认关闭（`autoHint: false`）。线上度量是「自动提示 15 次、0 次真去读」，注入了没人用，等于噪声；要试就把它设 `true`。提示相关代码都保留，配置打开就回来。新增 `test/autohintoff.mjs`。
- **0.5.6（2026-11-22）**：`mem_status` 的「最近」改回取最后一条。0.5.2 退回时把 `log[0]` 一并带回来了，拿到的是倒数第二条——写完一条立刻核对会以为没写进去，然后重复写。新增 `test/status.mjs` 钉住。其余与 0.5.5 相同。
- **0.5.5（2026-11-22）**：取回自带，不依赖压缩插件。新增 `mem_seq(from,to,session)`，直接读宿主会话日志按 seq 区间取原文（zstd/jsonl 都认）；记忆页写 `source` 含 seq 时自动补上会话 id（seq 是会话内编号，不带会话会指到别的对话）；提示行改为「页 + seq + 会话」并指向 `mem_seq`。这样压缩引擎换 basic / vcc / 不压缩，取回仍然可用。
- **0.5.4（2026-11-22）**：自动提示改成「页指针 + seq」。原来命中就贴一段正文，可鲫鱼的检查点里每个块已经带 `[块 seq a-b]` 和「原文按 seq 取回」——同一件事两套坐标，模型还得猜信哪边。现在只回答「哪一页记过这件事」，原文走 `jiyu_recall`；页里没有 seq 才退回 `mem_recall`。压缩后仍会重给一次（那段历史被折掉了）；同一页同一 seq 不重复。判断门槛和 0.5.2 一致，没有动检索逻辑。
- **0.5.2（2026-11-22）**：审计后修一批真问题——索引死链在「目录读不到」时会误删（改为扫不全只补不删，并留 `index.md.bak`）；索引按 salience 排序方向反了；boot 的「最近」取成倒数第二条；`pendingHint` 未初始化导致空转计数；约束核对读 `session.events`（宿主没这个属性）改为 `snapshotEvents()`；`inject` 去掉硬依赖 `schedule`，没装 schedule 的 profile 也能加载；`mem_page` 拒绝写 index/log/SOUL 等结构文件；`schedule.run` 只认 id（改正文要先 `edit`）、返回值要检查；`install.ps1` 与 `install.sh` 对齐（不再重复插条目、没有 patch 文件也能装）；冒烟测试改用临时目录，不再写真实记忆根。
- **0.5.1（2026-11-22）**：移除引擎健康检查（按模块化回退）；`install.sh` 不再往 `cordis.patch.yml` 插条目（条目由 bundle 提供，重复插入会造成同名 id）；打包补齐 `lib/`、`test/`、`install.sh`、`uninstall.sh`。
- **0.5.0**：时态声明、来源标记 `origin`、召回度量、压缩线联动、日记、去重、旧页提醒。
- **0.4.1**：初版。
