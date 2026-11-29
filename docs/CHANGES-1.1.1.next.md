# 1.1.1.next（2026-11-29）· 自动区间记忆

## 为什么

之前写页靠模型主动调 `mem_page`。模型不写，那个压缩区间就等于空的：原文还在，但记忆里没有入口。

这一版把触发权移到插件：压缩完成后，插件自己调一次模型，把这一段写成一条区间记忆。模型不再需要“记得写”。

## 做了什么

- 新增 `lib/auto-interval.js`。
- 监听宿主 `compaction/summary`（不认具体压缩引擎），取 `shadowedSeqs` 的原文。
- 插件调 `ctx.llm.stream`，输出 JSON：title / summary / facts / decisions / open。
- 校验：
  - 每条必须带本区间真实存在的 `seq`；
  - 给了 `quote` 的，摘句必须真在原文里；
  - 越界、无 seq、假摘句的条目直接丢；
  - 全部为空时写 stub，不让区间空白。
- 写页走 `Store.writeSystemPage`（`actor: system`），来源是 `seq a-b`：
  - 默认页：`journal/intervals/YYYY-MM-DD.md`；
  - 同一区间已写过就跳过，不重复调模型；
  - 不碰人工页、家规、结构文件，不走 `mem_page` 的 agent 校验。
- 失败兜底：模型服务不可用、无路由、超时、JSON 坏、没有可用条目，都写一条 stub。
- 新增 `mem_migrate` 工具：把 `migrateRecords` 暴露出来，补页里有节但没记录的 `legacy` 记录；默认 `dryRun: true`，显式 `false` 才写 sidecar。
- 加载时自动补记录：`apply()` 先 `ensureHome()`，再 `autoMigrate()`；`mem_audit` 发现 `missing > 0` 就自动补 `legacy`，干净库不写 sidecar。状态落 `.fish-memory/auto-migrate.json`。
- 默认打开；在 profile 的 `fish-memory` 配置里把 `autoInterval` 设为 `false` 可关掉。

## 和交接单的关系

没有关系。交接单机制继续冻结，这一版不注入上下文、不写交接单、不认 `kind: handover`，鲫鱼不改。

## 配置

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `autoInterval` | `true` | 总开关；关掉后不再多一次模型调用 |
| `autoIntervalPage` | `journal/intervals` | 区间页目录，按天一个文件 |
| `autoIntervalMaxChars` | `20000` | 喂给模型的原文上限 |
| `autoIntervalMaxOutputTokens` | `1200` | 模型输出上限 |
| `autoIntervalTimeoutMs` | `60000` | 单次调用超时 |
| `autoIntervalProvider` / `autoIntervalModel` | 空 | 空则用当前会话路由；两个都填才生效 |

## 验证

`node --test test/*.mjs`：127 项通过，0 失败（新增 6 项区间记忆 + 2 项 `mem_migrate` + 3 项加载自动迁移）。
