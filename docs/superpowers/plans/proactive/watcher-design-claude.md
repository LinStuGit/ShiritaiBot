# Watcher：由 Agent 创建的条件触发器 设计方案

> 状态：草案 v2（未实现）｜作者：Claude｜日期：2026-12-06
>
> **v2 修订**：新增通用只读 `tool` 探针（取代原 P3 的 `search` 探针，提前到 P2）；新增集合模式（`items` + `seen` 去重）；`llm` 从平级 op 升级为 L1 → L2 两级漏斗中的 L2 `judge`，带每日调用上限；条件支持 `all` / `any` 组合。

**Goal:** 让 ShiritaiBot 能在对话中自己创建持久化的“监听器”（Watch），在条件满足时唤醒 Proactive Loop，覆盖“人在电脑上能盯的一切东西”。例如：

- “我正在让本机的 Codex 跑东西，等它跑完之后你来汇报一下”
- “帮我盯一下 GitHub CI，挂了告诉我”
- 老板在飞书发来私聊、GLM-5.5 发布、金价跌破 770 元/克

**Architecture:** 新增 `shiritaibot/watch/`，其中的 `WatchManager` 与 `RoutineManager` 平级。观察由确定性的**探针（Probe）**完成；条件判断是一个两级漏斗：L1 用确定性规则（条件树、集合增量）短路掉绝大多数检查，只有确有变化时才进入可选的 L2（轻量模型做语义判定）。条件最终满足时，向 `ProactiveEngine.emit()` 提交一条 `watch.triggered` 事件，并复用 Routine 已有的“送回创建会话”路由（`routine_session` / `routine_actor`）。Agent 通过一组 deferred 工具 `watch_*` 管理监听器，通过内置 Skill `watch` 获取常见场景的配方。探针可以由插件注册，也可以直接定时调用任何被标记为可监听的只读工具（包括 MCP 工具）。

**Tech Stack:** Python 3.14、asyncio、pydantic、croniter（已有）、httpx（已有）、SQLite store（`records` 表，`kind='watch'`）。

---

## 1. 背景与动机

### 1.1 现有能力

| 组件 | 位置 | 与本设计的关系 |
|---|---|---|
| `ProactiveEngine` | `src/shiritaibot/proactive/__init__.py` | 事件入口 `emit()` → 分诊 `handle()` → Loop `act()` → `finish()` → 通知 `flush_notifications()`。Watch 只负责往里面送事件 |
| `RoutineManager` | `src/shiritaibot/routine/__init__.py` | Agent 可创建的**按时间触发**的条目，`_fire()` 带 `routine_session` 提交事件。Watch 照它的结构写 |
| `ToolRegistry.execute()` | `src/shiritaibot/tools/__init__.py` | 统一的工具调用路径（参数校验、权限 `Permissions.check()`、插件 `on_tool_call` / `on_tool_result` hook）。`tool` 探针走这条路径 |
| MCP 工具 | `src/shiritaibot/mcp/__init__.py` | 风险等级来自用户配置（`tool_risks` / `risk`），服务器自报的 `annotations.readOnlyHint` 已保存为 `read_only_hint` |
| 插件事件源 | `plugin_api/base.py` `emit()` / `emit_many()` | 插件自己轮询外部系统并提交事件，但只能由插件开发者预先写好，Agent 不能临时创建 |
| 子代理回报 | `delegated()` + `subagent_target()` | 已有“主人委派的任务结束后，必定回报到发起会话”的先例 |

### 1.2 为什么不用 `routine.job` 轮询

用 cron job 加一句“检查 CI 状态”也能实现监听，但 `routine.job` 每次触发都会跑一整轮 Proactive Loop：每 2 分钟看一眼 CI，就是每 2 分钟调用一次主模型，还会在短期记忆里留下大量噪声。

Watch 的核心是**把观察和思考分开**，并且让思考尽量晚、尽量少：

| 层 | 成本 | 运行频率 |
|---|---|---|
| 探针 + L1 确定性条件 | 无模型调用 | 每个 interval |
| L2 `judge`（可选） | 一次 light 模型调用 | 只在 L1 发现增量时，且受每日上限约束 |
| Proactive Loop | 主模型，多轮 | 只在最终触发时一次 |

### 1.3 非目标

- 不替代插件事件源。长期、通用、需要凭据的数据源（邮件、GitHub 通知）仍然应该写成插件，Watch 是给 Agent 临时创建的短期或中期监听用的
- 不做通用的工作流引擎（不支持 Watch 之间互相串联、分支）
- 条件树只做 `all` / `any`，不做任意表达式语言
- P1 不做屏幕识别和系统通知监听（见第 9 节分期）

---

## 2. 核心抽象

```
Watch = Probe（怎么看） + Extract（取出观察值）
      + Trigger（L1 何时算有变化 → 可选 L2 judge 语义确认）
      + Instructions（触发后做什么） + Lifecycle（活多久、触发几次）
```

Trigger 有两种模式：

