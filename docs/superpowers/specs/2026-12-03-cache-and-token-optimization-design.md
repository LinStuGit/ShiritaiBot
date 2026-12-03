# Prompt 缓存命中率与 Token 开销优化设计

日期：2026-12-03　状态：草案（Design Spec）

## 1. 背景与现状审计

ShiritaiBot 在设计之初已确立「提示词结构以缓存命中为第一原则；轻任务交给小模型」的成本目标（见 `docs/DESIGN.md` G5），当前实现也具备良好的基础：

- **前缀基础有序**：`ToolRegistry.specs()` 按工具名排序、`SkillManager._scan()` 按目录名排序、`meme_prompt()` 仅输出静态分类而不包含实时图库。
- **动态上下文下沉**：时间、情绪、长期记忆与近期摘要默认注入在 `user` 消息的 `<context>` 块中，而非污染基础 `system` 提示词。
- **长期记忆去重**：`MemoryRecall.shown(ctx)` 记录当前可见窗口内已注入记忆的指纹，避免重复召回同一事实。
- **路由分层与大输出落盘**：支持 `agent` / `agent_chat` / `router` / `light` 路由拆分，以及超过 16,000 字符的工具输出自动落盘为 `artifact`。

但随着长程任务（`/goal`、L2 状态机、Plan 锚点）、多子代理回流、QQ/飞书/MCP 工具扩展以及短期记忆注入的叠加，当前请求链路中出现了多处**隐性缓存击穿**与**高频 Token 膨胀**问题：

| 类别 | 问题位置 | 核心现象 | 影响面 |
| --- | --- | --- | --- |
| **缓存击穿** | `llm/__init__.py` | Anthropic 仅给 `system` 加 `cache_control`，`tools` 与 `messages` 无断点 | 多轮对话与多步工具循环几乎无法命中历史缓存 |
| **缓存击穿** | `agent/__init__.py` | 单轮循环内将 `plan_anchor`、`subagent_anchor`、`planReminder` 动态拼入 `system_prompt` | 计划更新、子代理回流、第 6 步提醒均会击穿整段 KV Cache |
| **缓存击穿** | `agent/execution.py` | `TurnExecution.reduce()` 超过 `1.2x` 后每步原地改写 `history[:cutoff]` 中的 `tool` 结果 | 跨过水位后**每前进一步都击穿历史前缀**，反向拉高费用 |
| **缓存击穿** | `llm/__init__.py` | OpenAI `chat_completions` / `responses` 未传 `prompt_cache_key` | 多会话/子代理并发时路由漂移，命中率不稳定 |
| **缓存击穿** | `llm/media.py` | `ImageResolver.render()` 按最近 `max_images` 滑窗将旧图原地降级为 `caption` 文本 | 超出上限后每来 1 张新图都会突变一条历史消息 |
| **Token 膨胀** | `tools/*`, `mcp/*` | 内置工具已达 64+（其中 QQ 工具 25 个），叠加 MCP/插件后固定 `tools` Schema 极重 | 每次 Agent Work 请求固定承载 6k~15k+ Schema tokens |
| **Token 膨胀** | `agent/__init__.py`, `memory/__init__.py` | `short_term.recent(limit=5)` 无去重，且永久写入历史 `user` 消息 | 同会话已在窗口内的轮次被重复摘要；同一摘要连注 5 轮 |
| **Token 膨胀** | `memory/__init__.py` | `ShortTermMemory.compress()` 对所有轮次无差别调 LLM，且未截断 `tool` 输出 | 极短闲聊浪费调用；工具密集轮次触发多段递归总结 |
| **Token 膨胀** | `tools/__init__.py` | 工具内联上限 16,000 字符、preview 12,000 字符 | 单条大工具输出长期驻留上下文并加速触发 pruning |
| **Token 膨胀** | `subagent/native.py` | 原生子代理直接拼接主 Agent 完整 `system`（含人设/表情包/渠道说明） | 浪费子代理输入 token，且不利于同类子代理共享前缀 |

### 设计原则

