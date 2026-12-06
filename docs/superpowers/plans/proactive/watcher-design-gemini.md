# ShiritaiBot 通用动态监听引擎（Proactive Watcher）架构设计

> **状态**：设计草案（Draft）
> **目标模块**：`src/shiritaibot/watcher/`（核心引擎） + `tools/builtin.py`（内置 Toolset） + `skill/builtin/proactive-watch/`（内置 Skill）
> **核心理念**：让 Agent 在日常对话中按需动态创建、维护和回收“条件监听规则（Watch）”，以尽可能低的成本持续感知**本机、内部 IM/插件生态与开放互联网**的一切变化，并在条件命中时无缝激活 `ProactiveEngine` 的 Proactive Loop。

---

## 1. 背景与问题定义

### 1.1 现状与缺口
ShiritaiBot 已经拥有完整的“事件找人”闭环：
- **统一事件与分诊引擎**：`ProactiveEngine`（`src/shiritaibot/proactive/__init__.py`）负责 `ExternalEvent` 落库、去重、重要度分级（`judge` / `llm.decide`）、受保护通道（`protected`）、Proactive Loop 执行与免打扰通知投递。
- **时间维度自调度**：`RoutineManager`（`src/shiritaibot/routine/__init__.py`）与 `routine_create/update/delete/list` 允许 Agent 自行创建 `reminder` 与 `job`（5 字段 Cron）。
- **异步委派**：`SubagentManager` 支持后台委派长任务，完成后自动以高优先级 Proactive 事件回报。

但目前仍存在一个关键能力缺口：**Agent 只能按“时间点”唤醒自己，无法按“世界状态变化”唤醒自己**。现实中主人大量的高价值诉求都是**事件/条件驱动**的，横跨三个完全不同的域：

1. **本机与开发运维域**：“我本机正在跑 Codex，等它跑完你汇报一下”、“盯一下这个仓库的 GitHub CI，跑完告诉我结果”、“这个训练日志一旦报 OOM 立刻叫我”。
2. **内部 IM 与插件生态域**：“老板如果在飞书给我发私聊立刻提醒我”、“群里有人提到某项目时拉我一把”、“网络学堂这门课一发新作业就帮我整理”。
3. **开放互联网与数值/语义域**：“金价跌破 770 元告诉我”、“GLM-5.5 正式发布时第一时间整理亮点给我”、“某款显卡有货/降价时提醒我”。

如果仅靠现有 `routine(kind="job")` 定时轮询，每分钟/每小时都唤醒完整 LLM 检查，既烧 token 又存在高延迟，且无法响应本机进程退出、飞书即时消息或外部 Webhook 推送。

### 1.2 设计目标与非目标

**设计目标**
- **通用完备**：不针对单一场景硬编码，而是抽象出能覆盖“一切人可以在计算机上监听的东西”的极简正交原语。
- **一切皆 Tool**：沿用 `docs/DESIGN.md` 第 1.1 节原则，日常创建/查询/修改/取消全部由 Agent 通过内置 Toolset 在对话中完成；权限与资源护栏留在宿主层。
- **触发前极低/零 LLM 消耗**：能推送不轮询；能确定性过滤不调模型；开放世界语义条件先经变化检测（Diff）短路，再由 `light` / 决策模型做轻量筛选，命中后才唤醒完整的 Proactive Loop。
- **单机持久化与可恢复**：完全运行在现有单进程 `asyncio` 事件循环与 `state.sqlite3` 中，重启后自动恢复未过期的监听。
- **防骚扰与防失控**：内建边沿触发（Edge-triggered）、去重快照、冷却期、TTL 自动过期、连续失败自动熔断。

**非目标（v1 不做）**
- 不自研分布式任务队列或独立 Worker 进程。
- 不在 Watcher 核心内建无头浏览器引擎（复杂 JS/登录态页面可通过复用外部浏览器 MCP / 插件的 `tool` 原语接入）。
- 不允许非 Owner 或普通群聊创建越权监听（严格遵循现有 `Session` 与 `Permissions` 隔离边界）。

---

## 2. 总体架构：四层正交管道

要监听一切可感知变化，关键在于将“**从哪获取信号**”、“**如何记忆历史防重复**”、“**如何判定条件命中**”与“**命中后做什么**”彻底解耦：

