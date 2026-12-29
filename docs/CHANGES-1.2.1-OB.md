# 1.2.1-OB：夜间整理与日记改成回合尾追加

基于 `dsh-jiyiti-memory@1.2.1-OA`。这次换\「整理 + 日记\」的主动触发方式，并删掉旧的 schedule 唤醒代码；记忆检索、存储格式、整理规则和日记正文都不变。

## 为什么改

旧的 `ensureTidyAlarm` / `ensureDiaryAlarm` 会为每个会话创建 schedule 任务，再由 `nudge*` 在回合结束时投递。任务本身是独立定时通道，时机不受当前回合控制，出问题时容易像一条用户消息插进会话，抢走下一次回答窗口；整理与日记又是两次独立唤醒。

## 新行为

- 监听 `agent/turn-stopping`（不是 `turn/end`）：模型已经自然停止、本轮回答已经给出，此时调用 `agent.steer` 追加下一步。用户消息不会插在这段回答中间。
- 只要当天有整理材料（未写日记、整理到期或存在待处理草案），才参与选择。
- 20:00–24:00：概率从 0 线性升到 1；每次用 `sha256(日期 + 会话 + 回合号)` 取值，同一回合重启后结果不变。
- 触发来源白名单：只看该回合第一条用户消息的来源，允许普通用户（`user`）和定时任务（`schedule`）；其它内部注入不触发。
- 过午夜不再补做：只在 20:00–24:00 窗口内触发，避免早上或凌晨意外整理。
- 每天最多追加一次，状态落在 `.fish-memory/nightly.json`；追加出来的步骤再次经过 `agent/turn-stopping` 时不会重复触发。
- 一步里先整理（处理 `mem_call(action:"drafts")`，没有草案就翻最近的页和流水），再写指定页的日记。提示以 `[记忆体]` 开头，共享流水会把它当系统注入过滤。
- 写日记完成后只回复一句「我写了日记」，不再多回复或汇报细节。
- 不再创建/催投旧的两个 schedule 任务；`ensureTidyAlarm` / `ensureDiaryAlarm` / `nudgeTidy` / `nudgeDiary` 及相关常量、状态读写已从插件删除，遗留的 6 个 schedule 任务已移除。boot 里催整理和写日记的两行也去掉，只保留自动草案和待处理草案状态。

## 保留

- 手动 `mem_call(action:"consolidate")` / `mem_call(action:"diary")` 等工具不变。
- 自动草案生成（`autoConsolidate`）、待处理草案提示和 `workBrief` 都不变。
- 空闲主动唤醒（`lib/wake.js` 和 `ensureAlarm`）不归这次改动管，仍由原来的 `alarm` 开关控制。

## 测试

新增并更新 `test/nightly.test.mjs` 7 项：只认 20:00–24:00 窗口、概率、午夜后不补做、每天一次、来源白名单、日记页已存在时仅整理、提示文案。全量 `node --test test/*.test.mjs` 通过。