1. **前缀严格 Append-Only**：在两次显式压缩（`COMPACTING`）之间，`tools`、`system_prompt` 以及已发送的历史消息字节级不可变；任何步间状态变化只允许在消息队列尾部追加。
2. **缓存收益优先于局部省字**：绝不为了省下几百字符而原地改写历史消息导致数万 token 缓存失效。
3. **按需增量注入**：动态上下文（长期记忆、短期摘要、情绪、低频工具）均遵循「不重复注入可见信息、低频按需展开」。
4. **可观测驱动验证**：依托现有 `store/statistics.py` 中的 `cached_tokens`、`input_tokens`、`output_tokens` 与成本核算，分阶段量化对比优化前后指标。

---

## 2. 请求前缀结构重构（缓存优先）

### 2.1 目标缓存层次

```mermaid
flowchart LR
    T["1. Tools Schema<br/>静态排序 + 稳定核心集<br/>(Anthropic 断点 #1)"]
    --> S["2. System Prompt<br/>人设 + 渠道规则 + Skills 目录<br/>整轮/整会话不可变<br/>(Anthropic 断点 #2)"]
    --> H["3. Immutable History<br/>历史对话 + 已完成工具轨迹<br/>严格 Append-Only<br/>(Anthropic 滚动断点 #3)"]
    --> D["4. Step Tail<br/>当前步输入 / 最新 tool_result<br/>+ plan/subagent/reminder 尾部提示"]
```

---

## 3. 缓存命中率优化方案

### 3.1 [P0] Anthropic 多级断点与滚动消息缓存

**现状**：`src/shiritaibot/llm/__init__.py` 中 `request_payload()`（`protocol == "anthropic"`）仅在 `system` 上设置 `cache_control`，`tools` 与 `messages` 均未标记。

**设计**：
1. **System 断点（保留）**：保持 `system` block 的 `cache_control: {"type": "ephemeral"}`。
2. **Tools 断点（可选分层）**：当 `tools` 非空时，在 `tools[-1]` 上附加 `cache_control: {"type": "ephemeral"}`（允许在不同 `system` 变体间复用工具前缀）。
3. **Messages 滚动断点（核心）**：在 `history` 最后一个 `role == "user"` 消息（包含 `tool_result` 合并后的 user message）的最后一个可缓存 content block 上附加 `cache_control: {"type": "ephemeral"}`。
   - Anthropic 单次请求最多允许 4 个 `cache_control` 断点；`tools[-1]` + `system` + `history` 尾部滚动断点共占用 3 个，满足协议限制。
   - 如 `history` 较长且存在多步工具调用，可在倒数第二个 `user` 边界与最后一个 `user` 边界自动推进断点，保证第 $k$ 步写入的缓存被第 $k+1$ 步直接命中。
4. **扩展 TTL（可选配置）**：在模型或 Provider 配置中支持可选 `cache_ttl`（如 `"5m"` / `"1h"`），供长程 `/goal` 或需要人工审批暂停的会话选用。

### 3.2 [P0] 动态锚点从 `system_prompt` 移至尾部消息

**现状**：`src/shiritaibot/agent/__init__.py` 在主循环内每步构造：
```python
anchors = goal_anchor + plan_anchor(plan)
anchors += ("\n\n" + subagent_anchor) if subagent_anchor else ""
request = LLMRequest(system + anchors + reminder, history, tools, route, step)
```
这导致 `plan_update` 调用、`subagent_anchor` 到达/确认清空、以及第 6 步 `planReminder` 闪现时，`system_prompt` 发生变化，直接击穿全部历史缓存。

**设计**：
- **保持 `system_prompt` 恒定**：`goal_anchor` 在整个 `/goal` 生命周期内不变，可保留在 `system`（或在 Turn 起始的固定位置）；但所有**步间可变状态**（`plan_anchor`、`subagent_anchor`、`planReminder`）不再拼入 `system`。
- **尾部增量注入**：
  - `plan_anchor`：仅在 `plan` 发生变更（或压缩后首次）时，将最新计划快照附着在紧随其后的尾部提示中；未变更时不重复注入。
  - `subagent_anchor`：作为一条独立的临时/持久化 `user` 消息（或附在当前步尾部）追加到 `history` 末尾，不再修改前序内容。
  - `planReminder`：在触发步作为尾部 `<system_reminder>` 附加到发送给模型的最后一条 `user` / `tool` 消息之后（不写入永久对话或仅作为轻量提醒），避免影响前序前缀。
