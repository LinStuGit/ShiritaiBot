# ShiritaiBot 工具注入优化设计方案（Codex 实现规格书）

> **目标读者**：Codex / 开发者
>
> **状态**：Phase 1–3 已实现。Phase 4 为可选的后续增强。
>
> **目标**：将 Agent Work 模式单轮工具注入开销从 **~9,500+ tokens（62 个内置工具 + 插件 + MCP）** 压降至 **~1,500–2,500 tokens（降幅 75%–85%）**，彻底消除 MCP/插件扩展带来的“工具税”，同时 **100% 保持现有 Prompt Cache 命中率、权限/审批粒度与工具名向后兼容**。

---

## 1. 背景与现状实测

当前 [agent/\_\_init\_\_.py](../src/shiritaibot/agent/__init__.py) 在 Agent Work 模式中通过 `self.registry.specs(ctx)`（[tools/\_\_init\_\_.py](../src/shiritaibot/tools/__init__.py)）将所有非 `deny` 工具的完整 JSON Schema 全量注入请求体。

使用 `shiritaibot.tokens.count_tool_tokens`（`o200k_base`）实测，仅内置工具（未计插件与 MCP）现状如下：

- **总数**：62 个内置工具，共 **9,512 tokens（zh）/ 9,260 tokens（en）**。
- **分组占比（zh）**：
  - `qq_*`：23 个工具，**3,343 tok (35.1%)**（只要连了 OneBot，`can_operate_account` 就在所有主人 Agent 会话含 WebUI 中全量注入）
  - `memory_*`：5 个工具，**1,336 tok (14.0%)**（单个 `memory_save` 占 672 tok）
  - `subagent_*`：6 个工具，**1,151 tok (12.1%)**（`subagent_spawn` 358、`subagent_start` 260、`subagent_instances` 227）
  - `skill_*`：7 个工具，**947 tok (10.0%)**（除 `skill_read` 153 tok 外，6 个低频管理类工具占 794 tok）
  - `kb_*`：5 个工具，**746 tok (7.8%)**
  - `routine_*`：4 个工具，**603 tok (6.3%)**
  - `meme_*`：3 个工具，**319 tok (3.4%)**
  - 其余 9 个工具：`history_query`(298)、`update_plan`(173)、`shell`(128)、`group_context_query`(102)、`proactive_recall`(93)、`feishu_file_send`(90)、`web_search`(87)、`artifact_read`(63)、`current_time`(33)，共 **1,067 tok (11.2%)**。
- **插件与 MCP 叠加**：所有已启用插件与 MCP Server 工具（[mcp/\_\_init\_\_.py](../src/shiritaibot/mcp/__init__.py) 允许单工具描述最长 2,000 字符）同样全量注入。

---

## 2. 核心设计原则（不可违背的约束）

1. **Prompt Cache 前缀零破坏**：
   - 传给 Provider 的 `tools` 数组在单次会话/多轮调用中必须保持**静态、确定性排序**，确保 [llm/\_\_init\_\_.py](../src/shiritaibot/llm/__init__.py) 中 Anthropic 的 `tools[-1]` `cache_control` 断点与 OpenAI/Gemini 的前缀缓存稳定命中。
   - 按需检索到的延迟工具 Schema 通过对话尾部的 `tool_result` 返回，**不得**中途动态修改请求头部的 `tools` 列表。
2. **权限、风险与审批模型零绕过**：
   - **不合并破坏权限粒度的工具**：保留 `qq_*`、`kb_*`、`routine_*`、`skill_*`、`meme_*` 等独立工具名与独立 `risk`，避免破坏用户已配置的 `policy.tools` 白/黑名单与审批级别。通过 **Deferred Loading** 让低频工具以极低索引成本存在，而非强行改名合并。
   - `tool_search` 只返回 `permissions.decision(ctx, tool) != "deny"` 的工具；`tool_call` 必须复用 `ToolRegistry` 完整的校验、权限、审批（含 `InteractionRequired` 透传）、超时、脱敏与 hooks 链路。
3. **跨 Provider 通用优先**：
   - 客户端通用 `tool_search` + `tool_call` 机制适用于所有 Provider（Anthropic、OpenAI Responses/Chat Completions、Gemini、中转站、本地模型）。
   - Provider 原生 `defer_loading` 作为可选增强层（Phase 3），默认不强依赖特定厂商协议。
4. **小工具集零开销自动退化**：
   - 当某会话/子代理的可用工具总数不超过阈值（默认 `16`）或延迟工具数 `<= 2` 时，自动跳过延迟模式、直接全量展开普通工具，不注入 `tool_search`/`tool_call`。
5. **中英双语同步**：
   - 所有新增或修改的提示词、工具描述、报错文案遵循 `docs/I18N.md`，`zh` 与 `en` 同步更新。

