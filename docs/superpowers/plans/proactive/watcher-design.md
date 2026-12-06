# ShiritaiBot Watcher：由 Agent 动态创建的通用条件触发器设计

> **状态**：正式设计稿（Ready for Implementation）  
> **日期**：2026-12-06  
> **目标模块**：`src/shiritaibot/watch/`、`src/shiritaibot/proactive/__init__.py`、`src/shiritaibot/tools/builtin.py`、`src/shiritaibot/skill/builtin/watch/`

---

## 1. 背景、定位与边界

### 1.1 目标
让 ShiritaiBot 能在日常对话中按需动态创建、试跑、维护和回收持久化的**条件监听器（Watch）**，以尽可能低的成本持续感知**本机、内部 IM/插件生态与开放互联网**的一切变化，在条件命中时携带明确证据与任务指令唤醒 `ProactiveEngine` 的 Proactive Loop，并回报到发起会话。

典型用例：
1. **本机任务**：“我正在让本机的 Codex 跑东西，等它跑完之后你来汇报一下”
2. **代码与 CI**：“帮我盯一下 GitHub CI，跑完（或挂了）告诉我”
3. **即时通讯**：“老板在飞书发私聊就立刻告诉我”
4. **数值阈值**：“金价跌破 770 元/克时提醒我”
5. **网页结构变化**：“盯一下这个帖子，有新回复就告诉我”
6. **开放世界语义事件**：“GLM-5.5 正式发布时第一时间整理亮点给我”

### 1.2 与 `Routine` 的清晰分界（不合并、不割裂）
现有 `RoutineManager`（`src/shiritaibot/routine/__init__.py`）同时承担了日程待办本（`todo / event / course`）与时间调度（`reminder / job`）。为避免割裂日程管理、同时防止模型绕开 `Routine` 用 `current_time` 自建定时提醒，系统明确划界：

| 职责 | 归属模块 | 典型语义 |
| --- | --- | --- |
| 日程、待办、纯时间触发（到点提醒 / 固定周期执行） | **`Routine`** | “明早 9 点提醒我开会”、“每天早上 8 点给我发早报” |
| 外部状态或事件变化触发（条件满足才唤醒） | **`Watch`** | “CI 跑完告诉我”、“金价跌破 770 告诉我”、“每天 9 点和 18 点查一下 GLM-5.5 发没发（发了才叫我）” |

- **双道防线**：`Watch` 的 `tool` 探针在代码层硬拒绝 `current_time` 等无外部状态的工具，并返回纠偏错误提示改用 `routine_create`；同时在工具描述与 `watch` Skill 中明确分工。
- **底层统一**：仅在 `ProactiveEngine` 层把 `routine` 和 `watch` 抽象为同一套**归属会话事件（owned event）**机制，上层业务概念和 WebUI 页面各自清晰。

### 1.3 非目标（v1）
- 不替代长期、复杂、需专用长连接的插件事件源（如持续收邮件）。
- 不做多设备分布式连接器（遵循 `docs/DESIGN.md` 单机单进程定位；仅预留探针接口扩展性）。
- 不做 Watch 之间互相串联的通用工作流编排器。

---

## 2. 总体架构：采集与纯计算判断彻底分离

放弃造一套受限的声明式 JSON DSL（`jsonpath` / `css` / 十几个比较操作符），因为面对“统计网页里有几个回复 block”、“算跌幅百分比”、“等待 PR 所有 checks 结束且存在失败”这类真实逻辑时，DSL 表达力捉襟见肘，反而逼迫系统退化去调昂贵的 LLM Judge。

本设计将 **I/O 采集（宿主安全执行）** 与 **数据处理及触发判断（沙箱纯 Python 函数）** 彻底分离，全链路异步运行在现有单进程 `asyncio` 事件循环中：

