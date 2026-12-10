# ShiritaiBot 记忆层 v2：解开 Agent 手脚，回归「一切皆 Tool」的自主维护

> **定位**：本文档是 `docs/MEMORY.md`（v1）的增量更新方案。v1 的整体架构（实体-事实-事件三元模型、证据溯源、一切皆 Tool、Jev 可降级）本身没有问题；生产中变乱的真正原因不是“缺了一堆硬正则拦截”，而是 **机制层有几处明显的机械 bug**，再加上 **工具链把 Agent 的眼睛蒙住了、手脚绑住了**——Agent 明明知道库里很乱，却既看不到冲突编号 `c<id>`，又删不掉脏别名，还被重复渲染刷爆上下文。
>
> **核心理念**：**不对 Agent 的 `memory_save` 加繁琐的强校验拦截**（强校验误杀率高、徒增工具调用报错和重试轮次）；只修掉后台纯机械逻辑的硬伤，把**看清现状、精准修改、自主清理**的工具能力完整交给 Agent。
>
> **配套文档**：存量旧库升级后的清理流程见 [`docs/MEMORY_LEGACY_CLEANUP.md`](./MEMORY_LEGACY_CLEANUP.md)。

---

## 1. 生产实例复盘：为什么会“越用越乱且清不掉”？

对生产实例 `data/state.sqlite3`（268 实体、236 别名、463 事实、528 事件、26 冲突 / 24 open）和 `src/shiritaibot/memory/` 源码审计后，问题可以清晰拆成两半：

### 1.1 为什么“清不掉”？（最致命：工具链断腿）

1. **找不到 `c<id>`**：`memory_search` 的 `kind` 没有 `"conflict"`，且 `longterm.py:1437` 显式过滤掉所有 conflict；`memory_get("e<id>")` 不返回关联冲突。Agent 看到“待确认”却拿不到 `c<id>`，只能盲搜。
2. **检索重复刷屏吃光轮次**：`longterm.py:699-701` 渲染单条 `fact` 时会调用 `self.line(item["entity"], [item])`，反复把整个实体头（主名 + 全量脏别名 + 完整 summary）重复吐一遍，几条事实就能把上下文刷爆，形成死循环。
3. **别名只增不减、身份只绑不解**：`memory_save(kind="entity")` 只能追加 `aliases`，没有删除/替换别名的能力；`mem_identity` 绑错后也没有工具解绑；`memory_forget` 归档垃圾实体后，引用它的 `open` 身份冲突仍会残留为“尸体冲突”。

### 1.2 为什么“会变乱”？（几处纯机械 bug + Prompt 边界模糊）

1. **`extract.py` 后台抽取无差别塞别名**：`extract.py:889-897` 只要原文包含子串就全部塞进 `mem_alias`（导致 URL、90 字符文件路径、整句任务、邮件头、`sender_display:` 等大量进入 `extracted` 别名，占 65 / 236）。
2. **`similar()` 机械子串匹配过宽**：`extract.py:985-993` 只要 `min(len) >= 2` 且互相包含就判相似，导致 `ShiritaiBot-Devs/srtb_plugin_wechat-ai` 撞上 `ShiritaiBot`、`给茶町.txt` 撞上 `茶町`、`main.py` 撞上 `GitHub`，制造大量荒谬的身份冲突。
3. **`mem_identity` 机械绑定了共享系统邮箱**：`extract.py:994-1002` 把 `email:notifications@github.com` 永久绑给了某位开发者 `e9`，直接引发 `GitHub` 与该开发者的身份冲突 `c1`。
4. **单次通知/邮件被抽成 `fact` 互相矛盾**：同一发件人（网络学堂、ZA Bank、OpenRouter、OpenAI）的多封不同主题邮件被抽成同 subject 的 `fact`，在 `MEMORY_JUDGE` 里被误判为 `contradicts`（占 open 冲突的近一半）。

---

## 2. 设计原则：宽进可控、强可观测、全可逆、信任 Agent