---

## 3. 分阶段实施规格

建议按 **Phase 1 → Phase 2 → Phase 3 → Phase 4** 顺序实现（Phase 1–3 为必做核心，Phase 4 为可选协议增强）。

---

### Phase 1：Schema 瘦身 + 精简描述 + 细粒度可用性门控

> 预计单阶段即可将全量工具从 9,512 tok 降至 ~5,000 tok，同时显著降低 `core` 常驻工具与 `tool_search` 返回结果的体积。

#### 1.1 模型侧 Schema 剥离纯校验样板

- **位置**：[src/shiritaibot/core/\_\_init\_\_.py](../src/shiritaibot/core/__init__.py) 中的 `Tool.spec()`。
- **改动**：
  - 保留 `Tool.schema` 原样供 `ToolRegistry.execute` 中的 `Draft202012Validator` 做完整服务端校验。
  - 在 `Tool.spec()` 生成发给 LLM 的 `parameters` 时，新增递归清洗函数 `compact_schema(schema: dict) -> dict`（在 `localize(self.schema)` 之后执行）：
    - 移除顶层与嵌套对象中的 `"additionalProperties": False`（服务端仍严格校验）。
    - 移除字符串上的 `"minLength": 1` 与纯防御性 `"maxLength"`（如 `16000`、`2000`、`500`、`200`、`100`）；保留语义有意义的约束（`enum`、`type`、`required`、`items`、`properties`、`anyOf`、`pattern`、`minimum`/`maximum` 中表达业务范围的如 `limit`）。
    - 移除空 `"required": []`（如 Provider 接受省略，或在 OpenAI/Anthropic/Gemini 序列化时确认兼容性；若某协议要求 `properties` 存在则保留 `"properties": {}`）。
    - 若某对象/数组字段仅剩 `maxItems` 且非强业务语义，可保留或视体积移除（建议移除 `maxItems`）。
- **验证要求**：确认 Anthropic / OpenAI Chat Completions / OpenAI Responses / Gemini 四条协议路径在剥离后均通过现有序列化测试。

#### 1.2 Top 胖工具描述瘦身（中英双语）

将“长篇使用手册”从工具 `description` 中移出，压缩为 **1–2 句核心语义 + 必要参数区分**；详细约束下沉到服务端校验报错信息中（例如 `memory_save` 缺少 `entity_kind` 或未建实体时，服务端已有清晰报错提示）。

重点精简对象（需同步修改 `zh` 与 `en` i18n catalog）：

| 工具 | 现状 desc tok | 目标 desc tok | 精简要点 |
| :--- | :---: | :---: | :--- |
| `memory_save` | 239 | ≤ 90 | 保留 `entity/fact/event` 三类区别、绝对时间要求与 `evidence` 原文摘录要求；删去重复解释（参数 `description` 与主 `description` 高度重复） |
| `history_query` | 215 | ≤ 80 | 保留“搜旧聊天关键词 / 传 `message_seq` 看上下文 / 留空浏览当前会话”三点，删除举例赘述 |
| `subagent_spawn` | 206 | ≤ 85 | 保留“免配置临时内置子代理、异步返回 ID、默认继承权限、`read_only`/`tools`/`skills` 仅收紧、`subagent_send` 续接、启动后结束本轮” |
| `subagent_instances` | 199 | ≤ 60 | 删除逐个枚举 Codex/Claude Code/DeepSeek Harness/Antigravity 配置字段的长段落（工具返回值本身已包含结构化 `permissions` 字段） |
| `subagent_start` | 195 | ≤ 75 | 精简重复的生命周期说明 |
| `kb_import` | 157 | ≤ 65 | 精简描述，去掉重复参数说明 |
| `memory_search` / `memory_resolve` | 109 / 103 | ≤ 55 | 去重与参数说明重叠的内容 |
| `qq_*` 公共参数 | 重复 23 次 | 极简短语 | `tools.qq.param.adapter` → `"OneBot 实例 id（可选）"`；`tools.qq.param.chatTarget` 压缩至 1 句；`tools.qq.param.messageId` → `"QQ 消息 ID"` |

#### 1.3 细化 `available(ctx)` 门控

1. **`qq_*`（[src/shiritaibot/tools/qq.py](../src/shiritaibot/tools/qq.py)）**：
   - 新增辅助判定：
     - `is_qq_group_session(ctx)`：当前会话为 `group:` 且属于 OneBot 实例。
     - `is_qq_session(ctx)`：当前会话为 OneBot 私聊或群聊。
   - 纯群聊管理工具（`qq_group_ban`、`qq_group_kick`、`qq_group_invite`、`qq_group_members`、`qq_notice_send/delete/list`、`qq_essence_add/delete/list`）：
     - 在非 QQ 会话或私聊会话中仍可通过 **Phase 2 的 `deferred` 发现**（满足主人跨端从 WebUI 管理 QQ 群的需求），**不再作为 `core` 常驻注入**。
     - 如果当前没有任何 OneBot 实例连接（`not connected(ctx)`），保持完全不可用（现有逻辑）。