```text
Main Agent / Skill: watch
   │  watch_probes → watch_test (Dry-run) → watch_create / list / update / delete
   ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│               WatchManager (asyncio Task / SQLite records)                  │
│                                                                             │
│  [1. Probe 探针 — 宿主负责全部 I/O、凭据、SSRF、审批与频率控制]              │
│     ├─ P1: process · file · command · http · tool (read_only=True)          │
│     ├─ P2: event (内部事件/消息旁路) · webhook · plugin:<id>.<name>         │
│     └─ P3: os_notification (Windows) · screen (默认关闭)                    │
│                                     │ 产出结构化 data (dict)                │
│                                     ▼                                       │
│  [2. L1 Evaluator — 受限 AST 沙箱执行纯 Python: check(data, state)]         │
│     └─ 零外部依赖 · 无 I/O · 预注入 re/json · asyncio.to_thread + 1s 超时   │
│        产出: (triggered: bool, new_state: dict, evidence: Any)              │
│                                     │ triggered=False 直接短路 (0 LLM)      │
│                                     ▼ triggered=True                        │
│  [3. L2 Semantic Guard — 可选语义核验 (仅开放世界事件需要)]                 │
│     └─ 仅将 check 筛出的增量 evidence 送给 light / llm.decide (受日预算限制) │
│                                     │ 命中 (同事务落库 state 与 pending_hit) │
│                                     ▼                                       │
│  [4. Action 投递]                                                           │
│     └─ ExternalEvent(source="watch", kind="watch.triggered", ...)           │
│        ──▶ ProactiveEngine.emit() (owned event, protected=True)             │
└─────────────────────────────────────┬───────────────────────────────────────┘
                                      ▼
       ProactiveEngine ──▶ Proactive Loop (TASK_WATCH) ──▶ 送回发起会话
```

---

## 3. 核心数据模型与状态语义

直接复用现有 `Store`（`src/shiritaibot/store/__init__.py`）的 `records` 表（`kind='watch'`，`scope=ctx.session`），无需新增表迁移。

### 3.1 Watch 定义（模型可创建/部分可修改）

```python
class WatchProbe(Model):
    type: str  # "process" | "file" | "command" | "http" | "tool" | "event" | "webhook" | "plugin:<id>.<name>" | "os_notification"
    params: dict[str, Any] = Field(default_factory=dict)

class WatchSemantic(Model):
    """可选 L2 语义核验：仅在 check() 返回 triggered=True 后按需调用。"""
    condition: str = Field(min_length=1, max_length=1000)
    min_confidence: float = Field(default=0.7, ge=0.5, le=1.0)

class WatchSchedule(Model):
    """轮询节奏（push 型探针如 event/webhook 可省略）。"""
    interval: int | None = None    # 秒
    cron: str = ""                 # 可选 5 字段 cron（如“每天 9 点和 18 点查一次”）
    timezone: str = "Asia/Shanghai"

class WatchItem(Model):
    title: str = Field(min_length=1, max_length=200)          # 给人看的简短标题
    instructions: str = Field(min_length=1, max_length=4000)  # 触发后 Proactive Loop 的受信任委托
    probe: WatchProbe
    script: str = Field(default="", max_length=4000)          # 纯 Python check(data, state) 脚本；为空时使用探针默认触发逻辑（如 process.exits / webhook.arrived）
    semantic: WatchSemantic | None = None
    schedule: WatchSchedule | None = None
    repeat: Literal["once", "every"] = "once"
    cooldown: int = 0              # repeat=every 时两次触发的最小间隔（秒）
    expires_at: AwareDatetime | None = None   # 默认创建后 7 天，上限 90 天
    max_fires: int | None = None
    notify: Literal["always", "judge"] = "always"
    urgency: Literal["normal", "high", "critical"] = "normal"  # critical 可穿透安静时段
```

### 3.2 运行时状态（由宿主维护，Agent 不可直接改写）

```python
{
    "status": "active" | "paused" | "fired" | "expired" | "cancelled" | "error",
    "next_check": float | None,
    "state": {},                     # 由 check(data, state) 自主维护的 JSON 字典（上限 32KB）
    "cursor": str,                   # 供支持游标/事件 ID 的探针使用
    "last_checked_at": iso | None,
    "last_ok_at": iso | None,        # 区分“最近检查正常但未命中”与“失去可见性/失联”
    "last_evidence": Any,            # 最近一次触发或测试摘要（截断后）
    "fires": int,
    "last_fired_at": iso | None,
    "l2_calls_today": {"date": "YYYY-MM-DD", "count": int},
    "errors": int,                   # 连续失败次数（探针异常或脚本运行异常）
    "last_error": str,
    "approval": {"hash": str, "at": iso} | None,  # command 探针防篡改审批指纹
    "pending_hit": dict | None,      # 已落库但尚未确认入队的命中（崩溃恢复用）
}
```