- **插件 Hook 兼容**：`LLMRequest.system_prompt` 依然向插件暴露完整系统提示词，但默认不再因内核状态机每步抖动。

### 3.3 [P0] `TurnExecution.reduce()` 改为迟滞批量清理

**现状**：`src/shiritaibot/agent/execution.py` 在 `size >= base * 1.2` 时，每步都会原地截断 `history[:steps[-3]]` 中长度 > 1000 的 `tool` 结果。一旦超过 `1.2x`，`cutoff` 每步右移 1 位，导致**每一步都修改历史前缀并击穿缓存**。

**设计**：
- **引入迟滞阈值（Hysteresis）与批次步进**：
  - 触发阈值提高到较高水位（例如 `prune_trigger = base * 1.4`），一旦触发，不以单步微调方式裁剪，而是将旧工具输出批量折叠至较低安全水位（如只保留最近 2~3 步原样，一次性处理所有更早的大输出），并在实例状态中记录 `pruned_through_step`。
  - 下次清理必须满足「再次超过 `prune_trigger` 且距上次清理已累计足够新步数/字符量（如新增 >= `0.25 * base`）」，避免连续多步反复改写历史。
- **配合源头控长**：结合 §4.4 收紧工具默认内联阈值，使绝大多数普通任务根本不会触及 mid-turn pruning。

### 3.4 [P1] OpenAI 协议支持 `prompt_cache_key`

**现状**：`src/shiritaibot/llm/__init__.py` 中 `chat_completions` 与 `responses` 请求未携带 `prompt_cache_key`。

**设计**：
- 为 `complete()` 增加可选缓存路由键（或直接由 `scope` + `route` + `memory_profile` 派生稳定短哈希，例如 `srtb:<sha256[:16]>`）。
- 仅对官方 OpenAI 或支持该字段的兼容端点注入 `prompt_cache_key`（可通过 provider 配置开关或基于 host/protocol 白名单，避免不支持未知字段的第三方兼容网关报 400）。
- 对于兼容网关报错的场景，参考现有 `stream` 降级逻辑，支持回退移除 `prompt_cache_key`。

### 3.5 [P1] 图片滑窗淘汰去抖动

**现状**：`src/shiritaibot/llm/media.py` 的 `ImageResolver.render()` 每次请求动态计算最近 `max_images` 张原图；图片数超过上限后，每新增 1 张图都会让最早那张旧图在历史消息中从 `image` 变为 `caption` 文本，击穿后续缓存。

**设计**：
- 采用**批量淘汰**而非逐张滑窗：例如允许原图数在 `[max_images, max_images + batch]` 之间平滑增长，达到上限后一次性淘汰最早的一批旧图，在两次批量淘汰之间保持历史图片渲染结果稳定。
- 或将原图降级统一收口到上下文压缩边界（`ContextManager.prepare` / `COMPACTING`）执行。

### 3.6 [P2] 避免同模型下的 `agent_chat` / `agent` 前缀分裂

**现状**：当用户通过 `/model` 指定 `selected_model`（或路由配置使 `agent_chat` 与 `agent` 指向同一模型）时，两者仍使用不同的 `system`、工具集和 `dialogue_message()` 投影（替换 `MEMORY_HEADER_IDS` → `MEMORY_HEADER`），不仅无法共享缓存，发生 `WORK_HANDOFF` 时还会为同一轮支付两次完整输入。

**设计**：
- 若解析后的 `agent_chat` 与 `agent` 实际指向同一 `(provider, model)`，且无明显的成本分级收益，可直接走 `agent` 路由跳过 `agent_chat` 试探（可做成配置项或默认启发式）。

---

## 4. Token 开销降低方案

### 4.1 [P0] 工具 Schema 瘦身与按需延迟加载

**现状**：全仓内置工具已达 **64+ 个**（`tools/qq.py` 25 个、`tools/builtin.py` 18 个、`skill/tools.py` 7 个、`memory/tools.py` 5 个、`knowledge/tools.py` 5 个、`meme/tools.py` 3 个、`feishu.py` 1 个），叠加 MCP Server 与插件后，单次 Agent Work 请求仅 `tools` Schema 就可能占用 **6,000 ~ 15,000+ tokens**。即使在 `web:owner` 中，只要启用了 OneBot11，全部 25 个 QQ 工具也会全量下发。