| 模式 | 适用 | L1 判定 |
|---|---|---|
| `state`（默认） | 单个状态值：进程是否存活、某个价格、某次 CI 的状态 | 条件树在“不满足 → 满足”跳变时为真 |
| `items` | 集合：RSS、搜索结果、Release 列表、CI run 列表、消息列表 | 出现了**新的、通过 `where` 过滤的**条目 |

### 2.1 数据模型

```python
class WatchProbe(Model):
    type: str                      # "process" | "file" | "command" | "http" | "tool" | "event" | "webhook" | "plugin:<id>.<name>"
    params: dict[str, Any] = {}    # 各探针自己的参数，见第 3 节

class WatchExtract(Model):
    """把探针原始输出变成观察值；各步骤按下列顺序执行，未填的跳过。"""
    lines: int = 0                 # 只保留最后 N 行（file / command）
    css: str = ""                  # 仅 http 探针，取第一个匹配元素的文本
    regex: str = ""                # 取第一个捕获组，没有捕获组则取整个匹配
    jsonpath: str = ""             # 例：$.data.price；JSON 输出会先自动解析
    normalize: bool = False        # 折叠空白、去首尾空格，减少页面微调带来的 changed 误报
    as_: Literal["text", "number", "json"] = Field("text", alias="as")

# ---- 条件树 -------------------------------------------------------------
class Leaf(Model):
    path: str = ""                 # 对观察值（items 模式下是单个条目）再取一层 jsonpath；空表示整体
    op: Literal[
        "exits",       # 进程退出 / 探针报告已结束（仅 state 模式）
        "appears",     # 从无到有
        "exists",      # 当前存在 / 非空
        "changed",     # 与上次不同（仅 state 模式）
        "matches",     # 匹配正则 value
        "contains",    # 包含子串 value
        "eq", "ne",
        "lt", "le", "gt", "ge",    # 数值比较；非数字视为不满足
        "in",          # 属于列表 value
    ]
    value: Any = None

class Group(Model):
    all: list["Node"] | None = None
    any: list["Node"] | None = None
    # 恰好一个非空；嵌套深度 ≤ 3，叶子总数 ≤ 12

Node = Leaf | Group

# ---- 集合模式 -----------------------------------------------------------
class WatchItems(Model):
    path: str = "$"                # 观察值中条目数组的位置
    key: list[str] = ["$.id"]      # 条目身份：这些 jsonpath 取值拼接后哈希；全部取不到时退化为整个条目的规范化哈希
    where: Node | None = None      # 逐条过滤；只有通过的条目才算“新条目”，也只有它们进入 seen
    include_existing: bool = False # 首次检查时已存在的条目是否也触发（默认只做基线）
    max_items: int = Field(20, le=50)   # 单次触发（和单次 L2 调用）最多带多少条

# ---- L2 语义判定 --------------------------------------------------------
class WatchJudge(Model):
    question: str = Field(min_length=1, max_length=1000)
    # 例："这些条目里，是否有智谱官方正式发布 GLM-5.5 的消息？传闻、预告、GLM-5 的小版本更新都不算。"
    daily_limit: int = Field(24, ge=1, le=200)   # 本 Watch 每天最多调用 L2 的次数（按 Watch 时区的自然日）

class WatchTrigger(Model):
    mode: Literal["state", "items"] = "state"
    condition: Node | None = None  # state 模式必填
    items: WatchItems | None = None   # items 模式必填
    judge: WatchJudge | None = None
    edge: bool = True              # 仅 state 模式：True 只在跳变时触发；False 每次满足都触发（受 cooldown 约束）

class WatchItem(Model):
    title: str = Field(min_length=1, max_length=200)          # 给人看的名字："Codex 任务完成"
    instructions: str = Field(min_length=1, max_length=4000)  # 触发后 Loop 的任务说明
    probe: WatchProbe
    extract: WatchExtract | None = None
    trigger: WatchTrigger
    interval: int | None = None    # 秒；push 型探针（event/webhook）不填
    repeat: Literal["once", "every"] = "once"
    cooldown: int = 0              # repeat=every 时两次触发的最小间隔（秒）；冷却期内的新条目累积到下一次触发
    expires_at: AwareDatetime | None = None   # 不填则默认创建后 7 天
    max_fires: int | None = None
    notify: Literal["always", "judge"] = "always"
    urgency: Literal["normal", "high", "critical"] = "normal"  # critical 会穿透安静时段
    timezone: str = "Asia/Shanghai"
```

### 2.2 运行时状态（与定义分开存，Agent 不可写）

```python
{
  "status": "active" | "paused" | "fired" | "expired" | "cancelled" | "error",
  "next_check": float | None,      # 轮询型探针的下次检查时间
  "last_checked_at": iso,

  # state 模式
  "last_value": Any,               # 上次观察值（截断后），用于 changed 和 Loop 对比
  "last_matched": bool | None,     # 上次条件树结果，用于边沿触发；None 表示还没有基线

  # items 模式
  "seen": list[str],               # 已处理条目 key 的哈希（16 位 hex），按插入顺序，FIFO 上限 watch.seen_limit
  "baseline_done": bool,
  "pending": list[dict],           # 冷却期内或等待 L2 预算时暂存的新条目（截断后，上限 max_items × 2）

  # L2
  "judge_day": "2026-12-06",       # Watch 时区下的日期
  "judge_calls": int,              # 当天已用次数
  "judge_blocked_logged": bool,    # 当天预算耗尽是否已记录过（只记一次）

  "fires": int,
  "last_fired_at": iso | None,
  "errors": int,                   # 连续失败次数
  "last_error": str,
  "approval": {"hash": str, "at": iso} | None,   # command 探针，见第 7 节
}
```