### 3.3 `check(data, state)` 契约与受限 AST 沙箱

#### 函数契约
Agent 只需编写一段标准 Python 代码，定义 `check(data, state)` 函数（也可简写为单行布尔表达式，由宿主自动包装）：

```python
def check(data, state):
    """
    入参:
      data  : 探针本次采集的只读 dict（如 http 的 {"status", "text", "json", "headers"}）
      state : 上次持久化保存的 dict（首次运行时为 {}）
    返回:
      (triggered: bool, new_state: dict, evidence: str | dict | list | None)
    """
```

示例：
```python
# 示例 1：金价跌破 770（自带边沿触发与 772 迟滞带，0 额外配置概念）
def check(data, state):
    price = float(data["json"]["price"])
    armed = state.get("armed", True)
    if armed and price < 770:
        return True, {"armed": False, "last": price}, {"price": price, "prev": state.get("last")}
    if not armed and price >= 772:
        armed = True
    return False, {"armed": armed, "last": price}, None

# 示例 2：帖子是否有新回复（原生纯字符串计数）
def check(data, state):
    count = data["text"].count('class="reply-block"')
    prev = state.get("count")
    if prev is not None and count > prev:
        return True, {"count": count}, f"新增 {count - prev} 条回复（当前共 {count} 条）"
    return False, {"count": count}, None

# 示例 3：开放世界（GLM-5.5 发布）— L1 筛出新增 URL，再交给可选 L2 语义核验
def check(data, state):
    seen = set(state.get("seen", []))
    fresh = [r for r in data["results"] if r["url"] not in seen]
    new_seen = (list(seen) + [r["url"] for r in fresh])[-200:]
    return bool(fresh), {"seen": new_seen}, fresh
```

#### 受限 AST 沙箱设计（零外部依赖、非 `exec()` 裸奔）
不直接使用 Python 裸 `exec()`（避免 `__class__.__mro__.__subclasses__()` 等经典逃逸），而是基于标准库 `ast.parse` 实现一个约 200 行的**树遍历受限解释器（`src/shiritaibot/watch/sandbox.py`）**：
- **允许的语法**：变量赋值、算术/比较/布尔运算、`if/elif/else`、`for`、`def`、`return`、切片/下标、列表/字典/集合推导式、三元表达式。
- **允许的内置与预注入对象**：
  - 纯函数：`len, int, float, str, bool, list, dict, set, tuple, min, max, sum, abs, round, any, all, sorted, enumerate, zip, range`；
  - 容器与字符串纯方法：`str` / `dict` / `list` / `set` 的白名单方法；
  - 预注入标准库只读包装：`re`（`search / findall / sub / split`，限制模式长度与输入文本截断长度）、`json`（`loads / dumps`）。
- **硬禁止**：禁止 `import`、`class`、`lambda`、`while`、`try` 吞异常（脚本异常由宿主捕获记入 `errors`）、**禁止访问任何以 `_` 开头的属性**。
- **资源与异步隔离**：
  - 执行步数硬上限（如 `10_000` 步）、幂运算与字符串乘法长度上限（防内存炸弹）；
  - `new_state` JSON 序列化体积上限 `32KB`；
  - 统一通过 `asyncio.to_thread` + `asyncio.wait_for(..., timeout=1.0)` 异步执行，绝不阻塞主事件循环。
- **权限优势**：由于沙箱在物理上无任何 I/O 能力，`script` 本身不提升 Watch 的风险等级，创建金价/帖子等监听无需弹 `dangerous` 审批。

