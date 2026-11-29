# 0.7.9（2026-11-29）· 记录层

## 为什么

0.7.8 已经把“写页必须带坐标”收紧了，但页还是最小单位：

- 一节一条结论，没法单独替换、过期、归档；
- 页面没有稳定 id，冲突只能靠人看；
- 旧页没有结构化索引，审计只能靠扫正文。

0.7.9 加一层 **sidecar 记录**，不改页正文，不改 BM25。

## 做了什么

- `.memory/records.jsonl`：每条记录对应页里一个 `## [日期]` 节；
- `sectionId = mem_<page+heading 的 sha1 前 12 位>`；
- 记录字段：`page/heading/actor/source/sourceKind/origin/status/createdAt/validFrom/validTo/supersedes`；
- `status`：`active / superseded / archived / expired / legacy`；
- 写页时自动落记录：`appendPage` 记 `actor: agent`，`writeSystemPage` 记 `actor: system`；
- 生命周期：`supersede / archive / expire`，只改 sidecar，不改正文；
- 一致性：`checkRecords()` 报 `missing/orphan/duplicate/invalid/badLines`，扫描不全时返回 `complete:false` 且不报 orphan；
- 新工具：`mem_records`（按页/状态查记录）、`mem_audit`（审计）、`mem_lifecycle`（supersede/archive/expire）；
- 召回：BM25 排序不变；整页都已 `archived/superseded/expired` 时默认跳过该页；
- 旧页迁移：`migrateRecords()` 补 **100 条内容页 legacy 记录**，`validFrom: null`，正文不动；`log.md/index.md` 等结构页不进入记录层（初版误迁的 65 条已清掉）；
- `bootMaxChars` 代码默认 2000 → 1400，和 profile 配置、文档对齐。

## 没做

- 不做节级召回过滤（目前是整页级）；
- 不改 BM25 / 不加向量；
- 不批量重写旧页；
- 伴侣功能行为不变，后续再把它们的写页调用统一到 `writeSystemPage`。

## 验证

`node --test test/*.test.mjs`：**70 项通过，0 失败**。

新增 `test/records.test.mjs` 12 项、`test/records-tools.test.mjs` 1 项。
真实记忆根只读审计：`total 100 / pages 23 / sections 100 / missing 0 / orphan 0 / duplicate 0 / invalid 0 / badLines 0`。