**设计（分两步演进）**：

1. **阶段 A：同域低频工具聚合（无状态、零缓存副作用）**
   - 将 25 个细粒度 QQ 工具按域聚合为 3~5 个工具（例如 `qq_message`、`qq_group_manage`、`qq_file`、`qq_info`），通过 `action` 枚举区分操作。
   - 精简冗长参数描述与重复字段说明。预计可直接减少 **40%~60%** 的内置工具 Schema token。
2. **阶段 B：低频域/MCP 工具延迟加载（Deferred Loading）**
   - 将工具划分为**常驻核心集**（如 `shell`、文件读写、搜索、`plan_update`、`memory_search` 等 ~12~15 个）与**延迟扩展集**（QQ 群管、Knowledge 管理、Skill 编辑、大型 MCP Server 工具）。
   - 向模型暴露轻量级 `tool_search(query)` / `tool_load(names)` 元工具，在 system prompt 中仅保留极简域目录（1~2 行）。
   - **缓存兼容约束**：会话内已加载的延迟工具记录在 session 级激活集合中，**只增不减且固定追加在 `tools` 列表末尾**，确保加载后后续步数维持高缓存命中率。

### 4.2 [P0] `short_term.recent` 去重与跨会话过滤

**现状**：`src/shiritaibot/agent/__init__.py` 每轮私聊拉取 `self.short_term.recent(limit=5)` 拼入 `user["content"]` 的 `<context>` 并永久写入 `messages` 表，导致：
1. 当前会话前几轮完整原文**已在 `history` 中**，却又注入它们的 `short_term` 摘要；
2. 同一条摘要在连续 5 轮中被**重复注入 5 次**，全部留在历史消息里反复计费。

**设计**：
1. **过滤活跃窗口内轮次**：`recent()` 接收当前 `session` 与活跃窗口的 `turn` 集合（或 `cutoff_seq`），自动排除**当前会话仍完整存在于 `history` 中的 turn**，只保留跨会话的近期事件或已被压缩/滑出窗口的旧 turn 摘要。
2. **已注入指纹去重**：仿照 `MemoryRecall.shown(ctx)` / `remember(ctx, delivered)`，记录当前会话可见窗口内已注入过的 `short_term` turn ID；只要该注入轮次尚未被压缩出窗口，就不再重复注入同一条摘要。
3. **情绪块去重（同机制）**：记录当前会话最近一次注入的 `(affect, tier, situation)` 指纹；若本轮情绪档位与处境文案与上一轮完全一致，跳过重复注入 `<emotion>` 块。

### 4.3 [P1] `ShortTermMemory.compress()` 短轮次直通与工具输出截断

**现状**：`src/shiritaibot/memory/__init__.py` 中 `ShortTermMemory.compress()` 对每轮都调用 `light` 模型，且直接将完整 `messages` 传入 `transcript()`，未对 `role == "tool"` 做截断。

**设计**：
1. **短轮次免 LLM 摘要**：若该轮无 `tool_calls`、状态为 `completed`、且用户与助手纯文本总长度小于阈值（如 `<= 250` 字符），直接按固定模板拼装摘要（如 `"{owner}: ... / {assistant}: ..."`）入库，**零 LLM Token 消耗**。
2. **复用工具输出截断**：在 `ShortTermMemory.compress()` 中复用 `ContextManager.prepare()` 相同的 `cfg.context.compression_tool_chars` 头尾截断逻辑，避免单次大工具输出触发多段 16,000 字符分块递归总结。

### 4.4 [P1] 收紧工具结果默认内联上限

**现状**：`src/shiritaibot/tools/__init__.py` 中 `execute()` 超过 16,000 字符才转存 `artifact`，preview 给到 12,000 字符（约 3,000~6,000 tokens）。

**设计**：
- 将默认内联上限收紧为可配置项（默认建议 `8000` 字符，超出即落盘 `artifact`），preview 改为**头尾摘要**（如头部 2,500 字符 + 尾部 1,500 字符 + 总字符/行数提示 + `artifact_read` 指引）。
- 对明显结构化的长输出（如大段日志、JSON 列表），优先保留关键尾部报错与结构摘要，既直接降低每步输入 token，又显著推迟 `TurnExecution.reduce()` 的触发时机。