2. **`subagent_start` / `subagent_instances`（[src/shiritaibot/tools/builtin.py](../src/shiritaibot/tools/builtin.py)）**：
   - 当配置中没有任何已启用的子代理实例（`not any(i.enabled for i in app.config.value.subagents)`，以实际配置字段名为准）时，`subagent_start` 与 `subagent_instances` 的 `available` 返回 `False`（`subagent_spawn` 仍可用）。
3. **`kb_*`（[src/shiritaibot/knowledge/tools.py](../src/shiritaibot/knowledge/tools.py)）**：
   - 保持 `kb_*` 全部归入 Phase 2 `deferred`（无需为了空库检查在同步 `available(ctx)` 里做异步 DB 查询）。

---

### Phase 2：客户端通用 Deferred Loading + `tool_search` / `tool_call`（核心架构）

> 借鉴 Claude Code 的 `tool_search`、Codex 的 `namespace` 分组索引与 Antigravity 的渐进式披露，在 `ToolRegistry` 层实现跨所有 Provider 的通用延迟加载。

#### 2.1 `Tool` 数据结构扩展

在 [src/shiritaibot/core/\_\_init\_\_.py](../src/shiritaibot/core/__init__.py) 的 `Tool` dataclass 中新增三个带默认值的字段（完全向后兼容所有插件与现有调用方）：

```python
@dataclass(slots=True)
class Tool:
    ...
    # "core": 常驻直出 schema；"deferred": 默认延迟，通过 tool_search 发现、tool_call 执行
    tier: str = "core"
    # 用于延迟目录分组与检索加权，如 "qq"、"skill"、"kb"、"routine"、"meme"、"subagent"、"plugin:<id>"、"mcp:<id>"
    category: str = ""
    # 可选的一句话简述（i18n key 或纯文本），用于延迟目录与检索；留空时自动截断 description 首句
    brief: str | Text = ""
```

验证规则：在 `ToolRegistry.validate(tool)` 中校验 `tool.tier in {"core", "deferred"}`。

#### 2.2 工具分层默认表（Core vs Deferred）

**Core（常驻，约 10–14 个，目标 ~1,400–2,000 tokens）**：