```text
┌────────────────────────────────────────────────────────────────────────────┐
│  对话入口（Main Agent / Skill: proactive-watch）                             │
│  调用 watch_create / watch_list / watch_update / watch_cancel / watch_test │
└─────────────────────────────────────┬──────────────────────────────────────┘
                                      ▼
┌────────────────────────────────────────────────────────────────────────────┐
│                        WatcherManager (asyncio / SQLite)                    │
│                                                                            │
│  [1. Sensor 信号源]                                                         │
│     ├─ event   : 订阅内部 MessageEvent / ExternalEvent / 插件流（实时推送）   │
│     ├─ tool    : 周期调用任意只读 Builtin / Plugin / MCP Tool               │
│     ├─ http    : httpx 抓取 API / 网页 / RSS（ETag + JSONPath/CSS 提取）     │
│     ├─ local   : psutil 进程/端口 · watchfiles 文件/日志 · 受控 command      │
│     └─ webhook : FastAPI 动态临时回调端点 (/api/hooks/{id})                  │
│                                     │                                      │
│                                     ▼                                      │
│  [2. State 状态与变更检测]                                                   │
│     └─ last_value / last_hash / seen_ids / armed(边沿武装) / cooldown       │
│                                     │                                      │
│                                     ▼                                      │
│  [3. Evaluator 两级判定漏斗]                                                 │
│     ├─ L1 确定性规则 (0 LLM): 字段匹配 / 数值阈值 / 正则 / Diff / 退出码      │
│     └─ L2 语义判定 (按需): 仅在有新增/变化时调用 light / llm.decide          │
│                                     │ 命中 (matched=True)                  │
│                                     ▼                                      │
│  [4. Action 触发投递]                                                       │
│     └─ 构造 ExternalEvent(source="watch", ...) ──▶ ProactiveEngine.emit()   │
│        (受保护通道 + 携带 on_trigger 指令与证据快照)                          │
└─────────────────────────────────────┬──────────────────────────────────────┘
                                      ▼
┌────────────────────────────────────────────────────────────────────────────┐
│  ProactiveEngine ──▶ Proactive Loop（执行 on_trigger 指令）──▶ IM 通知主人   │
└────────────────────────────────────────────────────────────────────────────┘
```

---

## 3. 核心原语详细设计

### 3.1 Sensor 层：5 类完备信号源

#### ① `event`（内部事件总线订阅，实时推送）
- **定位**：监听 ShiritaiBot 已经接入的一切实时消息与内部事件，零轮询、毫秒级响应。
- **可订阅流**：
  - `message.inbound`：来自 `AdapterHub`（QQ / 飞书 / Web）的入站 `MessageEvent`。
  - `proactive.event`：其他插件或系统发出的 `ExternalEvent`（避免递归订阅 `source == "watch"`）。
- **配置字段**：
  - `stream`: `"message.inbound" | "proactive.event"`
  - `filter`: 结构化预过滤条件，如 `{"platform": "feishu", "is_private": true, "sender_name_contains": "老板"}` 或 `{"source": "thu_learn", "kind": "assignment.new"}`。
- **接线点**：在 `AdapterHub` 分发 `MessageEvent` 前（或通过 `Application.bus` 发布统一内部事件）旁路通知 `WatcherManager.on_internal_event()`，只读不阻塞主消息链。

#### ② `tool`（任意只读 Tool / Plugin / MCP 定时采样）
- **定位**：**扩展性最强的核心原语**。ShiritaiBot 拥有不断增长的 Builtin Tools、Plugins 与 MCP Servers。把“定时调用一个只读工具”抽象为 Sensor，意味着每新增一个插件或 MCP（例如 GitHub、网页搜索、邮箱、行情、浏览器 MCP），Watcher 自动获得监听该领域的能力。
- **配置字段**：
  - `tool_name`: 已注册工具名（如 `"web_search"`、`"github_list_workflow_runs"`）。
  - `arguments`: 固定参数字典。
  - `interval_seconds`: 采样间隔（受下限策略约束）。
- **安全约束**：
  - 仅允许调用 `risk == "safe"`（或显式标记为只读的 `normal`）工具，禁止绑定写操作/副作用工具。
  - 执行时使用创建该 Watch 的 `scope` 与权限上下文，走现有 `ToolRegistry` 校验。

