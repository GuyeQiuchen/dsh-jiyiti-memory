# 1.2.1-OA：统一工具入口 `mem_call`

基于本机已安装的 `dsh-jiyiti-memory@1.2.1`，参考 `dsh-whale-eye` 的「单工具入口 + action 分发 + help + advanced」外壳，把原来 18 个独立记忆工具收拢成一个 `mem_call`。业务实现、存储格式、记录层与原话页逻辑均未改动。

## 改动内容

### 1. 新增 `lib/tools/dispatch.js`

- 定义统一工具名 `MEM_TOOL_NAME = 'mem_call'`。
- 外层 schema：`action`（必填枚举，包含 `help`、`advanced` 及当前启用的全部动作）+ `args`（对象，`additionalProperties: true`；也兼容把参数直接平铺在顶层）。
- 参数归一化、必填/类型/枚举校验、未知字段拒绝，错误统一提示用 `mem_call({action:"help", args:{name:"..."}})` 查参数。
- `help`：不带参数时按「找 / 写 / 整理 / 诊断」列出动作、默认值、必填项与旧工具名；传 `args.name` 可看单个动作的完整参数说明，也支持传旧工具名（如 `mem_recall`）。
- `advanced`：按旧工具名调用隐藏原语（如 `mem_recall`、`mem_page`、`rule_add`、`mem_lifecycle`、`mem_drafts`、`raw_rebuild`），并继续用旧原语 schema 校验参数。

### 2. 修改 `lib/tools/register.js`

- `buildTools` 末尾按 `settings?.toolMode ?? 'legacy'` 分支：
  - `legacy`：返回原来的独立工具数组；
  - 其他（`app.js` 默认 `unified`）：只返回 `[buildUnifiedTool(tools)]`。
- 动作映射：

| action | 底层旧工具 |
|---|---|
| `recall` / `seq` / `live` / `log` / `page` | `mem_recall` / `mem_seq` / `mem_live` / `mem_log` / `mem_page` |
| `rule`（`op: add\|status`） | `rule_add` / `rule_status` |
| `drafts`（`op: list\|apply\|drop`，`file`） | `mem_drafts` |
| `consolidate` / `harvest` / `diary` | `mem_consolidate` / `mem_harvest` / `mem_diary` |
| `inspect`（`op: status\|records\|audit\|conflicts`） | `mem_status` / `mem_records` / `mem_audit` / `mem_conflicts` |
| `lifecycle`（`op: supersede\|archive\|expire`） | `mem_lifecycle` |
| `migrate` / `rebuild` | `mem_migrate` / `raw_rebuild` |

- 动作按「找 / 写 / 整理 / 诊断」固定顺序输出；`harvest` / `consolidate` / `diary` 在对应配置关闭时自动从动作列表、`help` 与 `advanced` 列表隐藏。
- 补充 `rule add` 的 `short` 必填校验（统一 action 的 schema 是各 op 的并集，需在 wrapper 里按 op 补必填判断）。

### 3. 默认配置与工具提示文案

- `app.js`：`DEFAULTS` 新增 `toolMode: 'unified'`（写 `legacy` 可回退旧 18 个工具）。
- 以下运行时提示同步改成 `mem_call(...)` 写法：
  - `lib/boot.js`：整理草案 / 整理工作单、并行会话 `live`、家规 `rule add`、取回 `recall / log / page`
  - `lib/alarm.js`：整理轮提示、日记打点
  - `lib/diary.js`：日记打点提示
  - `lib/drafts.js`：草案提示行
  - `lib/auto-interval.js`：区间 stub 提示
- 工具名保留 `mem_` 前缀（`mem_call` 而不是 `mem`），因为 `dsh-compack-carp` 的 `PROTECTED_PREFIXES` 含 `mem_`，工具结果在即时小切时能继续走白名单保护。

### 4. 上下文占用对比

| | 旧版（18 个工具） | 新版（1 个 `mem_call`） |
|---|---:|---:|
| 工具数量 | 18 | 1 |
| 工具描述字符 | 1,663 | 889 |
| 参数 schema 字符 | 3,617 | 432 |
| 合计 | 5,280 | 1,321（约 -75%） |

### 5. 文档与元数据

- `package.json` 版本 `1.2.1` → `1.2.1-OA`，更新 description。
- `README.md`：新增「统一工具入口 `mem_call`」章节、动作对照表、`toolMode` 配置与 1.2.1-OA 变更记录。
- `docs/DETAIL.md`、`docs/ORIENTATION.md`、`docs/HYBRID-SEARCH.md`、`docs/RAW-PAGES.md`：工具表与调用示例同步为 `mem_call(...)`，保留旧名标注。
- `locale/zh.json`、`locale/en.json`：插件描述同步提到统一入口。
- `cordis.patch.yml`：顶部注释更新，默认配置补 `toolMode: 'unified'`。

## 兼容性

- 旧工具名没有删除：`mem_call({ action: "advanced", args: { name: "mem_recall", args: {...} } })` 可按旧名调用；配置 `toolMode: "legacy"` 可恢复原注册方式。
- 单测里直接 `buildTools({ settings: {} })` 仍走 `legacy`（只有 `register.js` 兜底默认是 legacy，`app.js` 运行时默认 unified），因此原有 188 项测试无需改动即可全部通过。
- 存储、记录层、检索、原话页格式无破坏性改动，旧记忆库可直接使用。

## 已知限制 / 观察项

- `advanced` 调用旧 `mem_drafts` / `mem_lifecycle` 时，参数先经统一 wrapper 的并集 schema，再经旧原语 schema；常规旧调用可兼容，极端混合字段仍会被拒绝。
- `mem_lifecycle` 的 `supersede` 缺 `newId`、`expire` 缺 `date` 仍由旧原语返回 `{status:"rejected"}`（未改写成统一参数错误文案），行为与旧版一致。

## 测试

- 新增 `test/unified-tools.test.mjs`（11 项）：单工具注册与动作枚举、`help`、直接动作与平铺参数、`rule` / `inspect` / `drafts` / `lifecycle` 的 op 分发与校验、`consolidate` / `harvest` / `diary` / `migrate`、参数错误拦截、`advanced` 旧名映射、条件模块隐藏、`legacy` 回退。
- 全量：`node --test test/*.mjs` → 27 个文件 / 199 项全部通过（详见交付目录测试日志）。