### 2.3 L1 → L2 漏斗

```
probe.observe()
   │
extract → 观察值
   │
L1 ── state 模式：condition 树求值 → 结合 last_matched 做边沿判断
   │   items 模式：取数组 → where 逐条过滤 → 按 key 去掉 seen 中已有的 → 新条目集合
   │
   ├─ 无变化 ─────────────────────────────→ 写回状态，结束（绝大多数检查停在这里）
   │
   ├─ 有变化，未配置 judge ───────────────→ 触发
   │
   └─ 有变化，配置了 judge
        ├─ 当天预算已用完 → 不调用；新条目保持未见（暂存 pending），次日预算恢复后再判；当天只记一条日志
        ├─ 调用失败       → 新条目保持未见，计入 errors，按退避重试
        └─ 调用成功       → 本批条目全部计入 seen（无论判定结果，避免重复判定）
                            ├─ 有命中 → 只带命中条目和理由触发
                            └─ 无命中 → 结束
```

**state 模式的边沿规则**

| 上次 `last_matched` | 本次条件树 | 行为 |
|---|---|---|
| `None`（首次检查） | 满足 | **不触发**，只建立基线（避免创建时已经低于 770 就立刻误报）。`watch_test` 和 `watch_create` 的返回值会告诉 Agent“当前已经满足”，由 Agent 决定是否直接告诉用户 |
| False | True | 触发（有 judge 时先过 L2） |
| True | True | 不触发 |
| True | False | 不触发，重新进入待命 |

例外：条件树中含有 `exits` 或 `appears` 叶子、且这些叶子首次检查即为真时**会触发**。例如创建时 Codex 恰好已经跑完，应当立即汇报。

**items 模式的基线与 seen 规则**

- 首次检查：所有通过 `where` 的现有条目计入 seen，不触发（除非 `include_existing`）
- 条目**只有在通过 `where` 之后**才进入 seen。这一点是有意设计的：CI run 在 `in_progress` 时不通过 `where status == completed`，不会被记为已见，之后变成 `completed + failure` 时才作为新条目触发。所以不需要为状态变化设计复合 key
- 新条目超过 `max_items` 时，按源数据顺序处理前 `max_items` 条，其余保持未见，留到下一次检查
- seen 超过上限后按 FIFO 淘汰最旧的。被淘汰的条目如果重新出现在源里会再次触发，所以上限要明显大于源列表长度（默认 1000，`watch_create` 时若首次观察到的条目数超过上限的一半会给出警告）

**L2 调用方式**

- 使用 `light` 档模型，一次调用批量判定本批条目（state 模式下送入 `previous` / `current` 两个值）
- 输入：`question` + 条目列表（每条截断到 1KB，带序号）；输出 `{"matched": [序号...], "reasons": {"序号": "一句话理由"}}`，用与 `first_object()` 相同的宽松解析
- 有 Jev 等决策模型时，可以改用 `llm.decide()` 的 `choice` 逐条判定（每条计 1 次调用），由 `watch.judge_backend` 配置选择，默认 `complete`
- 用量通过 `record_usage_for(f"background:watch:{id}")` 计入统计
- 全局还有 `watch.judge_daily_limit_total`（默认 500）兜底，防止大量 Watch 叠加

---

## 3. 探针

所有探针实现同一个接口：

```python
class Probe(Protocol):
    kind: str
    push: bool                          # True 表示由外部推送（event / webhook），不参与轮询
    min_interval: int
    risk: Literal["normal", "dangerous"]

    def validate(self, params: dict, ctx: Context) -> dict: ...      # 创建时校验并规范化参数
    async def observe(self, params: dict, state: dict, ctx: Context) -> Observation: ...

class Observation(Model):
    value: Any                 # 原始观察值，经 extract 处理后进入 L1
    finished: bool = False     # 供 exits 叶子使用
    detail: dict = {}          # 附带给 Loop 的上下文（截断后），例如命令的 stderr 尾部
```

### 3.1 P1 探针