#### ③ `http`（网络资源 / API / RSS 抓取）
- **定位**：直接利用 ShiritaiBot 现有的 `httpx.AsyncClient` 监听结构化接口、行情 API、RSS/Atom 或静态网页，不依赖外部 MCP。
- **配置字段**：
  - `url`: 目标 URL（仅允许 `http`/`https`，默认禁止访问内网保留地址以防 SSRF，除非显式开启本机白名单）。
  - `method`: 默认 `"GET"`。
  - `headers`: 可选请求头（禁止直接把明文密钥写进日志；如需鉴权优先用 `tool` 原语复用插件的 `Vault`）。
  - `extract`: 轻量提取器：
    - `mode`: `"jsonpath" | "regex" | "css" | "rss_items" | "text"`
    - `expr`: 提取表达式（如 `$.data.price` 或 `regex` 捕获组）。
  - `interval_seconds`: 轮询间隔（默认 ≥ 60s），自动支持 `ETag` / `If-Modified-Since` 304 短路。

#### ④ `local`（本机 OS 传感器）
- **定位**：感知本机进程、文件与命令状态，复用现有 `psutil` 与 `watchfiles` 依赖。
- **子类型**：
  1. `local.process`：通过 `pid` 或 `cmdline_pattern`（匹配命令行特征）监测进程存活。采用 `asyncio.to_thread` 包装 `psutil` 轻量巡检（默认 5s~10s），进程消失即触发。
  2. `local.file`：通过 `watchfiles.awatch` 监听指定文件/目录的创建、修改或新增行（支持 `tail_regex` 仅读取增量尾部内容，避免重复扫大文件）。
  3. `local.command`：周期执行轻量检查命令（或长驻流式监听每行 `stdout`，类似事件流），**严格复用现有 `shell` 工具的权限级别、审批流、`filter_shell` 与工作空间隔离策略**。

#### ⑤ `webhook`（被动入站回调）
- **定位**：让外部系统或本机其他工具（如 Codex CLI 的 `Stop` hook、GitHub Actions `workflow_run`、Shell 脚本末尾 `curl`、手机快捷指令）主动唤醒 ShiritaiBot。
- **机制**：
  - `watch_create(sensor={"type": "webhook", ...})` 时，宿主生成高熵随机 `token`（哈希存储，仅创建响应返回一次明文或直接返回完整本地 URL：`http://127.0.0.1:{port}/api/hooks/{watch_id}?token=...` 或 Header `Authorization: Bearer ...`）。
  - FastAPI 新增路由 `POST /api/hooks/{watch_id}`：校验 token、限流、校验 payload 大小上限（如 64KB）、支持 `Idempotency-Key` 去重，随后交由 `WatcherManager` 进入 Evaluator → `ProactiveEngine.emit()`。

---

### 3.2 State 层：状态记忆与触发模式

每个 Watch 持久化维护一份 `runtime_state`，解决通用监听最核心的“**防抖、去重、边沿触发**”问题：

```python
@dataclass
class WatchRuntimeState:
    armed: bool = True                  # 边沿触发武装标志
    last_checked_at: float | None = None
    last_triggered_at: float | None = None
    last_hash: str = ""                 # 上次提取结果的规范化哈希
    last_value: Any = None              # 上次数值/快照（用于阈值对比与 diff）
    seen_ids: list[str] = field(default_factory=list)  # LRU 去重集合（如最多保留 200 条 URL/ID）
    trigger_count: int = 0
    consecutive_errors: int = 0
    last_error: str = ""
```

支持四种触发模式（`trigger_mode`）：
1. **`one_shot`（默认）**：条件首次命中后触发并自动将状态置为 `completed`（适合：Codex 跑完、GitHub CI 完成、GLM-5.5 发布）。
2. **`edge`（边沿触发）**：仅当条件从 `False → True` 跃迁时触发一次并置 `armed = False`；直到后续采样回到 `False`（可选配置迟滞带 `hysteresis`，如金价回升至 > 772 元）或超过 `cooldown_seconds` 后才重新 `armed = True`（适合：金价跌破 770 元、CPU 过载）。
3. **`on_change`（增量变化触发）**：每当出现未在 `seen_ids` 中的新条目或实质内容变化时触发，并将新条目写入 `seen_ids`（适合：新发布动态、RSS 更新、某人发来新消息）。
4. **`every`（每次命中均触发）**：配合强制 `cooldown_seconds` 使用（适合实时 `event` 订阅，如每次老板私聊都提醒）。