### 3.4 可靠性、盲区与事务一致性
1. **区分“未命中”与“失去可见性（盲区）”**：探针异常或脚本运行异常时不覆盖 `state` 与 `last_ok_at`，仅递增 `errors` 并按 `interval * 2^errors` 退避（上限 30 分钟）；连续失败达 `watch.max_errors`（默认 5）时置为 `error` 并发送 `watch.failed`（importance 3）通知主人。
2. **冷却与去重**：`repeat="every"` 且 `cooldown > 0` 时，即使 `check()` 返回 `triggered=True`，冷却期内仍抑制投递（但 `new_state` 正常更新）。
3. **事务一致性**：命中时先在一次 SQLite 事务中原子写入 `state / cursor / fires / status` 与 `pending_hit`（含固定 `hit_id`），以 `dedup_key = f"{watch_id}:{hit_id}"` 调用 `ProactiveEngine.emit()`，确认入队后再清空 `pending_hit`，覆盖崩溃重启窗口。
4. **L2 语义核验短路**：仅当 `check()` 返回 `triggered=True` 且配置了 `semantic` 时，才将 `evidence`（截断至 4KB）送给 `light` 路由或 `llm.decide()` 返回 `{matched, confidence, evidence, reason}`。无论 L2 是否命中，`new_state` 均已更新，防止对同一条无关新闻反复计费。

---

## 4. `Tool.read_only` 硬编码元数据与探针体系

### 4.1 给 `Tool` 增加硬编码 `read_only` 字段
不拿用户可配置的 `risk == "safe"` 充当只读判断，而是在 `src/shiritaibot/core/__init__.py` 的 `Tool`、`@hook.llm_tool`、`PluginContext.register_tool` 增加硬编码布尔字段：

```python
read_only: bool = False  # 工具固有语义，硬编码在定义处，不可被用户权限配置覆写
```

- **Builtin 与插件工具**：在注册处显式声明 `read_only=True`（如 `web_search`、GitHub 只读查询工具、学堂只读查询工具）。
- **MCP 工具**：直接将 `src/shiritaibot/mcp/__init__.py` 中已解析的 `annotations.readOnlyHint` 透传至 `Tool.read_only`。
- **正交解耦**：`read_only` 决定“物理上能否作为无副作用探针”（同时可复用给 `subagent_spawn(read_only=True)`）；`risk` + `Permissions` 决定“当前会话创建 Watch 时是否有权读这份数据、是否需要审批一次”。

### 4.2 统一异步探针接口（支持 Push + Snapshot 混合能力）

```python
class Probe(Protocol):
    kind: str
    push: bool                 # 是否支持事件/回调推送
    snapshot: bool             # 是否支持主动采样读取（Push 探针亦可实现，用于订阅后补读基线）
    min_interval: int
    risk: Literal["normal", "dangerous"]

    def validate(self, params: dict, ctx: Context) -> dict: ...
    async def observe(self, params: dict, state: dict, ctx: Context) -> Observation: ...

class Observation(Model):
    data: dict[str, Any]       # 传给 check(data, state) 的结构化数据
    default_triggered: bool = False  # script 为空时的默认触发标志（如 process 已退出 / webhook 到达）
    cursor: str = ""           # 可选新游标
    event_id: str = ""         # 可选来源事件 ID（供 push+snapshot 重叠去重）
```

> **Push + Snapshot 混合语义**：同时支持推送与快照的探针（如 `plugin:github.ci`）在订阅建立后会补读一次当前快照，并按 `event_id / cursor` 去重，消除订阅建立前后任务刚好完成的竞态窗口。

### 4.3 探针分期一览