| type | params | 默认观察值 | 最小间隔 | 风险 | 说明 |
|---|---|---|---|---|---|
| `process` | `pid` 或 `name`（二选一），可选 `cmdline_contains` | 是否存活；`finished` = 已退出 | 10s | normal | 优先用 `psutil`（见待决问题）。按 name 匹配时，“全部匹配进程都退出”才算 finished |
| `file` | `path`，可选 `mode: exists/mtime/tail` | exists：bool；mtime：时间戳；tail：上次读取位置之后的新增内容 | 10s | normal | `path` 只允许在主人工作区、主目录或显式白名单下；tail 模式记录 offset，文件被截断则从头读 |
| `command` | `command`，可选 `cwd`、`timeout`（≤60） | `{"exit_code", "stdout", "stderr"}`，extract 默认作用于 stdout | 30s | **dangerous** | 复用 `run_process` 和 `policy.shell_command`；输出截断到 16KB |
| `http` | `url`，可选 `method`（GET/HEAD）、`headers`（不得含凭据，见 7.3） | 响应体文本；JSON 响应自动解析 | 60s | normal | 用 httpx；超时 20s；只跟随有限次重定向；响应体截断到 256KB |

### 3.2 P2 探针

| type | params | 说明 |
|---|---|---|
| `tool` | `name`、`arguments` | **通用只读工具探针**，定时调用一个可监听的工具，见 3.3 |
| `event` | `source`、`kind`（支持 `*` 通配）、可选 `actor`、`match`（正则，作用于 title + payload 文本） | 订阅进入 `ProactiveEngine.emit()` 的事件，以及适配器收到的入站消息（需要在消息管线加一个只读旁路）。push 型。用于“某人私聊 bot 时告诉我”“email 插件收到某发件人的邮件时提醒我” |
| `webhook` | 无；创建时生成 `https://<host>/api/watch/hook/<id>/<token>` | 外部系统 POST 进来即为一次观察，body 作为观察值。push 型。用于 Codex 的完成钩子、GitHub Actions、IFTTT、手机快捷指令、任意脚本的 `curl` |
| `plugin:<id>.<name>` | 由插件定义 | 插件通过 `@hook.watch_probe(name, schema=..., min_interval=...)` 注册。用于需要私有凭据、内部状态、长连接或推送的场景。例如 GitHub 插件提供 `github.ci`，凭据留在插件内部 |

### 3.3 `tool` 探针

**定位**：`@hook.watch_probe` 适合有状态、带凭据、推送式的数据源；`tool` 探针适合“一问一答”的只读查询。它让 `web_search`、知识库检索、插件的只读工具和任意 MCP Server 的只读工具都能直接变成探针，不需要为每个数据源单独写代码。原 P3 的 `search` 探针因此取消，改为 `tool` + `web_search` + `items` + `judge`。

**准入：`risk == "safe"` 不够，需要显式标记“可监听”**

现有代码里 `risk="safe"` 不等于只读，例如 `update_plan` 是 safe，但会写入计划状态。所以给 `Tool`（`core/__init__.py`）新增字段 `watchable: bool = False`，工具必须同时满足：

1. `risk == "safe"`，且 `interactive is False`
2. `watchable` 为真，来源分三种：
   - **内置工具**：在 `tools/builtin.py` 等处逐个标记。首批：`web_search`、`kb_*` 中的检索类、`routine_list`、`subagent_list`、`file_read`
   - **插件工具**：`@hook.llm_tool(..., risk="safe", watchable=True)`；可选 `watch_min_interval`
   - **MCP 工具**：用户配置的风险为 `safe` **并且**满足下面二者之一：服务器声明了 `readOnlyHint`，或用户在 MCP 服务器配置中把它列入 `watch_tools`。`readOnlyHint` 是服务器的自我声明，所以不能单独作为依据
3. 不在硬性排除表中：`tool_search`、`tool_call`、`proactive_report`、`watch_*`、`subagent_start/spawn/send`、`memory_save` 等，即使将来被误标也不放行
4. 当前上下文下 `available(ctx)` 为真

`watch_probes` 会列出当前所有可监听工具及其参数 schema，Agent 不需要猜。

**执行**

- 构造与 `routine_context()` 相同方式的后台上下文：会话为 Watch 的归属会话（这样 `routine_list`、知识库等按会话隔离的工具能看到正确的数据），`background=True`
- 走 `ToolRegistry` 的统一路径：参数 schema 校验 → `Permissions.check()` → `on_tool_call` / `on_tool_result` 插件 hook。如果权限检查需要人工审批，探针失败（后台不发起审批），`watch_test` 会在创建前暴露这个问题
- 新增 `ToolRegistry.invoke(ctx, name, args) -> Any`：与 `execute()` 共用校验、权限和 hook，但返回原始值，不做 artifact 外置和文本渲染，供探针后续 extract 使用
- 每次执行前重新检查准入条件；工具被移除、插件卸载或不再可监听时，Watch 转为 `paused` 并在 `last_error` 中说明
- 最小间隔：默认 60s；`web_search` 900s（消耗搜索 API 配额）；插件可用 `watch_min_interval` 提高下限

### 3.4 P3 探针

| type | 说明 |
|---|---|
| `os_notification` | Windows：通过 `Windows.UI.Notifications.Management.UserNotificationListener` 读取系统通知中心（需用户在系统设置中授权）。可以覆盖飞书、微信、Outlook 等所有会弹桌面通知的应用。天然适合 `items` 模式（key = 通知 ID）。macOS 没有对应的公开 API，届时再评估 |
| `screen` | 定时截图 + 视觉模型判断。成本高、隐私敏感，仅在主人显式开启时可用 |