---

### 3.3 Evaluator 层：两级判定漏斗（L1 确定性 → L2 语义）

为兼顾**零成本高确定性**与**开放世界语义理解**，Evaluator 按顺序执行两级漏斗：

#### L1：确定性判定（0 LLM 消耗）
支持安全、无 `eval` 的声明式条件 AST（纯 Python 解释执行）：
- **存在/消失**：`process_exited`、`file_created`、`webhook_received`
- **比较运算**：`eq`, `ne`, `lt`, `lte`, `gt`, `gte`（支持从字符串自动解析首个浮点数，方便价格提取）
- **文本匹配**：`contains`, `not_contains`, `regex`
- **变化检测**：`changed`（`current_hash != last_hash`）、`new_items`（从列表结果按 `id_field` 过滤出不在 `seen_ids` 的增量项）
- **逻辑组合**：`all`（AND）、`any`（OR）、`not`

**短路规则**：
- 如果仅配置了 L1，L1 为 `True` 直接触发；
- 如果同时配置了 L1 + L2（例如 `changed` / `new_items` + 语义条件），**L1 未检测到变化时直接短路返回，不调用任何 LLM**。

#### L2：语义判定（Semantic Guard，按需调用）
当配置了 `semantic_condition`（自然语言描述，如 `"确认智谱官方已正式发布 GLM-5.5（排除传闻、预测或旧版本消息）"`）且通过了 L1 变化过滤：
1. 仅把**增量数据**（新抓取的 diff / 新搜索到的条目 / 新收到的消息）与 `semantic_condition` 打包；
2. 优先调用 ShiritaiBot 现有的 **`light` 路由**（或当配置支持决策模型时调用 `llm.decide`），要求返回严格 JSON：
   ```json
   {
     "matched": true,
     "confidence": 0.92,
     "evidence": "智谱 AI 官方博客于今日宣布正式发布 GLM-5.5...",
     "extracted_value": null
   }
   ```
3. 仅当 `matched == true` 且 `confidence >= min_confidence`（默认 `0.7`）时才放行进入 Action 层。
4. 若判定未命中，仍更新 `seen_ids` / `last_hash`，避免下个周期对同一条无关新闻反复花钱判定。

---

### 3.4 Action 层：无缝接入 `ProactiveEngine`

当 Evaluator 命中后，`WatcherManager` 构造标准的 `ExternalEvent` 并调用 `ProactiveEngine.emit()`：

```python
event = ExternalEvent(
    source="watch",
    kind=f"watch.{watch['sensor']['type']}",
    dedup_key=f"{watch['id']}:{occurrence_token}",
    title=watch["title"],
    urgency=watch["urgency"],  # "normal" | "high" | "critical"
    payload={
        "watch_id": watch["id"],
        "watch_title": watch["title"],
        "sensor_type": watch["sensor"]["type"],
        "on_trigger": watch["on_trigger"],     # 明确告诉 Proactive Loop 接下来要做什么
        "matched_evidence": result.evidence,   # 触发证据/数值/增量内容
        "snapshot": result.snapshot_brief,     # 截断后的原始观测摘要
        "trigger_count": state.trigger_count,
    },
)
```

**与 `ProactiveEngine` 的关键对接改造**（改动极小，位于 `src/shiritaibot/proactive/__init__.py`）：
1. **Protected 保护通道**：新增 `is_watch(event)` 判断（类比现有的 `is_routine(event)` 与 `delegated(event)`）。主人明确委托创建的 Watch 事件视为 `protected=True`，**不会因为 `judge()` 误判而被丢弃**；同时保留 `on_proactive_event` 插件 Hook 扩展点与免打扰策略（`urgency="critical"` 可穿透免打扰）。
2. **定向路由回原会话**：与 `routine_session` / `routine_actor` 机制一致，将 `watch_session` 写入事件元数据，使 Proactive Loop 结束后把通知准确投递回创建该 Watch 的会话。
3. **上下文交接**：`describe_event()` 自动展示 `on_trigger` 指令与 `matched_evidence`，Proactive Loop 醒来后即可按指示继续执行（例如：拉取 CI 失败日志、读取 Codex 仓库 `git diff`、整理 GLM-5.5 公告摘要），最终通过 `proactive_report` 汇报给主人。

