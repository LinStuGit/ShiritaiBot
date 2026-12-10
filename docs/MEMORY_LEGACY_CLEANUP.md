# ShiritaiBot 记忆层升级：老库“陈年积垢”的 Agent 自主清理规划

> **核心思路**：下个版本上线记忆层 v2（见 [`docs/MEMORY_V2_UPGRADE.md`](./MEMORY_V2_UPGRADE.md)）时，**不推倒清库，也不写一堆脆弱的离线正则清洗脚本替 Agent 做决定**。
>
> 老库里虽然堆积了不少历史垃圾（脏别名、垃圾实体、错绑邮箱、卡死的冲突），但也混杂着大量有价值的历史记忆和证据链。**最擅长区分“哪些是垃圾、哪些是真记忆”的，恰恰是拥有完整上下文理解能力的 Agent 自己**——之前它清不掉，只是因为缺工具、看不到编号、检索会刷屏。
>
> 所以升级策略非常明确：**数据库零破坏兼容 + 自动快照兜底 + 放手让 Agent 做一次「记忆大扫除」**。

---

## 1. 版本升级时的数据库策略：原样兼容，安全托底

1. **Schema 零破坏升级**
   - v2 改动集中在工具层、渲染层、对齐逻辑与 Prompt，不破坏现有 `mem_*` 表结构；老库（含 `data/state.sqlite3` 及全部 `data/memory-profiles/*/state.sqlite3`）升级后可直接启动，无需停机迁移。
2. **升级前自动一致性快照（唯一必须由代码做的硬保障）**
   - 在执行任何大扫除前（或首次升级启动时），使用 SQLite Online Backup API（`conn.backup()`）生成快照备份到 `backups/state-pre-cleanup-<date>.sqlite3`（注意不用普通文件 `cp`，避免 WAL 未落盘导致备份损坏）。
   - 有了这份快照，无论 Agent 清理过程中怎么改，最坏情况 10 秒就能原样回滚。
3. **升级后不静默改数据**
   - 启动时不做任何自动删除；仅在日志或首次维护巡检中检测旧库积压指标（如 `open_conflicts > 5` 或存在超长/高数量别名实体），提示主人可让 Agent 执行一次记忆整理。

---

## 2. 让 Agent 自己“扫陈年的屎”：标准大扫除工作流

给 Agent 解开手脚（v2 工具到位）后，只需在私聊对它说一句 **“帮我把记忆库里的脏别名、垃圾实体和积压冲突大扫除一下”**（或提供一个内置整理指引 / Skill），Agent 按以下四步自主推进：

```mermaid
flowchart LR
    A[Step 1: 全景体检<br/>memory_search kind=conflict / view] --> B[Step 2: 自主清理明确垃圾<br/>删脏别名 / 解绑错邮箱 / 归档噪音实体]
    B --> C[Step 3: 整理待拍板清单<br/>汇总假冲突批量确认与真歧义]
    C --> D[Step 4: 主人一句拍板<br/>Agent 批量 resolve / merge 落库]
```

### Step 1：全景体检（1~2 轮工具调用，不爆上下文）

Agent 直接使用扩展后的 `memory_search` 拉取轻量清单，不再盲目关键词检索：
- `memory_search(view="noisy_aliases")`：一眼拿到所有别名过多、超长、或跨实体共享别名的实体清单（比如 `e5 ShiritaiBot`、`e33`、`e252` 等）；
- `memory_search(kind="conflict")`：一次性拿到全部 `open` 冲突的 `c<id>`、`items` 和摘要；
- `memory_search(view="candidates")`：按批浏览长期未转正的 `candidate` 实体，识别一次性噪音。

### Step 2：Agent 自主清理“无需打扰主人”的明显垃圾

这部分语义极其清晰，**直接信任 Agent 自己判断并落库**，不需要逐条打扰主人：