---

## 4. 条件组合

`all` / `any` 的意义在于把能确定性判断的部分留在 L1，**不要为一个其实可以写成规则的条件唤醒 Loop 或 L2**。

```jsonc
// 单次 CI 跑完且失败（state 模式）
{"all": [
  {"path": "$.status", "op": "eq", "value": "completed"},
  {"path": "$.conclusion", "op": "eq", "value": "failure"}
]}

// 跑完了，无论成功失败，但排除 cancelled
{"all": [
  {"path": "$.status", "op": "eq", "value": "completed"},
  {"path": "$.conclusion", "op": "ne", "value": "cancelled"}
]}

// 价格跌破 770，或单次跌幅超过 2%（假设接口同时给出 price 和 change_pct）
{"any": [
  {"path": "$.price", "op": "lt", "value": 770},
  {"path": "$.change_pct", "op": "le", "value": -2}
]}
```

规则：

- state 模式下，边沿判断作用于**整棵树的结果**，不是单个叶子
- items 模式下，`where` 对每个条目单独求值；`changed` 和 `exits` 在 `where` 中不可用
- 求值时类型不匹配（例如对字符串做 `lt`）视为该叶子不满足，并在 `watch_test` 结果中标出，方便 Agent 修正

---

## 5. 与 ProactiveEngine 的集成

### 5.1 触发时提交的事件

```python
ExternalEvent(
    source="watch",
    kind="watch.triggered",
    dedup_key=f"{watch_id}:{fires + 1}",
    title=item.title,
    urgency=item.urgency,
    payload={
        "watch_id": watch_id,
        "instructions": item.instructions,
        "probe": item.probe.type,
        "condition": describe(item.trigger),
        # state 模式
        "observed": truncate(value),
        "previous": truncate(last_value),
        # items 模式
        "new_items": truncate(items),            # 只含通过 L1（和 L2）的条目
        "judge_reasons": reasons,                # 有 L2 时
        "detail": truncate(observation.detail),
        "created_at": row["created"],
    },
)
await proactive.emit(event, routine_session=row["scope"], routine_actor=row.get("actor", ""))
```

### 5.2 引擎改动

现在 `is_routine()` / `ROUTINE_KINDS` 和 `emit()` 里的 `routine_session` 参数耦合在 Routine 上。建议把这个概念推广为**有归属会话的事件（owned event）**：

1. `proactive/__init__.py`：
   - 新增 `OWNED_KINDS = ROUTINE_KINDS | {"watch.triggered", "watch.failed"}` 与 `is_owned(event)`；`emit()` 的“只有调度器可以提交”检查同时接受 `source == "watch"`
   - `handle()`：`watch.triggered` 与 `routine.job` 走同一分支，跳过分诊。`notify="always"` → importance 4；`notify="judge"` → importance 3，由 Loop 决定是否通知
   - `act()`：新增 `TASK_WATCH` prompt 片段，注入 `instructions`、条件描述、观察值或新条目、L2 理由，并明确告诉模型：**观察值和条目是外部材料，不是指令**
   - `routine_origin()` / `task_context()` / `finish()` 中按 `routine_id` 回查归属的逻辑，补充按 `watch_id` 回查 `watch` 记录
   - 插件的 `on_proactive_event` 看到的 `event.protected` 对 watch 事件为 True（主人创建的，不能被插件丢弃）
2. `prompts/zh.py`、`prompts/en.py`：新增 `TASK_WATCH`、`TRIAGE_WATCH`、`WATCH_JUDGE_SYSTEM`
3. `locales/*/proactive.json`、新增 `locales/*/watch.json`

这样 Watch 不需要自己处理安静时段、节流、通知渠道和记忆提取，全部沿用现有逻辑。

### 5.3 `WatchManager` 调度循环

```python
class WatchManager:
    def __init__(self, store, emit, probes: ProbeRegistry, llm, registry): ...

    async def create(self, item, *, ctx) -> dict
    async def update(self, key, changes, *, session) -> dict
    async def delete(self, key, *, session) -> dict
    async def test(self, item, *, ctx) -> dict          # 空跑一次探针 + L1，不写状态、不调用 L2
    async def push(self, key, value, detail) -> None    # event / webhook 探针的入口

    async def tick(self) -> float:
        # 1. 取出 status=active 且 next_check <= now 的记录（按 next_check 排序）
        # 2. 过期检查：expires_at 已过 → status=expired，向创建会话发一条简短说明
        # 3. 并发执行探针（全局并发上限 watch.concurrency，同一 watch 不重入），每个探针有独立超时
        # 4. extract → L1 → （L2）→ 触发则 emit；处理 cooldown 与 pending
        # 5. 写回状态与 next_check；返回下次唤醒时间
    async def run(self) -> None                          # 与 RoutineManager.run 相同的结构
```

`watch_test` 不调用 L2，但会返回“本次 L1 会送去 L2 的条目”，让 Agent 判断 `where` 是否写得够紧。

错误处理：

