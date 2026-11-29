# 0.7.8（2026-11-29）· 写页来源重做

## 为什么

0.8.x 把系统写页和模型写页套进同一套 `verified / unverified / legacy` 状态机，结果：

- 插件写页多了一堆没必要的仪式；
- 模型写页还能用 `inferred` 或 `"无 seq"` 绕过去；
- `verified` 只证明“填了坐标”，却被读成“已核实”。

回退到 0.7.7 后重做，只保留两条简单的路。

## 两条写页路径

- **模型写页 `mem_page`**：`source` 必填，只认 `seq 123-456`、`file path:line`、`tool name @ time`、`journal YYYY-MM-DD`；不接受 `"无 seq"` 或自由文本。事实页不接受 `inferred`，推断只能写 `projects/` 判断节或 `journal/` 日记。
- **系统写页 `writeSystemPage`**：自动补 `tool system @ 时间`，不要求人给 seq；用于自动整理、脚手架、工具落页。

## 没做

- 不再写 `> 记忆状态：verified / unverified / legacy`。
- 不再做 boot 积压提示。
- 不批量改写 0.8.x 留下的旧状态行；0.7.8 把它们当普通文本，不影响读写。
- seq 仍只校验格式/会话，不证明编号真实存在。

## 验证

`node --test test/*.test.mjs`：**57 项通过，0 失败**（新增 `test/page-source.test.mjs` 8 项）。