| 垃圾类型 | Agent 自主处理方式 | 线上实例举例 |
|----------|-------------------|--------------|
| **明显不是称呼的脏别名** | 对目标实体调 `memory_get("e5")` 看全量别名，再调 `memory_save(kind="entity", entity="e5", replace_aliases=[...])` 一次性换成干净称呼（或用 `remove_aliases`）。 | `e5` 里的 URL、整句定时任务、版本号、`ShiritaiBot-Devs/srtb_plugin_wechat-ai`；各实体的 `sender_display:`、90 字符文件路径、邮件头尖括号。 |
| **共享通知邮箱错绑到个人** | 调 `memory_save(kind="entity", entity="e9", unbind_identities=["email:notifications@github.com"])`。 | `e9 Yumehiro` 上挂着的 `notifications@github.com`。 |
| **明显的一次性噪音实体** | 调 `memory_forget(id="e252", reason="单次 CI 失败通知，非长期实体")`。**同时自动结案引用该实体的 `open` 身份冲突**（`auto: entity archived`），不留尸体冲突。 | `e251/e252`（CI run）、`e253`（裸 URL）、`e31/e178/e224/e225`（临时文件路径）、`e117`（单次报错）；对应 `c3/c19/c22` 自动随之结案。 |

### Step 3：汇总待拍板清单（一轮过，不反复刷屏）

清完 Step 2 后，剩余需要主人授权确认的内容只有两小类，Agent 把它们压缩成一张精简列表一次发给主人：

1. **成批假阳性冲突一键确认**：
   - 如同一发件人不同邮件/公告被误判矛盾的冲突（`c8/c9` 网络学堂、`c11/c12` ZA Bank、`c18` OpenRouter、`c20/c21` OpenAI）以及未随归档自动结案的假身份冲突（`c1`、`c4`）。
   - 主人只需回一句“这批假冲突按建议全部处理”，Agent 以该回复作为 `owner_quote` 一次性批量调完 `memory_resolve`——既省精力，又守住「冲突决议必有主人授权」的证据原则。
2. **极少数真歧义与实体合并**：
   - **合并建议**：如 `e5 ShiritaiBot` 与 `e33 ShiritaiBot-Devs/ShiritaiBot` 是否合并、`e3/e114/e123`（HSBC）是否合并、`e150` 与 `e158`（`agy`）是否为同一实体；
   - **真实冲突**：如 `c6`（金价提醒规则）、`c14`（工科领导力微信群归属）、`c17`（昵称归属）。

### Step 4：批量落库与收尾

主人回复后，Agent 依次调用 `memory_save(merge=...)` 与 `memory_resolve(...)` 全部落库：
- 每次改动自动触发 `load_aliases()` 与增量索引更新；
- 若单次整理条目特别多，按批处理（每批 15~20 个），避免单轮对话上下文过长。

---

## 3. 安全护栏：放手给 Agent，同时保证“扫不坏”

1. **大扫除前强制快照**：备份 `state.sqlite3`，保留 30 天，随时可一键回退。
2. **硬保护不可删对象**：继续保留现有保护——`role='owner'` 主人实体不可遗忘、不可被合并；`memory_forget` 是软归档（`status='archived'`）而非物理 `DELETE`，历史证据仍在库中。
3. **归档自动清尸体冲突**：`memory_forget("e<id>")` 自动结案引用该实体的 `open` 身份冲突（`auto: entity archived`），确保不会留下永远清不掉的幽灵冲突。
4. **收尾索引校验**：提供轻量 `shiritaibot memory reindex`（可选），全量重建体量极小的 `mem_fts`（< 1 秒）并检查无孤立 `conflicted` 事实。

---

## 4. 从“一次性大扫除”到“长期自愈”

把这次老库大扫除的流程沉淀为标准的 **Memory Hygiene 整理指引 / Skill**：

- **升级当次**：主人主动喊一声“帮我清理下老记忆库”，Agent 跑完 Step 1~4，把陈年积垢一次清空；
- **以后常态**：每当 `maintenance.py` 发现 `open` 冲突积压或噪音指标抬头，只需发一条低优先级提醒，由 Agent 自主发起轻度整理——**记忆库不需要靠越来越复杂的正则去“防死”，而是靠 Agent 定期自我代谢保持干净。**
