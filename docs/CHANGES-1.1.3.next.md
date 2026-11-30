> npm 发布版本：`1.1.3`；`.next` 只用于本地源码后缀。

# 1.1.3.next（2026-11-30）· 区间页用对聊天模型

## 为什么

第二篇真实区间页还是 stub，诊断里写的是：

```text
模型没有返回文本（finish=[object Object]）
target: dsh-fish-jiyu / jiyu-v1
```

`dsh-fish-jiyu` / `jiyu-v1` 是鲫鱼压缩引擎的标识，不是聊天模型。`resolveTarget()` 之前优先取压缩事件的 `provider/model`，把那对引擎标识当成了模型路由，于是 `ctx.llm.stream()` 拿不到任何文本，`finish.reason` 又是一个对象，最后只剩 `[object Object]`。

## 改了什么

- `resolveTarget()` 顺序改为：
  1. 显式配置 `autoIntervalProvider` + `autoIntervalModel`；
  2. `session.requestHeader()` 的当前会话路由；
  3. 只有前两者都没有时，才退到压缩事件的 `provider/model`。
- 退到事件时排除压缩引擎标识：`compaction` / `jiyu` / `vcc` / `compiler` 这类 provider/model 不再被当成聊天模型。
- `finish.reason` 支持对象形状：按 `kind` / `type` / `reason` / `stopReason` 取字符串；`{kind:"stop"}` 现在记成 `stop`，不再记成 `[object Object]`。
- 新增两条回归：压缩事件带引擎标识时仍用会话路由；`finish.reason` 是对象时诊断不出现 `[object Object]`。

## 不做什么

- 不改区间页的 prompt、预算、重试、stub 替换；
- 不改鲫鱼；
- 不把压缩引擎加进聊天模型列表。

## 验证

```sh
node --test test/*.mjs
```

134 项通过，0 失败（新增 2 项路由与 finish 形状）。

## 注意

当前进程加载的仍是 1.1.2.next，需要重启后才会用新路由。重启后下一次压缩，区间页才会真正调用 `deepseek-account` 的聊天模型。
