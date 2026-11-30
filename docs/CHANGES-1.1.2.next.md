# 1.1.2.next（2026-11-30）· 区间页可重试、可替换

## 为什么

第一篇真实区间页落成了 stub：

```text
自动整理未完成：模型输出不是 JSON
```

不是模型没有内容，而是输出预算和失败路径都太窄：20k 输入配 1200 输出，JSON 容易写到一半被截断；第一次解析失败就直接落 stub；已经落过 stub 的区间还会被「同区间已存在」永久跳过。

## 改了什么

- `autoIntervalMaxOutputTokens` 默认 **1200 → 2400**；profile 同步。
- prompt 明确上限：事实 6、决定 4、未闭环 3；每条 120 字；summary 400 字；要求完整 JSON，不要代码块/解释/尾逗号。
- 第一次 JSON 坏或没有可用 seq 条目时，用 **6000 字短输入 + 短 prompt 重试一次**；只重试一次。
- `finish=length` 不再笼统写成「不是 JSON」，stub 会写「模型输出被截断」。
- 失败时把原始输出、finish、provider/model、尝试次数写到 `.memory/auto-interval-last.json`。
- 解析器支持代码块、前后说明、尾逗号、BOM/零宽字符；仍然只接受完整、可解析的 JSON 对象。
- 旧 stub 同区间再次处理时**原地替换**，不新增重复节，也不因为旧 stub 跳过。
- 插件进程第一次收到压缩事件时，会先扫一次旧 stub，从会话日志找对应 `compaction/summary` 重试；只跑一次，最多 3 个。
- 条目上限：事实 8、决定 6、未闭环 4；单条 160 字——只做兜底，prompt 要求更少。

## 不做什么

- 不换模型路由；不改 seq 存在性/摘句核对；不改 `writeSystemPage` 的 system 记录语义；
- 不碰交接单，不改鲫鱼。

## 验证

```sh
node --test test/*.mjs
```

132 项通过，0 失败（新增 5 项：重试、stub 替换、截断原因、尾逗号/预算、历史 stub 修复）。

## 注意

已有的旧 stub 不会自动回放；只有同一区间再次处理时才会被替换。若那个区间不再发生，stub 会保留坐标，不影响新压缩区间的区间页。

## 追加（2026-11-30）· 两个小修

- **记录文件路径写清**：`recordsPath()` 是 `记忆根/.memory/records.jsonl`。记忆根为 `~/.memory` 时实际是 `~/.memory/.memory/records.jsonl`；此前文档只写 `.memory/records.jsonl`，容易被读成用户主目录下那一层。只改文档，不改已有库路径。
- **Node 26 测试兼容**：`test/load-entry.test.mjs` 的动态 `import()` 改用 `pathToFileURL(...).href`。Windows 盘符绝对路径在 Node 26 会先报 `ERR_UNSUPPORTED_ESM_URL_SCHEME`，到不了 `ERR_MODULE_NOT_FOUND`。只改测试，不动功能代码。