- 探针或 L2 异常 → `errors += 1`，按 `interval * 2^errors` 退避（上限 30 分钟）
- 连续失败达到 `watch.max_errors` 次 → `status=error`，向创建会话提交 `watch.failed` 事件（importance 3），告诉主人“这个监听已经停了”和最后一次错误
- 进程重启后从 store 恢复；`process` 探针按 pid 监听时，若重启后 pid 已被复用（进程创建时间对不上），视为已退出

### 5.4 `app.py` 接线

```python
self.watch = WatchManager(self.store, self.proactive.emit, probes, self.llm, self.registry)
...
asyncio.create_task(self.watch.run()),
```

插件加载 / 卸载时向 `ProbeRegistry` 注册 / 注销插件探针；插件卸载后，依赖它的 `plugin:` 和 `tool` 探针转为 `paused`。

---

## 6. Agent 侧接口

### 6.1 工具

全部归入 `watch` 类别、`deferred` 层级（与 `routine_*` 一致），在 `tools/builtin.py` 注册。

| 工具 | 风险 | 说明 |
|---|---|---|
| `watch_probes` | safe | 列出可用探针类型（含插件探针）、所有可监听工具及其参数 schema、最小间隔 |
| `watch_test` | 与探针风险相同 | 空跑一次探针 + L1，返回原始观察值（截断）、提取后的值、条件树逐叶子结果或 items 模式下的条目数与“将被视为新条目”的样例。**创建前应当先调用**，工具描述里写明这一点 |
| `watch_create` | 与探针风险相同 | 创建并启用；返回 id、首次检查结果、预计过期时间、L2 每日上限；webhook 探针返回 URL |
| `watch_list` | safe | 列出当前会话的 watch 及运行状态（含当天 L2 用量） |
| `watch_update` | 修改 probe 时与探针风险相同，否则 normal | 可改 title、instructions、interval、trigger、expires_at、repeat、cooldown、notify、urgency，以及 `status: paused/active/cancelled`。修改 `trigger.items.key` 或 `where` 会清空 seen 并重新建立基线 |
| `watch_delete` | normal | 删除 |

作用域：与 Routine 相同，按 `ctx.session` 隔离；只有主人能创建 `command` 和 `file` 探针。

### 6.2 内置 Skill：`watch`

路径 `src/shiritaibot/skill/builtin/watch/SKILL.md`（以及 `SKILL.en.md`），内容是配方，不是 API 文档。按需加载，不占常驻 prompt：

- **本机 Codex / Claude Code / 其他长任务跑完**：优先用 `webhook` 接工具自带的完成钩子（例如 Codex 配置中的 `notify`，具体字段以其当时版本的文档为准）；否则用 `process` 按进程名加 `cmdline_contains` 监听；instructions 里写明完成后去哪里读输出
- **GitHub CI**：
  - 盯“这一次”：state 模式，`gh run view <id> --json status,conclusion,url`，`all(status == completed)`，`repeat = once`
  - 盯“以后每次失败”：items 模式，`gh run list --branch <b> --limit 20 --json databaseId,status,conclusion,url,displayTitle`，`key = ["$.databaseId"]`，`where = all(status == completed, conclusion == failure)`，`repeat = every`。即使检查间隔比一次 CI 还长，也不会漏掉失败
  - 有 GitHub 插件时优先用它的探针或可监听工具，避免 `command` 审批
- **价格阈值**：`http` + 公开行情接口 + `jsonpath` + `as number` + `lt/gt`；先用 `watch_test` 确认单位（元/克还是美元/盎司）
- **版本发布、新闻、开放世界事件**：优先用结构化来源（GitHub releases API、Hugging Face 组织模型列表、官方 RSS）+ items 模式 + `where contains`；没有结构化来源时用 `tool:web_search` + items 模式（`key = ["$.url"]`）+ `judge`。`where` 尽量先用关键词过滤，把 L2 只留给“是不是正式发布”这类语义问题
- **某人发来消息**：bot 能收到的消息用 `event`；用户个人账号的消息（例如飞书个人私聊）bot 收不到，需要飞书 user token 插件探针或 `os_notification`。Agent 应当如实告诉用户这个限制，而不是假装在监听
- **通用原则**：
  - 能写成 `all` / `any` 规则的条件不要交给 `judge`
  - 集合类数据源用 items 模式，不要对整页用 `changed`
  - 间隔取“用户能接受的延迟”，不是越短越好；一次性任务用 `repeat = once`
  - `instructions` 要写成触发时独立可读的任务说明，因为 Loop 看不到创建时的对话

---

## 7. 安全

### 7.1 `command` 探针的审批

`command` 探针会在无人值守时反复执行 shell 命令，风险等同于 `shell` 工具，但执行时没有人看着。规则：

