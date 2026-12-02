# 1.1.5（2026-12-02）· 原话页与混合检索

## 改了什么

- **原话页默认开启**：`turn/end` 后只收 `user/message`（source.kind=user）和 `assistant/message` 的 text 块；reasoning、tool/call、tool/result、注入内容不写。
- 按轮分节，每条带真实 seq；跨回合缓冲，目标 4,500 字 / 硬上限 6,000 字 / 最多 20 轮；单轮超长拆子节，不截断。
- 页面路径 `journal/raw/<会话短id>/YYYY-MM-DD/turn-*.md`；不同会话分开，子会话（delegationDepth > 0）不写。
- 页面写完再写 SQLite + FTS5；索引失败留 `pendingPages`，下一次补；state 按会话存，`buffer` 保留未成页的轮次。
- 中文按相邻二元组预处理，FTS5 两字词可命中；`raw_rebuild` 从 Markdown 重建索引，Markdown 是唯一原文源。
- **检索合并为一个入口**：`mem_recall` 同时查知识页 BM25 与原话节 FTS5，用 RRF 融合，结果带 `knowledge / raw` 标签；`raw_search` 撤掉，`raw_rebuild` 只维护。
- 原话页不进 `index.md`、不进 `mem_recall` 的页级 BM25、不参与整理；`listPages()` 与 `rebuildIndex()` 都排除 `journal/raw/`。
- 默认配比 `knowledge 0.5 / raw 0.5`，k=60；离线 8+8 查询总 MRR 0.5156。样本小，后续再调。

## 不做什么

- 不把原话页写进知识索引。
- 不把工具细节写进页面；仍用 `mem_seq` 按 seq 取。
- 不切图片/附件；原话页只存文本。
- 不为 6,000 字硬凑，也不固定 20 轮一页。

## 验证

```sh
node --test test/*.test.mjs
```

151 项通过，0 失败。

## 注意

默认开启后第一次从当前 turn 开始，不回溯整段历史；要补历史需离线回放。Node < 22 没有 `node:sqlite` 时，页面照写，`mem_recall` 只返回知识页结果。