---

## 4. 数据模型与持久化

直接复用 `Store`（`src/shiritaibot/store/__init__.py`）现有的通用 `records` 表，**无需新增 SQLite 表迁移**：
- `kind = "watch"`
- `id = uid()`
- `scope = ctx.session`（严格按会话隔离）
- `status ∈ {"active", "paused", "completed", "expired", "cancelled", "failed"}`

记录 JSON 结构如下：

```json
{
  "id": "w_01j...",
  "title": "盯紧金价跌破 770 元",
  "status": "active",
  "urgency": "high",
  "sensor": {
    "type": "http",
    "url": "https://api.example.com/gold/cny",
    "extract": { "mode": "jsonpath", "expr": "$.price_per_gram" },
    "interval_seconds": 300
  },
  "evaluator": {
    "rule": { "op": "lt", "value": 770 },
    "semantic_condition": null,
    "min_confidence": 0.7
  },
  "trigger_mode": "edge",
  "cooldown_seconds": 3600,
  "on_trigger": "告知主人当前国内金价已跌破 770 元/克，附上当前报价与今日涨跌幅。",
  "expires_at": "2026-12-20T00:00:00+00:00",
  "created_at": "2026-12-06T12:00:00+00:00",
  "created_by_actor": "owner",
  "runtime": {
    "armed": true,
    "last_checked_at": 1796558400.0,
    "last_value": 776.4,
    "last_hash": "a1b2c3...",
    "seen_ids": [],
    "trigger_count": 0,
    "consecutive_errors": 0
  }
}
```

### 重启恢复策略
- `Application.start()` 启动 `WatcherManager.start()`，从 `store.with_status("watch", ("active",))` 加载所有活跃 Watch。
- 已超过 `expires_at` 的直接标记为 `expired`。
- 对于 `local.process`：启动时立即检查一次，若目标进程在停机期间已经退出，立即按 `one_shot` 补发一次触发事件（在 payload 中注明 `detected_after_restart=True`）。
- 对于 `webhook`：路由按 `watch_id` 动态查库，重启后原 URL 与 token 依然有效。

---

## 5. 内置 Toolset 与配套 Skill 设计

### 5.1 内置 Toolset（`src/shiritaibot/tools/builtin.py`）

与 `routine_*` 保持完全一致的命名与心智模型，只暴露 5 个工具（除 `watch_create` / `watch_list` 外可设为 `deferred` 层级，避免膨胀常规对话 prompt）：

| 工具名 | 风险级别 | 说明 |
| --- | --- | --- |
| `watch_create` | 动态判定（见第 6 节） | 创建一个新的 Proactive Watch；支持 `sensor`、`evaluator`、`trigger_mode`、`on_trigger`、`ttl_hours`、`urgency` |
| `watch_list` | `safe` | 列出当前会话的活跃/历史 Watch 及其最近一次检测状态、触发次数、错误信息 |
| `watch_update` | `normal` | 修改现有 Watch 的暂停/恢复、阈值、轮询间隔、TTL 或 `on_trigger` 指令 |
| `watch_cancel` | `normal` | 取消并销毁一个 Watch（同时回收其 `watchfiles` / `webhook` 监听资源） |
| `watch_test` | 与 `watch_create` 一致 | **试跑一次（Dry-run）**：立即执行一次 Sensor + Evaluator，返回提取值和判定结果但不真正触发通知；让 Agent 在正式挂起前验证自己的 JSONPath / 正则 / 命令是否写对！ |

> **`watch_test` 的价值**：动态创建监听最常见的问题是 JSONPath 写错、API 返回结构不对或命令报错。提供一次性的 `watch_test` 让 Agent 创建前先自测通过，能把误报和静默失败率降低一个数量级。

### 5.2 配套内置 Skill（`src/shiritaibot/skill/builtin/proactive-watch/SKILL.md`）

Toolset 负责能力与护栏，Skill 负责教 Agent **如何把模糊的自然语言翻译成高质量、低成本的 Watch**：