| 工具 | 原因 |
| :--- | :--- |
| `shell` | 高频通用执行 |
| `file_read` | 新增：工作区只读 + 多模态看图 + PDF/Office 抽取（`risk="safe"`，~90 tok，让 `read_only` 子代理与视觉模型无需走 `shell/cat`） |
| `web_search` | 高频联网搜索（已按 token 配置门控） |
| `current_time` | 仅 33 tok，极高频 |
| `artifact_read` | 截断输出回读必需（仅 63 tok） |
| `update_plan` | 复杂任务规划必需 |
| `history_query` | 聊天记录检索，对话中高频触发 |
| `memory_search`、`memory_save` | 长期记忆高频读写（`memory_get`、`memory_forget`、`memory_resolve` 归入 `deferred`） |
| `skill_read` | 配合 system prompt 里的 `<skills>` 索引直接读取（[agent/\_\_init\_\_.py:1140](../src/shiritaibot/agent/__init__.py#L1140) 依赖其存在） |
| `group_context_query` | 仅在群聊启用时出现（[agent/\_\_init\_\_.py:573](../src/shiritaibot/agent/__init__.py#L573) 依赖其存在） |
| `subagent_spawn` | 临时子代理主入口（其余 `subagent_*` 归入 `deferred`；若有活跃子代理，可在已有 `shown_subagents` 尾注里提示用 `tool_search` 或把 `subagent_send` 也设为 `core`——建议 `subagent_send` 视体量设为 `core` 或 `deferred`，优先 `deferred`） |
| `qq_message_send` | **仅在 QQ 会话中动态提升为 `core`**（或常驻 `core` 仅此 1 个高频发送工具；非 QQ 会话归入 `deferred`） |
| `feishu_file_send` | 已有 `available` 门控仅飞书会话可见，保持 `core` |
| `tool_search`、`tool_call` | 仅当当前 `ctx` 存在足够多 `deferred` 工具时由 `ToolRegistry` 自动附带 |

**Deferred（默认延迟加载）**：

- `qq_*` 其余全部 22 个工具（`category="qq"`）
- `skill_list`、`skill_write`、`skill_update`、`skill_install`、`skill_pack`、`skill_remove`（`category="skill"`）
- `kb_import`、`kb_search`、`kb_read`、`kb_delete`、`kb_list`（`category="kb"`）
- `routine_create`、`routine_update`、`routine_delete`、`routine_list`（`category="routine"`）
- `meme_search`、`meme_save`、`meme_view`（`category="meme"`）
- `memory_get`、`memory_forget`、`memory_resolve`（`category="memory"`）
- `subagent_start`、`subagent_instances`、`subagent_list`、`subagent_send`、`subagent_cancel`（`category="subagent"`）
- `proactive_recall`（`category="proactive"`；仅主动/后台场景偶尔需要）
- **所有 MCP Server 工具**（[src/shiritaibot/mcp/\_\_init\_\_.py](../src/shiritaibot/mcp/__init__.py)）：默认 `tier="deferred"`, `category=f"mcp:{key}"`。
- **所有第三方/内置插件工具**（[src/shiritaibot/plugin\_api/base.py](../src/shiritaibot/plugin_api/base.py) & [src/shiritaibot/plugin/core/\_\_init\_\_.py](../src/shiritaibot/plugin/core/__init__.py)）：默认 `tier="deferred"`, `category=f"plugin:{plugin_id}"`（允许插件在 `register_tool(..., tier="core")` 时显式声明常驻，但文档推荐默认 `deferred`）。

> **特别注意**：`chat=True` 的工具在 **Chat 模式** 下通常总数很少（远小于阈值 `16`），会触发自动退化规则直接直出，不影响 Chat 模式行为。

#### 2.3 自动退化阈值与 `ToolRegistry` 新接口

在 [src/shiritaibot/tools/\_\_init\_\_.py](../src/shiritaibot/tools/__init__.py) 中新增 `ToolView`（或 `resolve_specs(ctx)` 方法）：

```python
@dataclass(frozen=True)
class ToolBundle:
    specs: list[dict]           # 实际发给 LLM 的 tools 数组（保持稳定排序）
    catalog_prompt: str         # 附在 system prompt 里的 <deferred_tools> 精简目录（无延迟工具时为空串）
    deferred_names: frozenset[str]  # 当前 ctx 可见的延迟工具名集合
```

**判定逻辑（`ToolRegistry.bundle(ctx, *, enabled: bool = True, threshold: int = 16) -> ToolBundle`）**：

1. 收集所有 `self.permissions.decision(ctx, tool) != "deny"` 的工具，按 `name` 排序。
2. 若 `not enabled`（配置关闭延迟加载），或 `len(visible) <= threshold`，或延迟工具数 `<= 2`：
   - 直接返回 `ToolBundle(specs=[t.spec() for t in visible], catalog_prompt="", deferred_names=frozenset())`。
3. 否则：
   - `core_tools = [t for t in visible if t.tier == "core"]`
   - `deferred_tools = [t for t in visible if t.tier == "deferred"]`
   - 构造 `specs = [t.spec() for t in core_tools] + [tool_search_spec(), tool_call_spec()]`（按固定顺序，保证 Prompt Cache 稳定）。
   - 构造 `catalog_prompt`：按 `category` 分组输出紧凑目录，**只放工具名（或 MCP server 名 + 工具名列表）**，不放参数和长描述。格式示例（~200–350 tokens）：

```xml
<deferred_tools>
以下工具已延迟加载。使用前先调用 tool_search 查询参数 schema，再通过 tool_call(name, arguments) 执行：
- qq: qq_essence_add, qq_essence_delete, qq_essence_list, qq_file_download, qq_file_send, qq_forward_get, qq_forward_send, qq_friend_delete, qq_friend_list, qq_group_ban, qq_group_invite, qq_group_kick, qq_group_list, qq_group_members, qq_message_get, qq_message_history, qq_message_recall, qq_notice_delete, qq_notice_list, qq_notice_send, qq_request_handle, qq_request_list
- skill: skill_install, skill_list, skill_pack, skill_remove, skill_update, skill_write
- kb: kb_delete, kb_import, kb_list, kb_read, kb_search
- routine: routine_create, routine_delete, routine_list, routine_update
- meme: meme_save, meme_search, meme_view
- memory: memory_forget, memory_get, memory_resolve
- subagent: subagent_cancel, subagent_instances, subagent_list, subagent_send, subagent_start
- mcp:github: mcp_github_create_issue, mcp_github_list_prs, ...
</deferred_tools>
```

> **目录上限保护（借鉴 Antigravity 预算帽）**：若接入超大 MCP 导致目录本身超过 `1,200 tokens`，对超过 15 个工具的 `category` 自动折叠为 `- mcp:github (48 tools) — use tool_search(category="mcp:github", query=...)`，防止目录自身失控膨胀。

保留旧的 `registry.specs(ctx)` 兼容方法（供测试或旧调用方），主 Agent 与 NativeRunner 迁移至 `registry.bundle(ctx, ...)`。

#### 2.4 元工具 `tool_search` 与 `tool_call` 详细规格

这两个元工具由 `ToolRegistry` 内置处理（**不要**注册成可被用户 `policy.tools` 随意误改风险的普通业务工具，也**禁止**被 `tool_call` 递归调用）：

1. **`tool_search`**（只读检索，无需审批）：
   - **Schema**（极简，~70 tok）：
     ```json
     {
       "type": "object",
       "properties": {
         "query": {"type": "string", "description": "关键词、工具名或逗号/空格分隔的多词查询"},
         "category": {"type": "string", "description": "可选分组过滤，如 qq、kb、mcp:github"},
         "limit": {"type": "integer", "minimum": 1, "maximum": 10}
       }
     }
     ```
   - **匹配算法**（纯本地、零延迟、支持中英文）：
     - 仅在 `self.permissions.decision(ctx, tool) != "deny"` 且 `tool.tier == "deferred"`（若未命中也可回退匹配 `core` 工具）中搜索。
     - 若传入 `category`，先精确或前缀过滤 `tool.category`。
     - 将 `query` 按空格、逗号、下划线拆词（支持直接传精确工具名列表如 `"qq_group_members qq_group_ban"`），打分排序：
       1. 工具名精确匹配（+100）
       2. 工具名包含/前缀匹配（+40）
       3. `category` 匹配（+25）
       4. `description`（当前 locale + 英文原文）关键词命中（+10/词）
     - 若 `query` 为空且给了 `category`，返回该分组前 `limit` 个工具（默认 `limit=5`）。
   - **返回格式**：
     ```json
     {
       "matches": [
         {
           "name": "kb_search",
           "category": "kb",
           "risk": "safe",
           "description": "...",
           "parameters": { ... }
         }
       ],
       "total_matches": 5,
       "hint": "Use tool_call(name, arguments) to invoke any tool above."
     }
     ```
   - **缓存与截断**：`tool_search` 返回结果一般很小（3–5 个 schema 约 400–800 tok），直接作为 `tool_result` 留在上下文尾部。

2. **`tool_call`**（统一代理执行）：
   - **Schema**（极简，~55 tok）：
     ```json
     {
       "type": "object",
       "properties": {
         "name": {"type": "string", "description": "要调用的延迟工具名称"},
         "arguments": {"type": "object", "description": "符合该工具 parameters schema 的参数对象"}
       },
       "required": ["name", "arguments"]
     }
     ```
   - **执行与安全红线（极重要）**：
     - 在调用链路最外层（`agent/__init__.py` 与 `subagent/native.py` 调度循环，或 `ToolRegistry.execute` 入口）对 `tool_call` 进行**透明解包**：
       1. 解析 `name`（必须为非空字符串）与 `arguments`（默认 `{}`，支持 dict 或 JSON 字符串）。
       2. 若 `name in {"tool_search", "tool_call"}`：直接返回 `{"error": ...}` 禁止递归。
       3. 若目标工具不存在或 `self.permissions.decision(ctx, target) == "deny"`：返回权限拒绝/不存在错误（与直接调用完全一致）。
       4. **调用目标工具的真实执行**：直接执行 `self.registry.execute(ctx, target_name, target_args)`，确保：
          - 校验的是目标工具的完整 `target.schema`；
          - 审批/自动审查/手动确认按目标工具的真实 `risk` 和 `name` 触发，`InteractionRequired` 正常向外抛出；
          - `timeout` 按目标工具的 `target.timeout` 生效；
          - `artifact_preview` 截断只执行**一次**（不双层包装）；
          - `store.activity("tool.completed", target_name, ctx.session)` 记录真实工具名；
          - 插件 hooks `hooks.call("tool_call", info, target_name, target_args)` 与 `hooks.call("tool_result", ...)` 收到真实工具名与参数（若采用在 agent loop 入口解包，则日志、hooks、`tool_diff` 记录全部天然看到真实工具名！**推荐在 agent loop & NativeRunner 中做统一辅助函数 `dispatch_tool_call` 解包**）。

#### 2.5 调用方集成清单

1. **主 Agent Loop（[src/shiritaibot/agent/\_\_init\_\_.py](../src/shiritaibot/agent/__init__.py)）**：
   - 第 1136 行附近：将 `self.registry.specs(ctx)` 替换为 `bundle = self.registry.bundle(ctx, ...)`。
   - 若 `bundle.catalog_prompt` 非空，追加到 `system`（放在 `skill_prompt` 之后，保持 prefix 稳定）。
   - `history_budget`、`group_context`、`skill_read` 判定继续使用 `bundle.specs`（`skill_read` 与 `group_context_query` 均为 `core`，不会受影响）。
   - 第 1302 行工具执行循环：当 `function["name"] == "tool_search"` 时直接调用 `registry.search_tools(ctx, args)`；当 `function["name"] == "tool_call"` 时先解包 `(target_name, target_args)` 再走统一的 hooks + `registry.execute` 流程。
2. **内置子代理（[src/shiritaibot/subagent/native.py](../src/shiritaibot/subagent/native.py)）**：
   - `NativeRunner.run()` 同样改用 `self.registry.bundle(ctx, ...)`，并附加 `bundle.catalog_prompt` 到 `system`。
   - **关键点**：`NativeRunner._resolve_permissions` 中 `allowed_tools` 是真实业务工具集合（如 `read_only=True` 时仅包含 `risk == "safe"` 的工具）。因为 `tool_search` 和 `tool_call` 是 `ToolRegistry` 的元工具（不在 `self.registry.tools` 中或不受 `allowed_tools` 误过滤），`tool_search` 与 `tool_call` 内部仍严格检查目标工具是否在 `ctx.allowed_tools` 中——所以 `read_only=True` 和 `tools=[...]` 的权限收紧**100% 有效且不会漏放**。
   - 当子代理的 `allowed_tools` 数量 `<= 16` 时，自动退化为普通直出模式，不引入额外搜索轮次。
3. **WebUI Context Breakdown（[src/shiritaibot/tokens.py](../src/shiritaibot/tokens.py)）**：
   - 现有 `input_breakdown` 会自动统计缩减后的 `tools` 与 `mcpTools`。
   - `<deferred_tools>` 目录在 `system` 中仅占 ~200–350 tok，可选择留在 `system` 统计，或在 `turn_context_usage` 中一并拆分计入 `tools`（推荐保持简单，留在 `system` 或沿用 `skill_prompt` 的拆分模式归入 `tools`，确保 WebUI 上下文面板数字直观）。

---

### Phase 3（新增核心能力）：内置多模态 `file_read` 工具（看图 + PDF/Office 抽取 + 安全只读）

> 解决当前模型读本地文件只能走 `shell`（`risk="dangerous"`）导致的四大痛点：**多模态模型读不到本地图片**、`read_only=True` 子代理完全无法读文件、审批过重、Windows 下 `cat/head/sed` 易出错。仓库已具备 90% 的底层能力（[llm/media.py](../src/shiritaibot/llm/media.py) 与 [knowledge/extract.py](../src/shiritaibot/knowledge/extract.py)），零新增第三方依赖即可落地。

#### 3.1 工具定义（`core`，`risk="safe"`，~90 tokens）

- **注册位置**：[src/shiritaibot/tools/builtin.py](../src/shiritaibot/tools/builtin.py)
- **参数 Schema**：
  ```python
  schema(
      {
          "path": {"type": "string", "minLength": 1, "maxLength": 2000, "description": "工作区内的相对路径（或位于工作区内的绝对路径）"},
          "start_line": {"type": "integer", "minimum": 1},
          "end_line": {"type": "integer", "minimum": 1},
      },
      ["path"],
  )
  ```
- **分页默认值**：默认 `start_line=1`，单次最多返回 `200` 行（或 `16,000` 字符，先到为准），响应中始终包含 `path`、`kind`、`total_lines`、`start_line`、`end_line`、`truncated` 字段。

#### 3.2 路径与安全边界

1. **工作区解析**：
   - 复用 `shell` 的工作区解析逻辑：`workspace = session_dir(app.home, "workspaces", ctx.session)`，并兼容 WebUI 的 `delegated_workspace`（[builtin.py:45-62](../src/shiritaibot/tools/builtin.py#L45-L62)）。
   - 相对路径基于 `workspace` 拼接；最终路径必须经 `Path.resolve()` 后校验 `resolved.is_relative_to(workspace.resolve())`，拒绝 `..` 与符号链接逃逸。
2. **敏感文件拦截**：
   - 即使在目录内，显式拒绝命中框架敏感文件名/目录（对齐 [auth/menu.py:24-26](../src/shiritaibot/auth/menu.py#L24-L26) 的 `SENSITIVE_FILE` 与 [tools/qq.py:62-72](../src/shiritaibot/tools/qq.py#L62-L72) 的 `SENSITIVE_FILES` / `SENSITIVE_DIRS`）。
3. **文件大小保护**：
   - 原始文件读取上限 `20 MiB`（与 `MAX_DOWNLOAD_BYTES` 一致），超出时返回明确错误并提示可用 `shell` 分段处理。
   - 若 `path` 是目录，返回目录内的直接子项列表（最多 100 项，标注类型与大小），提升探索体验且不报错卡壳。

#### 3.3 按文件类型四路分发

1. **图片（按 Magic Bytes 判定，不单信扩展名）**：
   - 使用 [llm/media.py](../src/shiritaibot/llm/media.py) 的 `sniff(raw)` 检测 `image/png`、`image/jpeg`、`image/gif`、`image/webp`。
   - 调用 `prepare_image(raw)`（在 `asyncio.to_thread` 中执行）自动缩放/压缩至 `≤ 2048px`、`≤ 3.75MB`；同时记录原图尺寸 `width`/`height` 与格式。
   - 原子写入缓存 `app.store.home / "media" / key`（`key` 为 16–32 位 hex），并写入 session 绑定记录：`await app.store.put("file_image", key, {"path": rel_path}, ctx.session)`。
   - 工具返回轻量文本标记（对齐 `meme_view`）：
     ```json
     {"path": "...", "kind": "image", "mime": "image/png", "bytes": 12345, "image": "[本地图片 file=<key>]"}
     ```
   - **扩展 [llm/media.py](../src/shiritaibot/llm/media.py) 的 `ImageResolver`**：
     - 新增 `FILE_IMAGE_VIEW` 正则（中英双语 i18n marker，如 `markers.fileImage`），在 `ImageResolver.present()` 与 `ImageResolver.render()` 中识别 `role="tool"` 里的 `FILE_IMAGE_VIEW`。
     - 加载前校验 `store.get("file_image", key)` 的 `scope == self.scope`，防止跨会话伪造引用。
     - 纳入 `retained(..., limit)` 分批淘汰池（保护 Prompt Cache）。
     - 视觉模型（`"image" in model.modalities`）：通过 `attached` 队列在 tool-result 组紧后的 `role="user"` 消息中附带 `image_part(url)`（兼容 OpenAI Chat Completions / Responses / Anthropic / Gemini）。
     - 非视觉模型：若配置了 `vision` 路由且开启 `vision.caption`，自动调用 `caption` 生成图片描述替代；否则返回清晰提示（`llm.media.noVision`），绝不把裸 base64 塞进文本。
2. **PDF / Office 文档（`pdf`、`doc`、`docx`、`xls`、`xlsx`、`ppt`、`pptx`）**：
   - 复用 [src/shiritaibot/knowledge/extract.py](../src/shiritaibot/knowledge/extract.py) 的提取函数（在 `asyncio.to_thread` 中执行），将抽取出的 `Section` 拼成带 `[Section.label]` 标题的纯文本行序列，再按 `start_line` ~ `end_line` 分页返回。
   - 若 PDF 抽取结果为空文本（扫描件），在返回结果中附带 `note` 提示“该 PDF 无可提取文本层，可能是扫描件”。
3. **普通文本 / 代码 / CSV / JSON / YAML / Markdown**：
   - 复用 `decode_text`（支持 `UTF-8-SIG`、`UTF-16`、`UTF-8`、`GB18030` 自动解码，含 `\0` 字节则判定为非文本）。
   - 按 `start_line` ~ `end_line` 返回带行号的内容（如 `12: ...`），并对超长单行（如压缩 JS）做单行截断防爆 token。
4. **其他未知二进制文件**：
   - 不强行解码、不吐乱码；返回 `{"path": "...", "kind": "binary", "bytes": ..., "mime": ...}` 元信息。

---

### Phase 4（可选增强）：Provider 原生 `defer_loading` 透传

在 Phase 1–3 稳定上线后，可视需要为支持的协议增加原生路径：

- **Anthropic**：支持原生 `tool_search_tool_bm25` / `defer_loading: true` 时，可在 [llm/\_\_init\_\_.py](../src/shiritaibot/llm/__init__.py) 中透传（仅直连官方 API 且模型支持时开启，中转站走 Phase 2 客户端方案）。
- **OpenAI Responses API（GPT-5.4+）**：复用 [llm/\_\_init\_\_.py:524-530](../src/shiritaibot/llm/__init__.py#L524-L530) 现有的 `namespace` 包装，将 `deferred` 工具按 `category` 分组为多个 `namespace` 并标记 `defer_loading: true` + `{"type": "tool_search"}`。
- **注意**：Phase 4 属于锦上添花，**不要阻塞 Phase 1–3 的交付**；客户端通用方案已经能覆盖 100% 的模型与中转站。

---

## 4. 配置项设计

在 [src/shiritaibot/config/\_\_init\_\_.py](../src/shiritaibot/config/__init__.py) 的 `ContextConfig`（或 `PolicyConfig`）中增加两个可选字段（向后兼容，缺省即生效）：

```toml
[context]
# 是否启用延迟工具加载（tool_search + tool_call）
deferred_tools = true
# 可用工具总数超过此阈值时启用延迟加载；<= 阈值时自动全量直出
deferred_tools_threshold = 16
```

---

## 5. 验收指标与本地测试清单

> **提醒（见 `AGENTS.md`）**：可在本地编写并运行 pytest 验证，但 **提交、推送和 PR 均不得包含测试文件的新增、修改或删除，也不得包含 `.pytest_cache/` 等测试产物**。

### 5.1 量化验收指标

在默认配置（62 个内置工具全部可用）下运行 token 统计脚本：

| 指标 | 优化前 | 目标值 |
| :--- | :---: | :---: |
| Agent Work 初始 `tools` tokens（zh） | 9,512 | **≤ 2,200** |
| Agent Work 初始 `tools` + `<deferred_tools>` 总开销（zh） | 9,512 | **≤ 2,600** |
| 接入 30 个外部 MCP 工具后的初始增量 | +4,000 ~ +12,000 | **≤ +250**（仅目录增量） |
| 同一会话连续 3 轮的 `tools` 数组字节级一致性 | 100% | **100%**（不破坏 Prompt Cache） |

本地用 `o200k_base` 将全部内置工具设为可用，在 WebUI 会话上复测。原版本的 62 个工具共 9,512 tokens。加入 `file_read` 后，中文初始工具定义为 1,616 tokens，加上目录共 1,860 tokens，下降 80.4%。英文初始定义与目录合计 1,802 tokens。同一 MCP 分组加入 30 个长名称模拟工具后，目录折叠，中文开销增加 8 tokens。从搜索到执行再到最终回复，连续三次请求的系统提示与工具定义均一致。

### 5.2 功能与安全测试清单（本地运行）

1. **Schema 瘦身与校验完整性**：
   - 验证 `Tool.spec()` 不再包含 `additionalProperties: false` 与冗余 `minLength`/`maxLength`。
   - 验证 `ToolRegistry.execute()` 仍能拒绝非法多余字段和超长字符串（`Draft202012Validator` 仍使用原始 `tool.schema`）。
2. **延迟加载与自动退化**：
   - 工具总数 `<= 16`（如 Chat 模式、受限 Subagent）时不注入 `tool_search`/`tool_call`，直接返回完整 specs。
   - 工具总数 `> 16`（如 Agent Work 模式）时只返回 `core` + `tool_search` + `tool_call`，并生成 `<deferred_tools>` 目录。
   - `deferred_tools = false` 时完全退回全量直出。
3. **`tool_search` 检索与权限过滤**：
   - 精确名、前缀、中文关键词、英文关键词、按 `category` 过滤均可召回目标工具。
   - 被 `denied_tools` / `scope_tools` / `allowed_tools` / `available(ctx)` 禁止的工具**绝不出现在** `<deferred_tools>` 目录和 `tool_search` 返回结果中。
4. **`tool_call` 安全与审批透传**：
   - 通过 `tool_call` 调用 `sensitive`/`dangerous` 工具时正常触发审批流程并正确抛出 `InteractionRequired`。
   - 通过 `tool_call` 调用被 `deny` 或不在 `ctx.allowed_tools`（含 `read_only=True` 的 Subagent）中的工具时被拒绝。
   - 禁止 `tool_call` 递归调用 `tool_search` 或 `tool_call`。
   - 通过 `tool_call` 调用超长输出工具时，只生成一次 `artifact_preview`，不发生双重截断。
   - 插件 `tool_call` / `tool_result` hooks 收到的是真实目标工具名和参数。
5. **内置 `file_read` 多模态与安全边界**：
   - 文本/代码文件按 `start_line` / `end_line` 正确分页并带行号；GB18030 / UTF-8 均可正常解码。
   - 图片文件（含改错后缀的 PNG/JPEG）通过 Magic Bytes 识别，返回 `FILE_IMAGE_VIEW` 标记；`ImageResolver.render()` 对视觉模型自动附带 `image_part`，对非视觉模型走 `vision` caption 降级或返回提示；跨会话伪造 `file_image` marker 被拒绝。
   - PDF / docx / xlsx / pptx 文件可复用 `knowledge/extract.py` 正常抽取并分页返回；未知二进制文件返回元信息不乱码。
   - 路径逃逸（`../`、工作区外绝对路径、指向工作区外的符号链接）以及框架敏感文件均被拒绝；`read_only=True` 的临时子代理可以正常调用 `file_read`。
6. **四协议序列化兼容**：
   - Anthropic、OpenAI Chat Completions、OpenAI Responses、Gemini 的 payload 构造与现有单测全部通过。
7. **回归测试**：
   - 运行现有全量 pytest 套件与 `ruff check`，确保零回归；提交前用 `git diff --cached --name-status` 核对不包含任何测试文件与产物。