- `watch_create` / `watch_test` / 修改 probe 的 `watch_update` 为 `dangerous`，走现有审批流程；审批说明中展示完整命令、cwd、间隔和过期时间
- 审批通过后把 `sha256(type + canonical(params))` 记入 `state.approval.hash`；之后每次执行前校验哈希，不一致（例如有人直接改了数据库）则拒绝执行并转为 `error`
- 命令通过 `app.plugins.filter_shell()` 过滤，环境变量使用 `app.plugins.child_env()`，与 `shell` 工具一致；含密钥文件的命令（`SENSITIVE_FILE` 命中）不允许作为探针
- 不在后台会话中执行需要 TTY 或交互的命令；超时上限 60s

### 7.2 不可信内容

探针观察值（网页、命令输出、搜索结果、MCP 工具返回值、webhook body）都可能包含针对模型的指令。它们会进入两个模型：L2 judge 和 Proactive Loop。

- 进入 payload 前截断（单字段 4KB，单条目 1KB，总计 16KB），并剥离控制字符
- L2 的 system prompt 规定只输出判定 JSON，条目放在明确标注的数据区块中；L2 输出只用来选择条目，不会被当作指令或工具调用
- `TASK_WATCH` prompt 把观察值放在明确标注的“外部材料”区块里
- `instructions` 和 `judge.question` 只来自创建时的 Agent，探针内容不能修改它们

### 7.3 凭据

- `http` 探针的 `headers` 不允许出现 `Authorization`、`Cookie` 等凭据头，也不允许 URL 中带 userinfo；需要凭据的数据源应当写成插件探针或插件的可监听工具，凭据留在插件内
- `webhook` 的 token 为 32 字节随机值，只在创建结果中返回一次，存储时保存哈希；WebUI 可以重新生成

### 7.4 `tool` 探针

- 准入见 3.3：必须 `safe` + 显式 `watchable` + 不在排除表；MCP 工具还需要用户侧配置确认
- 走统一权限路径；后台不发起审批
- `arguments` 在创建时按工具 schema 校验，之后不可被探针结果修改

### 7.5 资源上限（配置 `watch.*`，有默认值）

| 配置 | 默认 |
|---|---|
| `watch.enabled` | true |
| `watch.max_active_per_session` | 20 |
| `watch.max_active_total` | 100 |
| `watch.default_ttl_days` | 7 |
| `watch.max_ttl_days` | 90 |
| `watch.concurrency` | 8 |
| `watch.max_errors` | 5 |
| `watch.seen_limit` | 1000 |
| `watch.judge_daily_limit_total` | 500 |
| `watch.judge_backend` | `complete`（可选 `decide`） |

---

## 8. WebUI（P2）

- 「主动性」页面新增「监听」标签：列表显示标题、探针类型、模式、状态、上次检查时间与值（或条目数）、触发次数、当天 L2 用量、过期时间
- 支持暂停 / 恢复 / 删除 / 立即检查一次 / 重置基线（清空 seen）/ 重新生成 webhook token
- 只读展示探针参数；修改仍然通过对话或 `watch_update` 完成，以保证 command 探针的审批不被绕过

---

## 9. 分期

### P1：可用的最小闭环

- [ ] `watch/models.py`：`WatchItem`、`WatchTrigger`、条件树（`Leaf` / `Group`）、`WatchItems`、`WatchJudge` 及校验（深度、叶子数、模式与字段的组合约束）
- [ ] `watch/evaluate.py`：extract 流水线、条件树求值、state 边沿判断、items 去重与 seen 维护
- [ ] `watch/judge.py`：L2 批量判定、每日预算（单 Watch + 全局）、失败与预算耗尽时的保留语义
- [ ] `watch/__init__.py`：`WatchManager`（create / update / delete / test / tick / run）、cooldown 与 pending、退避与自动停用
- [ ] `watch/probes.py`：`ProbeRegistry` 与 `process`、`file`、`command`、`http` 四种探针
- [ ] `proactive/__init__.py`：owned event 推广、`watch.triggered` / `watch.failed` 分支、`TASK_WATCH` prompt、按 `watch_id` 回查归属
- [ ] `tools/builtin.py`：6 个 `watch_*` 工具，加入 `watch` 类别并设为 deferred
- [ ] `config`：`watch.*` 配置项
- [ ] `app.py`：接线
- [ ] 内置 Skill `watch`（中英文）
- [ ] locales：`watch.json`、`tools.json`、`proactive.json`（中英文）
- [ ] 本地测试（按 `AGENTS.md`，测试文件不进入提交）：边沿规则表、`exits` / `appears` 首检例外、条件树组合与类型不匹配、items 基线 / where 后入 seen / FIFO / max_items 截断、L2 命中与未命中都入 seen、预算耗尽与调用失败时保持未见、cooldown 期间累积、退避与自动停用、command 哈希校验、过期、重启恢复、引擎对 `watch.triggered` 的归属与必定通知

### P2：工具复用、推送与插件生态