1. **Sensor 选型优先级**：
   - 本机/内部实时事件优先用推送（`event` / `webhook` / `local.file` / `local.process`），其次才是轮询（`http` / `tool` / `local.command`）。
2. **常见场景标准配方**：
   - *盯本机进程（如 Codex / 构建任务）*：先确认 PID 或命令行特征 → `local.process` + `one_shot`；若工具支持回调且用户愿意配置，也可提供 `webhook`。
   - *盯 GitHub CI*：优先用已启用的 `github` 插件只读工具（`tool`）或 `gh run view --json status,conclusion`（`local.command`），`rule` 设为 `status == "completed"` + `one_shot`。
   - *盯飞书/QQ 特定联系人或关键词*：使用 `event(stream="message.inbound")`，匹配 `platform / is_private / sender_name / regex`。
   - *盯价格/数值（如金价）*：优先寻找公开 JSON 行情接口用 `http` + `jsonpath` + `lt/gt` + `edge` 模式；若无稳定接口则退化为 `tool(web_search)` + `semantic_condition` + 较长间隔（如 30~60 分钟）。
   - *盯开放世界事件（如模型发布）*：使用 `tool(web_search)` 或官网 RSS/Release 页 `http`，配置 `new_items` / `changed` 作为 L1 短路 + 明确的 `semantic_condition`（强调“仅限官方正式发布，忽略传闻”）+ `one_shot`。
3. **强制规范**：
   - 创建 `http` / `local.command` 类 Watch 前尽量先调用 `watch_test` 验证提取结果；
   - 必须写清楚 `on_trigger` 指令，告诉未来的 Proactive Loop 醒来后要查什么补充上下文、以什么格式汇报。

---

## 6. 安全、权限与成本护栏

因为 Watch 会在**无人值守的后台长期运行**，宿主层必须强制执行以下硬边界（不可由 Agent 自行覆盖）：

### 6.1 权限与信任边界
- **作用域与角色限制**：
  - 默认仅 **Owner 的 Agent 模式会话**可创建 `local`、`webhook`、`http` 类 Watch；
  - `event` 监听严格禁止跨作用域窃听（非 Owner 无法订阅他人私聊或无权访问的群）。
- **动态风险分级**：
  - `event` / `local.process` / `local.file`（工作空间内）/ `http`（公网只读）/ `tool`（`safe` 工具）→ `normal`；
  - `local.command` / `local.file`（工作空间外）→ 沿用 `shell` 的风险级别与审批流（在创建/修改命令时触发审批，审批通过后该固定命令模板才允许后台定时执行，且严禁在运行期动态拼接不可信输入到 shell 命令中）。
- **SSRF 与密钥保护**：
  - `http` Sensor 默认屏蔽 `127.0.0.1`、`localhost`、RFC1918 内网段与云元数据地址（`169.254.169.254`）；
  - Webhook 入站强制校验 Token 与单次 body 大小限制，日志中自动脱敏 Token。

### 6.2 成本与稳定性护栏（可在 `config.toml` 的 `[watcher]` 段配置）
- **最小轮询间隔下限**：
  - `local.process`：≥ 5s
  - `local.command`：≥ 15s
  - `http`：≥ 60s
  - `tool`（普通只读工具）：≥ 60s
  - `tool`（`web_search` 等外部计费检索）：≥ 900s（15 分钟）
- **生命周期与配额**：
  - 单会话最大活跃 Watch 数：默认 `20`；
  - 默认 `ttl_hours = 24`（`event` / 长期价格监控上限可设 `720` 小时 / 30 天，到期前可提醒主人是否续期）；
  - 单 Watch 每日 L2 语义判定次数上限（如默认 `24` 次/天），超限自动跳过 L2 并记告警。
- **自动熔断**：
  - 连续执行失败达到 `max_consecutive_errors`（默认 `5` 次）自动将 Watch 置为 `paused`，并发送一条低优事件通知主人排查，避免后台死循环报错。

---

## 7. 典型场景端到端走查