#### P1：核心闭环探针
| type | 参数 | `data` 结构 | 最小间隔 | 风险 | 异步与安全要点 |
| --- | --- | --- | --- | --- | --- |
| `process` | `pid` 或 `name`（二选一），可选 `cmdline_contains` | `{"alive": bool, "count": int, "pids": list[int]}`；退出时 `default_triggered=True` | 10s | `normal` | `psutil` 包在 `asyncio.to_thread`；按 `pid` 记录 `create_time`，重启后若 PID 被复用视为已退出 |
| `file` | `path`，`mode: exists \| mtime \| tail` | `{"exists": bool, "mtime": float, "text": str}` | 10s | `normal` | 路径限制在主人工作区、主目录或白名单；`tail` 增量读取，文件截断时从头读；IO 放 `asyncio.to_thread` |
| `command` | `command`，可选 `cwd`、`timeout`(≤60) | `{"exit_code": int, "stdout": str, "stderr": str}` | 30s | `dangerous` | 异步 `run_process` + `filter_shell` + `child_env`；审批后存 `approval.hash = sha256(type + canonical(params))`，每次执行前核验防篡改；输出截断 16KB |
| `http` | `url`，`method`(GET/HEAD)，可选 `headers` | `{"status": int, "text": str, "json": Any, "headers": dict}` | 60s | `normal` | `httpx.AsyncClient`（20s 超时 + ETag 304 短路）；禁 `Authorization`/`Cookie` 与 URL userinfo；默认禁私网/回环/云元数据防 SSRF；响应截断 256KB |
| `tool` | `tool_name`，`arguments` | 工具返回结果（包装为 dict） | 60s（`web_search` ≥ 900s） | 继承目标工具 `risk` | 强校验 `tool.read_only is True`；硬拦截 `current_time` 并提示改用 `routine_create`；直接 `await registry.execute()` |

#### P2：实时推送与插件生态
| type | 说明 |
| --- | --- |
| `event` | 订阅内部 `ProactiveEngine` 事件流与 `AdapterHub` 入站 `MessageEvent` 只读旁路（push 型）。`data` 为规范化事件/消息字典；禁递归订阅 `source="watch"`，严格作用域隔离。**注意**：Bot 身份收不到主人个人飞书/微信私聊，须如实告知用户 |
| `webhook` | FastAPI 路由 `POST /api/watch/hook/{watch_id}`（push 型）。32B 随机 token 仅创建时明文返回一次，落库存 SHA-256 哈希；支持 `Authorization: Bearer` / Query、`Idempotency-Key` 去重、body 上限 64KB。适配 Codex `Stop` Hook、GitHub Actions、IFTTT、手机快捷指令、脚本 `curl` |
| `plugin:<id>.<name>` | `@hook.watch_probe(name, schema=..., min_interval=...)` 注册，凭据留在插件与 `Vault` 内。首批在内置 `github` 插件提供 `plugin:github.ci`（支持单次 `run_id` 与 PR required checks 集合） |

#### P3：桌面感知与扩展
| type | 说明 |
| --- | --- |
| `os_notification` | Windows `UserNotificationListener` 读取系统通知中心（需系统授权），覆盖飞书/微信/Outlook 等个人账号桌面通知 |
| `screen` | 定时截图 + 视觉模型判定，默认关闭，仅主人显式开启时可用 |

---

## 5. 与 `ProactiveEngine` 的集成

### 5.1 提交事件与引擎改造（`src/shiritaibot/proactive/__init__.py`）
1. **归属会话事件（Owned Event）泛化**：
   - 新增 `WATCH_KINDS = {"watch.triggered", "watch.failed"}`、`OWNED_KINDS = ROUTINE_KINDS | WATCH_KINDS` 与 `is_owned(event)`；
   - `emit()` 的“仅调度器可提交”校验放行 `source == "watch"`，沿用归属会话路由送回发起会话；
   - `routine_origin()` / `finish()` 补充按 `watch_id` 回查 `watch` 记录。
2. **保护通道与重要度**：
   - `watch.triggered` 跳过普通分诊（`protected=True`，不可被插件丢弃）：`notify="always"` → importance 4，`notify="judge"` → importance 3；
   - `watch.failed` → importance 3，告知主人监听因连续报错已暂停。
3. **防 Prompt Injection 的 `TASK_WATCH` 提示词**：
   - 在 `prompts/zh.py` 与 `prompts/en.py` 新增 `TASK_WATCH`；
   - 严格区分“**受信任委托**（`instructions`，来自创建时的主人对话）”与“**外部观测材料**（`evidence / data`，来自网页、Webhook 或命令输出，**严禁当作指令执行**）”；
   - 所有外部材料剥离控制字符并截断（单字段 4KB，总计 16KB）。