### 4.5 [P2] 子代理与辅助链路瘦身

1. **原生子代理剥离聊天人设**：`src/shiritaibot/subagent/native.py` 不再默认拼接主 Agent 的人设/表情包/飞书聊天规则，仅保留客观执行指令 + `instance.instructions` + 允许的 `skills.prompt(ctx.allowed_skills)`。既减少输入 token，又让同配置子代理共享稳定前缀。
2. **分类/路由调用收紧 `max_output`**：为 `router` 文本降级、`emotion.situation`、`heartflow` 文本降级等短输出场景支持在 `llm.complete()` 中显式传入 `max_output` 覆盖（如 64~128 tokens），防止模型啰嗦输出或按模型默认 `max_output`（4096+）误触发 `max_context` 预留检查。
3. **Router 文本降级前置规则**：当未配置 System One 决策模型而回退到文本 `router` 时，对明显需要工具的输入（含代码块、本地路径、URL、显式命令或长度超过阈值）直接走 `agent`，减少无谓的路由模型调用。

---

## 5. 分阶段实施路线图

| 阶段 | 包含项 | 改动范围 | 预期收益 | 风险 |
| --- | --- | --- | --- | --- |
| **Phase 1（高 ROI 速赢）** | 3.1 Anthropic 滚动断点<br/>3.2 动态锚点移出 `system`<br/>3.4 OpenAI `prompt_cache_key`<br/>4.2 `short_term.recent` 去重 | `llm/__init__.py`<br/>`agent/__init__.py`<br/>`memory/__init__.py` | Anthropic/OpenAI 多步工具循环缓存命中率大幅提升；消除私聊摘要重复膨胀 | 低（协议字段与消息位置调整，易单测验证） |
| **Phase 2（上下文与后台降本）** | 3.3 `reduce()` 迟滞批量清理<br/>4.3 `ShortTermMemory` 短轮直通与工具截断<br/>4.4 工具内联阈值收紧<br/>4.5 子代理前缀剥离与 `max_output` 覆盖 | `agent/execution.py`<br/>`memory/__init__.py`<br/>`tools/__init__.py`<br/>`subagent/native.py` | 消除长任务中段“步步击穿”；显著降低 `light` 路线与大工具输出开销 | 低~中（需回归长任务与 `artifact_read` 测试） |
| **Phase 3（架构级瘦身）** | 4.1 QQ 工具聚合 + 低频/MCP 延迟加载<br/>3.5 图片批量淘汰<br/>3.6 同模型路由合并 | `tools/qq.py`<br/>`tools/__init__.py`<br/>`llm/media.py`<br/>`agent/__init__.py` | Agent Work 固定前缀 token 下降 40%~60% | 中（涉及工具名兼容性与权限配置迁移） |

---

## 6. 验证指标与回归测试

利用现有的用量统计模块（`src/shiritaibot/store/statistics.py`）与回归测试套件进行验收：

1. **核心观测指标**（对比优化前后相同场景）：
   - **缓存命中率**：`cached_tokens / input_tokens`（重点观测 5 步以上的 Agent Work 工具循环与 `/goal` 长任务）。
   - **单轮平均输入 Token**：私聊连续 10 轮会话中每轮 `input_tokens` 的增长斜率。
   - **后台 `light` 路线占比**：`short_term` 摘要与上下文压缩消耗占总 token 的比例。
2. **关键单元测试**：
   - Anthropic payload 构造测试：验证 `tools[-1]`、`system`、`messages` 尾部断点数量不超过 4 且位置准确。
   - 前缀稳定性测试：模拟连续多步工具调用中触发 `plan_update`、`subagent_anchor`、`planReminder` 与 `reduce()`，断言在非 `COMPACTING` 步之间 `system_prompt` 和历史前缀字节完全一致。
   - `short_term.recent` 去重测试：验证同会话活跃轮次不重复注入、跨轮不重复注入同一 `short_term` ID。
   - `ShortTermMemory.compress` 测试：验证短纯文本轮次不触发 LLM 调用、长工具轮次先按 `compression_tool_chars` 截断。