| 场景 | Sensor | L1 规则 | L2 语义 | Mode & 间隔 | 触发后 Proactive Loop 动作 |
| --- | --- | --- | --- | --- | --- |
| **本机 Codex 跑完汇报** | `local.process(pid=...)` | `process_exited` | 无（0 LLM） | `one_shot`，5s | 检查目标仓库 `git status` / `git diff --stat` 与日志末尾，汇总进展私聊汇报 |
| **盯 GitHub CI** | `tool("github_...", ...)` 或 `local.command("gh run view ...")` | `status == "completed"` | 无（0 LLM） | `one_shot`，30s | 若 `conclusion != "success"`，自动拉取失败 job 日志定位原因后汇报 |
| **老板飞书私聊** | `event(stream="message.inbound")` | `platform=="feishu" && is_private && sender_name contains "老板"` | 可选（判断紧急度） | `every` + 60s 冷却，实时 | 立即高优通知主人，并附消息摘要与建议回复方向 |
| **金价跌破 770 元** | `http(url=行情API, jsonpath="$.price")` | `lt(770)` | 无（0 LLM） | `edge`（回升>772 重置），5min | 推送当前金价、跌幅与触发时间 |
| **GLM-5.5 正式发布** | `tool("web_search", query="GLM-5.5 发布 智谱")` | `new_items`（URL 去重） | “是否确认智谱官方已正式发布 GLM-5.5” | `one_shot`，30min | 抓取官方公告整理核心特性、定价与开源情况，推送简报 |

---

## 8. 代码模块划分与接线点

```text
src/shiritaibot/
├─ watcher/
│  ├─ __init__.py          # WatcherManager: 生命周期、调度循环、事件接入、CRUD
│  ├─ models.py            # WatchSpec / SensorSpec / EvaluatorSpec / WatchRuntimeState (Pydantic)
│  ├─ sensors/
│  │  ├─ event.py          # 内部事件流订阅与预过滤
│  │  ├─ tool.py           # 只读 Tool / Plugin / MCP 采样器
│  │  ├─ http.py           # httpx + ETag + JSONPath / CSS / RSS / Regex 提取器
│  │  ├─ local.py          # psutil 进程、watchfiles 文件、受控 command
│  │  └─ webhook.py        # 临时回调 token 校验、限流与入站分发
│  └─ evaluator.py         # L1 声明式规则引擎 + L2 light/decide 语义判定
├─ proactive/__init__.py   # 新增 is_watch() 保护通道与 watch_session 路由恢复
├─ tools/builtin.py        # 注册 watch_create / list / update / cancel / test
├─ web/__init__.py         # 新增 POST /api/hooks/{watch_id} 与 WebUI 查看/管理接口
├─ app.py                  # 组装 self.watcher = WatcherManager(...) 并挂入根任务管理
└─ skill/builtin/proactive-watch/
   └─ SKILL.md             # 引导 Agent 选型、试跑与编写高质量 on_trigger 指令
```

---

## 9. 分期实施路线

### Phase 1：核心骨架 + 高频刚需闭环（MVP）
- 落地 `WatcherManager`、SQLite 持久化、状态机（`one_shot` / `edge` / `on_change`）与自动熔断/TTL。
- 落地 **L1 确定性 Evaluator** + **3 个最高频 Sensor**：`local`（`process` / `file` / `command`）、`http`、`event`（内部消息流）。
- 接入 `ProactiveEngine` 受保护通道，注册 `watch_create/list/update/cancel/test` 工具与 `proactive-watch` Skill。
- **验收标准**：完整跑通“本机进程退出汇报”、“老板飞书私聊提醒”、“行情 API 金价跌破阈值”三个端到端场景。

### Phase 2：开放世界与生态打通
- 落地 **`tool` Sensor**（复用 `web_search`、GitHub 插件及所有只读 MCP）。
- 落地 **L2 语义判定漏斗**（复用 `light` 路由 / `llm.decide` + 增量短路 + 每日预算限制）。
- 落地 **`webhook` Sensor**（FastAPI 动态端点 + Token 鉴权 + 幂等去重）。
- **验收标准**：完整跑通“GLM-5.5 发布语义监测”、“GitHub CI 盯盘”、“Codex `Stop` hook 推送回调”。

### Phase 3：可观测性与体验打磨
- WebUI 新增“监听（Watchers）”只读/管理面板（查看活跃监听、最近采样结果、触发历史、一键暂停/删除）。
- 支持导出/复用常见监听模板，以及监听到期前的续期提醒。