1. **绝不乱拦 Agent**：Agent 主动调用 `memory_save` 时，**不做**复杂的正则/格式拒收（只保留最基础的空串与换行清理）。如果某个别名超长或已挂在别的实体上，最多在工具返回值里附带一条温和的 `warnings` 提示，绝不 `raise PublicError` 打断工作流。
2. **只修纯机械逻辑的硬伤**：只改确实是代码 bug 的地方（`similar()` 跨类/不同 repo 乱撞、共享通知邮箱绑人、归档实体残留尸体冲突），以及把 `MEMORY_EXTRACT` / `MEMORY_JUDGE` 的 Prompt 边界说清楚。
3. **保持工具精简，把完整的观察权和清理权交还 Agent**：不堆砌新工具，直接扩展现有 `memory_search` / `memory_get` / `memory_save` / `memory_forget` / `memory_resolve`，让 Agent 一眼看清全部冲突与噪音，一调用就能删别名、解绑身份、合并实体、结案冲突。

---

## 3. 核心改动清单

### 3.1 扩展 `memory_search`：打通冲突闭环、集成体检视角、消灭重复刷屏（P0）

| 改动点 | 具体设计 |
|--------|----------|
| **`kind` 增加 `"conflict"`** | `tools.py` 的 `memory_search.kind` 枚举扩展为 `["entity", "fact", "event", "conflict"]`。当 `kind="conflict"` 时直接查 `mem_conflict`（默认 `status='open'`，`include_history=True` 查全部），返回 `{id: "c14", conflict_kind, status, items, note, asked_at}`。支持不传 `query`/`entity` 直接列出全部待处理冲突。 |
| **内置体检视图参数 `view`** | 不新增独立工具，直接在 `memory_search` 上增加可选枚举参数 `view`（仅用于盘点与整理，返回分页轻量清单，不吐全量正文）：<br>• `view="noisy_aliases"`：别名数 ≥ 5、含跨实体共享别名、或含超长别名的实体清单（返回 `e<id>`、主名、别名数及异常样本）；<br>• `view="candidates"`：长期未转正的 `candidate` 实体清单（便于 Agent 识别并 `memory_forget` 一次性垃圾实体）。 |
| **按实体聚合，消灭重复刷屏** | 同一实体在一次检索中命中多条 `fact` 时，不再对每条 `fact` 重复打印完整实体头与 `summary`：已出现过的实体后续 `fact` 改用轻量行 `[e47 工科领导力] <fact_text>`，或直接合并进该实体卡中展示。 |
| **`memory_get("e<id>")` 补齐 `conflicts`** | 与 `f`/`v` 保持一致，查 `mem_conflict WHERE items LIKE '%"e<id>"%'`，返回关联的冲突编号与摘要；同时完整返回 `aliases`（附 `source`）与 `identities`。 |
| **`fact_text()` 内联冲突编号** | 渲染 `status == "conflicted"` 时直接带编号，例如 `（存在矛盾，待确认 #c14）`，不再让 Agent 盲猜。 |
| **`head()` 别名展示控长** | 渲染实体头时按 `owner > agent > identity > extracted` 且短词优先排序，默认最多展示 **4 个**别名，超出显示 `等 N 个`（完整列表随时用 `memory_get("e<id>")` 查看）。既不丢数据，也不炸上下文。 |

### 3.2 补齐 Agent 自主维护能力（P0，解开手脚）

1. **`memory_save(kind="entity")` 增加可逆编辑参数**
   - `remove_aliases: list[str]`：从该实体精准删除指定别名（忽略大小写），自动刷新 `load_aliases()` 与索引；
   - `replace_aliases: list[str]`：可选，直接用干净列表覆盖该实体的全部别名（适合 Agent 一次性整理像 `e5` 这样挂了十几个脏别名的实体，无需逐条拼 `remove_aliases`）；
   - `unbind_identities: list[str]`：从该实体解除错误绑定的平台身份（如 `email:notifications@github.com`）。
   - **不拦截原则**：`aliases` 写入仅做 `strip()` 与去换行；如果传入的别名与另一个活跃实体冲突，仍允许落库并在结果中返回 `warnings: ["别名 X 同时属于 e80 ..."]` 提醒 Agent 自行处理。
