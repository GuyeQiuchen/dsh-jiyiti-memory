# 1.1.0.next（2026-11-29）· 记忆内核验收版

从 0.7.8 的「写页带坐标」继续，把记录层、生命周期、召回过滤、来源核对、冲突候选、作用域和存储适配一次收口。版本号是验收版，语义上接在 0.7.x 之后。

## 1. 写页来源核对（seq 真能落脚）

- `mem_page` 的 `source` 仍只认 `seq/file/tool/journal`。
- agent 写 `seq` 时，先到当前会话日志核对：
  - 区间里没有事件 → 拒绝；
  - 事件存在但没有可读文本（turn/start、图片消息等）→ 存在性通过；
  - 给了 `quote`（≤300 字）→ 空白折叠后必须真出现在该区间原文里，否则拒绝；
  - 找不到会话日志、日志读失败、区间过大、取回截断 → 只记 `warning`，不误杀；
  - 来源自己写了 `会话 xxx` 却找不到 → 拒绝（坐标写错了）。
- `appendPage(..., quote, scope)` 与 `Store.appendPage` 都兼容旧调用。
- 记录侧车增加 `session`，以后复核知道去哪个日志找。
- 已知成本：每次带 seq 的 agent 写页要解压一次会话日志（本机 41MB zstd 约 2.3 秒），只在写页时发生，不进入召回路径。

## 2. 生命周期与审计

- `checkRecords()` 增加：
  - `expiredActive`：状态 still active/legacy，但 `validTo` 已过；
  - `dangling`：`supersedes` / `supersededBy` 指向缺失、状态与指针不一致；
  - `scopes`：各作用域记录数。
- `mem_audit` 输出对应计数与前 5 条样例。
- 召回按节剔除 `archived/superseded/expired/validTo 到期` 的内容；同页其他有效节不再连坐。

## 3. 冲突候选

- 新增 `mem_conflicts`：只读，按完全相同的规范化行找内容高度重叠的节，给 `shared`、`similarity`、`samples` 和按 `createdAt` 的 `suggested`；不判语义矛盾、不自动改状态。
- 表格行、标题、引用/来源行、短行不参与比较；默认只看当前 scope，`scope: 'all'` 跨作用域。

## 4. P3 多作用域（记录级）

- 记录增加 `scope`（`user:default` / `project:xxx` / `session:xxx`），默认 `user:default`。
- 写页 `mem_page` 可传 `scope`，不填用配置 `scope`；非法值拒绝。
- 召回在排序前按当前 scope 藏节；`mem_recall`/`mem_conflicts` 可传 `scope`，`all` 跨作用域。
- `mem_records` 支持 scope 过滤并返回 scope。
- 旧记录缺 scope 时按默认处理，不批量改写 sidecar。
- 边界：只做记录级作用域，不做目录隔离/权限/多用户；纯正文无日期节的页只在默认 scope 可见。

## 5. P4 存储适配

- 新增 `lib/storage.js`：`createStorage({kind, root, cache})`，当前实现 `markdown`。
- `Store` 的 `file/read/listPages/scanPages/invalidate` 全部委托适配器；可注入内存适配器（测试已覆盖）。
- `writeback`、`scaffold`、`index-edit` 的页面读写改走适配器；状态文件（records sidecar、drafts、mood 等）保持原实现。
- 未知 storage 类型会报清晰错误；SQLite 只留入口，未实现。

## 6. 清理与验证

- 旧 0.8.x 的 52 条 `> 记忆状态` 行已从 13 个页面清掉，清理前备份在 `workspace/jiyiti-0.7.6-redo/backup-memory-before-status-clean-*.tar.gz`。
- 测试：**117/117 通过**（0.7.8 基线 57 + 记录/生命周期/冲突/seq/scope/storage）。
- 真实记忆根：100 条记录、`scope: user:default`、`missing/orphan/duplicate/invalid/expiredActive/dangling` 全 0；`mem_conflicts` 0 对。

## 7. 仍然不做

- 语义矛盾判定（只给重叠候选，判断留给模型）；
- 多用户/权限/目录级隔离；
- SQLite/向量/图检索；
- 自动修改记忆正文或自动 supersede。