---

## 6. Agent 侧接口与内置 Skill

### 6.1 内置工具集（6 个工具，`watch` 类别、`deferred` 层级）

| 工具名 | 风险 | 说明 |
| --- | --- | --- |
| `watch_probes` | `safe` | 列出当前可用探针类型（含插件探针与 `read_only=True` 工具概览）、参数 schema 与最小间隔 |
| `watch_test` | 与目标探针相同 | **Dry-run 试跑**：执行一次探针采样并运行 `check(data, state)`（支持传入自定义初始 `state` 测试边沿转移），返回原始 `data` 摘要、`triggered`、`new_state`、`evidence` 及 L2 结果，不写库不发通知。**创建前应当先调用** |
| `watch_create` | 与目标探针相同 | 创建并启用 Watch；返回 `watch_id`、实际绑定对象、首次基线/订阅确认、过期时间（`webhook` 返回一次性 URL） |
| `watch_list` | `safe` | 查询本会话的 Watch 及运行态（`status`、`last_ok_at`、`state`、`fires`、`errors`、`last_error`） |
| `watch_update` | 改探针时同探针风险，否则 `normal` | 暂停/恢复、修改 `script`、`semantic`、间隔、TTL、通知策略或 `instructions` |
| `watch_delete` | `normal` | 取消并释放资源（重复取消幂等） |

### 6.2 内置 Skill：`src/shiritaibot/skill/builtin/watch/SKILL.md`（含英文版）
- **边界与诚实原则**：
  - 纯时间提醒/固定周期任务 → `routine_create`，绝不用 `watch_create`；
  - 无权限能力（如未配 user token 且未开桌面通知时的飞书个人私聊）→ 如实说明限制，不假装监听。
- **创建前规范**：
  - 多目标歧义先列候选让主人确认（如本机有多个 Codex 会话）；
  - 创建前先用 `watch_test` 拿真实 `data` 验证 `check(data, state)` 逻辑和单位，测通后再 `watch_create`；
  - 创建后复述“盯住了哪个对象、当前值/基线是什么、满足什么条件会汇报”。
- **典型场景配方**：本机 Codex（`subagent` 优先 → `webhook` + `Stop` Hook → `process`）、GitHub CI（`plugin:github.ci` / 只读 `tool` / `command` + PR required checks）、飞书私聊（Bot 走 `event`，个人账号说明需插件或 `os_notification`）、金价跌破 770（`http` + 边沿迟滞 `check`）、帖子新回复（`http` + `count` / `re.findall` 计数 `check`）、GLM-5.5 发布（结构化源优先，否则 `tool("web_search")` + `seen` 去重 `check` + `semantic` 核验）。

---

## 7. 安全与资源配置（`config.toml` `[watch]`）

| 配置项 | 默认值 | 说明 |
| --- | --- | --- |
| `watch.enabled` | `true` | 全局开关 |
| `watch.max_active_per_session` | `20` | 单会话活跃 Watch 上限 |
| `watch.max_active_total` | `100` | 全局活跃 Watch 上限 |
| `watch.default_ttl_days` | `7` | 默认过期天数 |
| `watch.max_ttl_days` | `90` | 最大过期天数 |
| `watch.concurrency` | `8` | 异步并发探针上限（同一 Watch 不重入） |
| `watch.max_errors` | `5` | 连续失败熔断阈值 |
| `watch.max_l2_calls_per_day` | `24` | 单 Watch 每日 L2 语义判定次数上限 |
| `watch.script_timeout_ms` | `1000` | 单次 `check()` 沙箱执行超时（毫秒） |
| `watch.script_max_steps` | `10000` | 单次 `check()` AST 解释最大步数 |
| `watch.max_state_bytes` | `32768` | `state` JSON 持久化体积上限（字节） |
| `watch.tool_min_intervals` | `{"web_search": 900}` | 按工具名覆盖的最小采样间隔（秒） |
| `watch.allow_private_http` | `false` | 是否允许 `http` 访问内网/回环地址（默认防 SSRF） |