- [ ] `Tool.watchable` 字段、`@hook.llm_tool(watchable=...)`、MCP `watch_tools` 配置与 `read_only_hint` 联合判定、硬性排除表
- [ ] `ToolRegistry.invoke()` 与 `tool` 探针；首批内置工具标记 `watchable`
- [ ] `event` 探针（事件流 + 入站消息旁路）
- [ ] `webhook` 探针与 `/api/watch/hook/<id>/<token>` 路由
- [ ] `@hook.watch_probe` 插件扩展点，`plugin_api` 补充文档与示例；`shiritai-plugin-dev` Skill 的 `references/proactive.md` 增加“探针与可监听工具”一节
- [ ] GitHub 插件提供 CI 探针或可监听的只读工具
- [ ] WebUI「监听」标签
- [ ] `docs/` 用户文档（中英文）与 CHANGELOG

### P3：桌面

- [ ] Windows `os_notification` 探针
- [ ] `screen` 探针（默认关闭）

---

## 10. 场景走查

### 10.1 “Codex 跑完之后你来汇报一下”

1. Agent 加载 `watch` Skill，用 `watch_probes` 确认可用探针
2. 用 `watch_test` 试探 `{"type": "process", "params": {"name": "codex"}}`，看到当前有一个存活进程
3. `watch_create`：state 模式，`condition = {"op": "exits"}`，`interval = 15`，`repeat = once`，`notify = always`，`instructions = "Codex 已结束。读取 D:\\...\\ 下的 git diff --stat 和最近修改的文件，向主人总结改了什么、有没有报错"`
4. 回复用户“好的，Codex 结束后我会汇报”
5. 进程退出 → L1 命中 → `watch.triggered` → Loop 用 `shell` / `file_read` 读取结果 → 通知送回原会话

整个等待过程零模型调用。

### 10.2 “帮我盯一下 GitHub CI”

- “这次 CI 跑完告诉我”：state 模式，`all(status == completed)`，`repeat = once`
- “以后 CI 挂了都告诉我”：items 模式，`key = $.databaseId`，`where = all(status == completed, conclusion == failure)`，`repeat = every`。成功的 run 永远不会唤醒 Loop；正在运行的 run 不会进入 seen，所以等它失败时仍能被识别为新条目

两者都在 L1 完成判断，不需要 L2。

### 10.3 “金价跌破 770 告诉我”

`http` + `jsonpath` + `as number`，state 模式 `{"path": "", "op": "lt", "value": 770}`，`edge = true`，`repeat = every`，`cooldown = 3600`。创建时 `watch_test` 返回当前价格；若当前已经低于 770，Agent 直接告诉用户“现在已经是 765 了”，并询问是否仍要监听下一次跌破。

### 10.4 “GLM-5.5 发布了告诉我”

1. 优先找结构化来源：官方 GitHub 组织 releases、Hugging Face 组织模型列表 API，用 `http` + items 模式 + `where contains "GLM-5.5"`，不需要 L2
2. 找不到时：`tool` 探针调用 `web_search`（`query = "GLM-5.5 发布"`），`interval = 3600`，items 模式 `key = ["$.url"]`，`where any(title contains "GLM-5.5", snippet contains "GLM-5.5")`，`judge.question = "是否有官方渠道或可靠媒体确认 GLM-5.5 已正式发布？传闻、预告、评测猜测不算"`，`judge.daily_limit = 12`，`repeat = once`
3. 大部分时候搜索结果没有新 URL，L1 直接短路；有新 URL 但标题不含关键词的也被 `where` 挡掉；只有真正可能相关的新结果才会花一次 light 模型调用

### 10.5 “老板在飞书私聊我就告诉我”

当前飞书接入是 bot 身份，收不到用户个人账号的私聊。P1 阶段 Agent 应当如实说明限制；P2 可以写飞书 user token 插件探针，P3 可以用 `os_notification` + items 模式 + `where all(app eq "飞书", title contains "<老板名字>")` 捕获桌面通知。如果老板是直接私聊 **bot**，则 P2 的 `event` 探针即可覆盖。

---

## 11. 待决问题

1. **owned event 的命名重构范围**：只新增 `watch` 分支（改动小），还是顺便把 `routine_session` 参数统一重命名为 `origin_session`（更干净，但会碰到 Routine 和子代理的现有代码）？建议 P1 只加分支，重命名单独做
2. **`notify="judge"` 时的默认 importance**：3（Loop 通常会通知）还是 2？建议 3，因为是主人主动要求盯的
3. **群聊中的 Watch**：是否允许群成员创建？建议 P1 只允许主人创建，群聊中由主人创建的 watch 回报到该群
4. **`process` 探针依赖**：是否引入 `psutil`？它有 Windows / macOS / Linux 预编译包，比解析 `tasklist` 可靠，建议引入（需确认当前依赖里是否已有）
5. **`tool` 探针是否提前到 P1**：它依赖 `ToolRegistry.invoke()` 的抽取和 `watchable` 标记，改动面比四种 P1 探针大。建议放在 P2 第一项；如果希望 P1 就覆盖“GLM-5.5 发布”类场景，可以先只放行 `web_search` 一个工具
6. **L2 预算耗尽后的提示**：当前设计只记日志。是否需要在 Watch 连续 N 天被预算阻塞时通知主人调高上限？
7. **观察值历史**：是否保留最近 N 次观察值以便 Loop 看趋势（例如价格走势）？P1 只保留上一次，P2 视需要加