2. **`memory_forget("e<id>")` 自动清理悬空身份冲突**
   - 归档实体时，自动将该实体所涉的 `open` 身份冲突（`kind='identity'` 且 `items` 包含 `"e<id>"`）标记为 `status='resolved'`、`resolution='auto: entity archived'`，并在工具返回值中告知已联动结案的 `c<id>` 列表，彻底避免“实体已忘但冲突尸体还在”的情况。
3. **`memory_resolve` 决议联动**
   - 当决议 `different_entity` 时，若两个实体之间存在 `source='extracted'` 的共享别名，自动从非主名一侧移除，避免结案后继续互相误命中。

### 3.3 只修纯机械 Bug + 澄清 Prompt 边界（P1，从源头降噪但不乱拦）

1. **修 `extract.py:similar()` 的机械误匹配**
   - 增加**同 `kind` 过滤**（`person` 不和 `thing` 互撞）；
   - 对 GitHub `owner/repo` 格式特判：同 org 不同 repo 不判相似；
   - 子串包含要求基本重叠比例（如短串占长串长度 ≥ 0.4，避免 2~4 字短词撞上 50 字路径/句子）。
2. **修 `mem_identity` 绑错共享通知邮箱**
   - 仅过滤明确的多人共享/系统自动发件箱（如 `notifications@github.com`、`noreply@*`、`no-reply@*`、`donotreply@*`）——**禁止**将其作为唯一身份绑定到 `kind='person'`。
3. **澄清 Prompt（而非写死正则）**
   - `MEMORY_EXTRACT`：用 2~3 句正反例说明：① `aliases` 只放**简称/昵称/英文名等称呼**，不放 URL、文件路径、整句任务或版本号；② 一次性报错、CI 运行记录、临时文件路径不建为实体；③ 单次邮件/通知/公告记为 `event` 而非 `fact`。
   - `MEMORY_JUDGE`：补充明确说明——同一发件人的不同主题邮件/不同次作业公告属于 `unrelated`，不是 `contradicts`。
4. **`open_conflict()` 去重**：同一 `items` 集合已有 `open` 冲突时不重复创建。

### 3.4 让 Agent 具备周期性自愈能力（P2）

- `maintenance.py` 发现积压（如 open 冲突较多或高别名噪音实体出现）时，可触发低优先级整理提醒，由 Agent 自主调用 `memory_search`（含 `kind="conflict"` 与 `view`）→ `memory_save` / `memory_forget` / `memory_resolve` 完成清理，只把真正需要主人拍板的极少数条目拿出来问。

---

## 4. 改动文件总览

- `src/shiritaibot/memory/tools.py`：`memory_search` 支持 `kind="conflict"` 与 `view`（`noisy_aliases` / `candidates`）；`memory_save` 支持 `remove_aliases` / `replace_aliases` / `unbind_identities`。
- `src/shiritaibot/memory/longterm.py`：冲突查询、体检视图、实体卡聚合去重、`head()` 别名截断、`get("e<id>")` 补 `conflicts`、`fact_text()` 带 `#c<id>`、别名删除/替换、身份解绑、`forget("e<id>")` 联动结案悬空身份冲突、`different_entity` 自动清共享别名、`open_conflict()` 去重。
- `src/shiritaibot/memory/extract.py`：`similar()` 同 `kind` + `owner/repo` 特判 + 比例下限；共享系统邮箱不绑 `person` 的 `mem_identity`。
- `src/shiritaibot/prompts/{zh,en}.py`：澄清 `MEMORY_EXTRACT` 与 `MEMORY_JUDGE` 边界。
- `src/shiritaibot/locales/{zh-CN,en}/memory.json`：更新工具参数描述。