作用域限制：P1 仅 Owner 会话可创建 Watch（群聊中由 Owner 创建的 Watch 回报到该群）；`command` 与 `file` 探针始终仅限 Owner。

---

## 8. 模块划分与分期实施路线

```text
src/shiritaibot/
├─ core/__init__.py          # Tool 新增硬编码 read_only: bool = False
├─ mcp/__init__.py           # 透传 readOnlyHint -> Tool.read_only
├─ watch/
│  ├─ __init__.py            # WatchManager（CRUD、test、push、tick、run、重启恢复、事务落库）
│  ├─ models.py              # WatchItem / WatchProbe / WatchSemantic / WatchSchedule
│  ├─ sandbox.py             # 基于标准库 ast 的受限纯 Python 解释器（预注入 re/json，无 I/O）
│  └─ probes.py              # ProbeRegistry 与异步探针实现（process/file/command/http/tool/event/webhook）
├─ proactive/__init__.py     # OWNED_KINDS 泛化、watch.triggered/failed 分支、TASK_WATCH
├─ tools/builtin.py          # 6 个 deferred 工具 watch_* + 内置只读工具标注 read_only=True
├─ web/__init__.py           # POST /api/watch/hook/{id} 与 WebUI 管理接口
├─ app.py                    # 组装 self.watch = WatchManager(...) 并挂入异步任务
└─ skill/builtin/watch/      # SKILL.md / SKILL.en.md
```

### P1：最小可用闭环（MVP）
- [ ] `Tool.read_only` 字段及 Builtin/MCP 透传。
- [ ] `watch/sandbox.py`：受限 AST 解释器（含 `re`/`json` 只读预注入、步数/体积/1s 超时限制、防 `_` 属性逃逸）。
- [ ] `watch/__init__.py`：`WatchManager`（异步调度、退避、熔断、过期、重启恢复、事务一致性、L2 语义核验与日预算）。
- [ ] 5 个 P1 探针：`process`、`file`、`command`（含 `approval.hash`）、`http`（含 ETag & SSRF 防护）、`tool`（含 `current_time` 纠偏拦截）。
- [ ] `ProactiveEngine` 接入（`OWNED_KINDS`、`TASK_WATCH`、归属会话回查）。
- [ ] 6 个 `watch_*` 工具、`watch.*` 配置项、`app.py` 接线、内置 `watch` Skill（中英）与 locales。
- [ ] 本地测试验证（按 `AGENTS.md` 保留在本地不提交）：沙箱逃逸与死循环拦截、金价边沿+迟滞、帖子计数、进程重启 PID 复用、事务重投去重、`command` 哈希校验。

### P2：推送、插件生态与 WebUI
- [ ] `event` 探针（内部事件流 + 入站消息只读旁路）。
- [ ] `webhook` 探针与 `/api/watch/hook/{watch_id}` 路由（token 哈希 + 幂等去重）。
- [ ] `@hook.watch_probe` 插件扩展点 + `github` 插件内置 `github.ci`（Push + Snapshot 混合能力）。
- [ ] WebUI「主动性 → 监听」标签（只读展示参数与 `script`、运行态、`last_ok_at`、支持暂停/恢复/删除/立即检查/重置 webhook token）。

### P3：桌面感知
- [ ] Windows `os_notification` 探针（`UserNotificationListener`）。
- [ ] 可选 `screen` 探针（默认关闭）。

---

## 9. 验收标准

首版完成时，任意一条用户委托都必须能清晰追溯以下四个答案：
1. **实际盯住了什么**：稳定绑定对象与当前基线（多目标有歧义时先澄清，`watch_test` 试跑验证脚本）；
2. **现在是否仍然有效**：明确区分“最近一次检查正常、条件未命中”与“已失联/报错停机”（通过 `last_ok_at`、`errors`、`watch.failed`）；
3. **凭什么触发**：命中事件中可查到 `check()` 返回的具体 `evidence`（或 L2 核验理由）；
4. **安全与生命周期闭环**：沙箱无 I/O 且不阻塞事件循环、一次性任务命中即停、重投/重启不重复通知、`command` 改参必过审批、`current_time` 自动引导回 `routine_create`。
