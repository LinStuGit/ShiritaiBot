# QQ 官方 Bot vs OneBot 11 能力边界与升级调研

> 调研日期：2026-12-07
> 适用范围：ShiritaiBot 当前 `qq_official` 适配器与 `onebot11` 适配器（含 `tools/qq.py`、群聊上下文 / Heartflow、主动引擎、表情包系统、WebUI 接入体验）的全面对比，以及 QQ 机器人官方文档（API v2 最新能力）的边界梳理。

---

## 1. 结论速览

ShiritaiBot 当前的 `qq_official` 实现（`src/shiritaibot/adapters/qq_official.py` 与 `src/shiritaibot/adapters/onebot11.py` 中的分发逻辑）停留在较早期的「纯 Webhook + 仅被动回复 + 仅文本/单图」阶段，**与 QQ 机器人 API v2 最新能力存在明显代差**。

经过对照最新 QQ 官方机器人 API v2 文档：

1. **核心使用体验已经可以高度对齐 OneBot 11**（甚至在流式输出、输入状态、合规稳定性上反超 OneBot）：
   - **WebSocket 长连接**已可用，不再强依赖公网 HTTPS 域名、反向代理和 `--allowed-host`。
   - **主动消息**配额已大幅放开（单聊 / 群聊均支持**单对象每日最多 1000 条**，且支持 `is_wakeup` 30 天互动召回），足以支撑 ShiritaiBot 的 **Proactive 主动引擎、Routine 定时任务、Watch 监控告警、跨会话审批提醒、后台长任务回调、Heartflow 群聊主动插话**。
   - **全量群消息（`GROUP_MESSAGE_CREATE`）** + `author.member_nickname` / `author.username` 已开放，配合本地存储可跑通群聊上下文与 Heartflow。
   - **富媒体双向能力**已完善：入站 `attachments` 直接带下载 URL（语音甚至自动转 `voice_wav_url`）；出站支持图片/视频/语音/文件四类（≤5MB `file_data` 直传，大文件支持 4 步分片上传）。
   - **群管理核心接口**已补齐：群成员列表、单人/批量/全员禁言、批量踢人、入群申请事件与审批均已提供官方 REST API（需机器人拥有群管理员权限）。
2. **依然存在不可逾越的平台硬边界**（由 QQ 开放平台隐私隔离与防骚扰策略决定）：
   - **无真实 QQ 号（全 OpenID 隔离体系）**，同一用户在不同群与单聊中的 OpenID 不互通。
   - **无云端历史消息拉取接口**（`get_msg`、`get_group_msg_history`、`get_friend_msg_history`），只能依赖上线后的本地持久化记录。
   - **无好友列表 / 群列表主动拉取接口**，只能通过 `FRIEND_ADD` / `GROUP_ADD_ROBOT` 等生命周期事件在本地维护台账。
   - **无合并转发（收/发）、无群精华管理、无群公告管理、无删除好友、无发送自定义 Ark 群推荐卡、无法撤回他人消息**。
   - **Agent 一键扫码接入**：QQ 官方已推出面向 AI Agent 的扫码快速创建页（如 `https://q.qq.com/qqbot/openclaw/index.html`），但目前**尚未像飞书 `lark-oapi` 那样向任意第三方开源框架开放通用 Device-Flow 扫码自动下发凭据 API**，WebUI 内嵌一键接入仍需采用「引导跳转扫码建 Bot + 粘贴 `AppID:AppSecret`」方案。

---

## 2. 现状诊断：ShiritaiBot 当前 QQ 官方适配器的主要短板

对照当前代码（`src/shiritaibot/adapters/qq_official.py`、`src/shiritaibot/adapters/onebot11.py`、`src/shiritaibot/tools/qq.py`、`docs/QQ-OFFICIAL.md`），现有实现存在以下明显落后之处：

| 模块 | 当前代码实现 | 实际痛点 / 落后点 |
| :--- | :--- | :--- |
| **事件传输方式** | 仅支持 **Webhook HTTP 回调**（`POST /api/adapters/qq-official/{adapter_id}/callback` + Ed25519 验签） | 必须有公网 HTTPS 域名、反向代理、`--allowed-host`、IP 白名单，个人本地部署门槛极高 |
| **主动消息发送** | `AdapterHub._enqueue` 强校验 `current_reply.get()`，无入站锚点直接丢弃并打日志 `officialNoInbound` | Proactive 引擎、Routine 定时任务、Watch 告警、后台任务回调、审批推送、Heartflow 插话**全部不可用** |
| **被动回复约束** | `QQMessage.reply_limit` 群聊硬编码为 `(300, 5)`（5 分钟）；出站文本按 **600 字符**切片 | 群聊被动回复窗口实际已放宽至 **60 分钟**（群主/管理员开发者最高 **50 次**）；600 字切片极易瞬间耗尽单聊 4 次 / 群聊 5 次额度 |
| **群聊非 `@` 消息与心流** | `_receive_qq_official` 收到未唤醒群消息直接 `return`，未接入 `Heartflow` 与 `maybe_interject` | 即使开通 `GROUP_MESSAGE_CREATE` 也只能静默落库，无法像 OneBot 一样自然参与群聊 |
| **发送者昵称** | `record_group` 与 `Context` 直接用 OpenID 充当说话人名称，忽略 `author.member_nickname` / `username` | 群上下文里全是乱码 OpenID，LLM 无法分辨谁在说话 |
| **入站富媒体** | `QQMessage.parse` 仅把 `attachments` 替换成一个 `[附件]` 占位符，直接丢弃 `url` / `filename` / `content_type` | 无法看图、听语音、下载群文件，也无法收集群表情包 |
| **出站富媒体与表情包** | 仅支持 `file_type: 1`（≤5MB Base64 单图）；`<meme>` 标记被直接 `injector.plain()` 剥离 | 无法发文件、视频、语音、大图片，无法发表情包 |
| **QQ 工具集（`tools/qq.py`）** | `connected()` / `bot_for()` 硬编码 `isinstance(bot, OneBot)` | 在 QQ 官方会话下，20 个 `qq_*` 工具**全部不可用**，即便官方已提供发消息/发文件/撤回/群成员/禁言/踢人/入群审批接口 |
| **生命周期事件** | 仅解析 `C2C_MESSAGE_CREATE`、`GROUP_AT_MESSAGE_CREATE`、`GROUP_MESSAGE_CREATE` | 未处理 `GROUP_ADD_ROBOT` / `GROUP_DEL_ROBOT` / `FRIEND_ADD` / `FRIEND_DEL` / `C2C_MSG_REJECT` / `GROUP_JOIN_REQUEST`，无法自动发现新群或感知主动消息开关 |

---

## 3. QQ 官方 Bot 最新重点能力调研

### 3.1 WebSocket 长连接（Gateway）

参考：[WebSocket 方式 | QQ 机器人官方文档](https://bot.q.qq.com/wiki/develop/api-v2/dev-prepare/event-emit/websocket.html)

- **接入流程**：
  1. 用 `AppID` + `AppSecret` 向 `POST https://bots.qq.com/app/getAppAccessToken` 换取 `access_token`（ShiritaiBot 已实现）。
  2. 调用 `GET /gateway`（或 `/gateway/bot`）获取 WSS 地址（如 `wss://api.bot.qq.com/websocket/`）。
  3. 建立 WSS 连接后接收 `OpCode 10 (Hello)`，读取 `heartbeat_interval`（毫秒）。
  4. 发送 `OpCode 2 (Identify)` 鉴权，携带 `token: "QQBot {access_token}"`、`intents` 掩码及 `shard: [0, 1]`。
  5. 收到 `OpCode 0 (READY)` 后进入正常工作态；按 `heartbeat_interval` 发送 `OpCode 1 (Heartbeat)`（携带最新序列号 `s`）；断连时通过 `OpCode 6 (Resume)` 携 `session_id` 与 `seq` 续传，或收到 `OpCode 7 (Reconnect)` / `OpCode 9 (Invalid Session)` 时重连。
- **核心 Intent 位**：
  - `GROUP_AND_C2C_EVENT`（`1 << 25`）：涵盖单聊消息、群 `@` 消息、全量群消息（需后台开通）、加/删好友、加/退群、主动消息开关变更。
  - `GROUP_MEMBER_EVENT`（`1 << 24`）：涵盖入群申请 `GROUP_JOIN_REQUEST` 等群成员管理事件（需机器人为群管理员）。
- **对 ShiritaiBot 的意义**：
  - **零公网门槛**：本地电脑、家庭 NAS、无公网 IP 服务器开箱即用，体验与 OneBot / 飞书长连接一致。
  - **兼容保留 Webhook**：可在配置中增加 `qq_transport: Literal["websocket", "webhook"] = "websocket"`，默认 WebSocket，老用户或高并发多实例集群仍可选 Webhook。

### 3.2 Agent 一键接入与扫码创建

- **官方现状**：
  - QQ 开放平台针对 AI Agent 生态（以 OpenClaw 等为代表）推出了极速扫码创建入口（`https://q.qq.com/qqbot/openclaw/index.html`）：手机 QQ 扫码即可完成开发者实名绑定并一键创建 Bot（单账号可建多个独立 Bot），直接获得 `AppID` 与 `AppSecret`，默认走 WebSocket 长连接，大幅降低了传统开放平台注册、建应用、配回调的门槛。
  - OpenClaw 官方插件 `@tencent-connect/openclaw-qqbot` 在 CLI 内支持扫码登录绑定，但这依赖腾讯为 OpenClaw 开放的专属插件通道。
- **与飞书扫码接入（`src/shiritaibot/web/feishu_qr.py`）的边界对比**：
  - 飞书官方 `lark-oapi` 提供了公开的 Device-Flow 注册协议，ShiritaiBot 可以直接在 WebUI 里渲染二维码并自动回填 `app_id` / `app_secret`。
  - QQ 开放平台目前**尚未公开面向通用第三方框架的「内嵌扫码自动下发 AppID/AppSecret」标准开放接口**。
- **ShiritaiBot 可落地的最佳实践**：
  - 在 WebUI 新手引导（Onboarding Wizard）和适配器添加页提供「QQ 官方 Bot 极速接入」卡片：一键外链打开官方扫码建 Bot 页面 → 用户在页面一键生成并复制 `AppID` / `AppSecret`（支持直接粘贴 `AppID:AppSecret` 复合格式自动拆分）→ 保存后立即通过 WebSocket 建连并回显连通状态与自检诊断。

### 3.3 主动消息、被动回复与互动召回

| 消息类型 | 触发/调用方式 | 时效与次数限制 | 频控与前提 |
| :--- | :--- | :--- | :--- |
| **单聊被动回复** | 携带 `msg_id`（或 `event_id`）+ `msg_seq` | 消息产生后 **60 分钟**内，最多 **4 次** | 全局接口 100 QPS |
| **群聊被动回复** | 携带 `msg_id`（或 `event_id`）+ `msg_seq` | 消息产生后 **60 分钟**内，普通 **5 次**；**开发者为群主/管理员时最高 50 次** | 同上 |
| **单聊主动消息** | **不传 `msg_id` / `event_id`** | 每个好友每天最多 **1000 条** | Bot 维度：认证 10 QPS（未认证 5 QPS 且 30 QPM）；单关系 20 QPM；**用户若关闭主动消息开关会发送失败** |
| **群聊主动消息** | **不传 `msg_id` / `event_id`** | 每个群每天最多 **1000 条** | Bot 维度：认证 60 QPM（未认证 30 QPM）；单关系 20 QPM；受群内主动发言开关约束 |
| **互动召回消息** | 携带 `is_wakeup: true`（不依赖 60 分钟窗口） | 用户主动对话后 **30 天内**分 4 个周期（当天 / 1-3 天 / 3-7 天 / 7-30 天），每周期 **1 条** | 适用于超过被动窗口后的低打扰唤醒 |

- **关键结论**：
  - ShiritaiBot 的出站发送策略应改为：**有有效期内且未超次的 `reply_anchor` 时优先走被动回复；无锚点、锚点过期或次数用尽时自动降级/切换为主动消息**（并在收到 `C2C_MSG_REJECT` / `GROUP_MSG_REJECT` 时记录拒收状态，避免无效重试）。
  - 这样即可彻底打通 **Proactive、Routine、Watch、后台任务通知、审批提醒、Heartflow 群聊主动插话**。

### 3.4 官方 Bot 独有的 AI 交互增强能力（OneBot 不具备）

- **单聊流式消息**：`POST /v2/users/{user_openid}/stream_messages`（50 QPS），支持大模型逐字/分块流式渲染，体验显著优于 OneBot 的整段憋完再发。
- **单聊输入状态**：`POST /v2/users/{user_openid}/messages` 传 `msg_type: 6`（`input_notify`），可在 LLM 思考或调用工具期间展示「输入中...」提示。
- **原生 Markdown / 交互按钮**：`msg_type: 2`（需平台开通对应模板/权限），可用于审批按钮、结构化卡片等交互（可作为文本回复审批的增强项）。

---

## 4. 全功能边界对照表（OneBot 11 vs QQ 官方 Bot）

状态图例：
- 🟢 **完全可对齐**：QQ 官方 API v2 已原生支持，只需在 ShiritaiBot 中补齐适配。
- 🟡 **部分可对齐 / 有条件限制**：可实现核心体验，但受平台权限、开关、频控或字段差异约束，需做降级/适配。
- 🔴 **平台硬边界（无法对齐）**：QQ 官方 API v2 未开放对应能力，仅能放弃或用本地缓存/其他形态替代。

### 4.1 接入、连接与会话基础设施

| 功能项 | OneBot 11 现状 | QQ 官方 Bot 升级上限 | 边界等级 | 具体边界与说明 |
| :--- | :--- | :--- | :---: | :--- |
| **无公网本地连接** | 本地 WS 连 NapCat/LLOneBot | 官方 WebSocket Gateway 出站长连接 | 🟢 | 切换 WS 后完全无需公网 HTTPS/反代 |
| **账号风控与稳定性** | 个人号挂非官方协议端，有冻结风险 | 腾讯官方通道，零协议风控 | 🟢 | 官方 Bot 显著占优 |
| **一键扫码接入** | 依赖外部启动 NapCat 并扫码 | 引导跳转 QQ Agent 极速扫码建 Bot 页 + 粘贴凭据 | 🟡 | 缺少类似飞书 `lark-oapi` 的内嵌 Device-Flow 自动回填 API |
| **统一用户身份（Owner 识别）** | 全局唯一数字 QQ 号，私聊/群聊互通 | 单聊 `user_openid` 与各群 `member_openid` 相互隔离 | 🔴 | **核心差异**：同一人在单聊和不同群里 OpenID 不同，群聊无法自动复用私聊 `owner_id`，需按群单独配置或依赖平台 `union_openid` 能力 |
| **自动启用新加入的群** (`auto_enable_new_groups`) | 监听 `group_increase` 事件 | 监听 `GROUP_ADD_ROBOT` 事件 | 🟢 | 完全可对齐；可同步 `GROUP_DEL_ROBOT` 自动清理/标记退群 |
| **WebUI 群列表/群名展示** | 调 `get_group_list` 实时拉取 | 监听 `GROUP_ADD_ROBOT` 落库 + `GET /v2/groups/{group_openid}/info` 查群名 | 🟡 | 无法拉取「接入前已加入但未触发事件的历史群」，仅对已知群可查群信息 |
| **陌生人/好友过滤** | 调 `get_friend_list` 自动放行好友 | 依赖配置 `owner_id`/`friends` + 监听 `FRIEND_ADD` / `FRIEND_DEL` 本地维护 | 🟡 | 官方无全量好友列表接口，已存量好友需通过首条消息或手动配置录入 |

### 4.2 消息收发、上下文与智能体核心链路

| 功能项 | OneBot 11 现状 | QQ 官方 Bot 升级上限 | 边界等级 | 具体边界与说明 |
| :--- | :--- | :--- | :---: | :--- |
| **单聊 / 群 `@` 消息收发** | `send_private_msg` / `send_group_msg` | `C2C_MESSAGE_CREATE` / `GROUP_AT_MESSAGE_CREATE` | 🟢 | 已有基础，需修复切片长度与回复配额逻辑 |
| **群聊全量消息（非 `@` 旁听）** | 默认收到群内全部消息 | `GROUP_MESSAGE_CREATE`（`1 << 25`） | 🟡 | **有前置条件**：需在开放平台开启「接收所有消息」，且在手机 QQ 群设置中将 Bot 设为「获取群内全部消息」（通常需群主/管理员操作） |
| **群上下文发送者昵称** | `sender.card` / `sender.nickname` | `author.member_nickname` / `author.username` | 🟢 | 当前代码未解析该字段，补齐即可 |
| **群聊 Heartflow & 主动插话** | 基于全量群消息 + 随时发群消息 | 全量群消息 + 群聊主动消息（每日 1000 条） | 🟡 | 依赖群开启「接收所有消息」+「允许主动发言」；受 20 QPM 频控约束 |
| **Proactive / Routine / Watch 主动推送** | 随时发送私聊/群消息 | 主动消息（每日 1000 条）+ `is_wakeup` 召回 | 🟡 | 用户若手动关闭 Bot 资料卡的「主动消息」开关则会失败，需做好拒收状态提示 |
| **跨会话审批提醒与长任务回调** | `notify_owner` 随时推给主人私聊 | 主动消息推给主人单聊 OpenID | 🟢 | 解除当前 `current_reply` 强绑定后即可恢复 |
| **入站图片/语音/视频/文件读取** | 解析 CQ 码 + `file_ref` + `qq_file_download` | 解析 `attachments[].url` / `content_type` / `filename` / `voice_wav_url` | 🟢 | 官方甚至自带语音转 WAV URL，比 OneBot 更省心 |
| **出站图片/视频/语音/文件** | Base64 / URL 发送与上传 | `file_type` 1/2/3/4；≤5MB `file_data` 直传，>5MB 4 步分片上传 | 🟢 | 注意单聊与群聊上传接口独立，`file_info` 有 TTL 且不可跨会话复用 |
| **表情包系统（收集与发送 `<meme>`）** | 自动收集群表情 + 发送 `sub_type: 1` 动画表情 | 从入站 `attachments`（`image/gif` 等）收集 + 出站以 `file_type: 1` 图片发送 | 🟡 | 无法携带 OneBot 的 `sub_type: 1`（QQ 客户端内显示为普通图片/GIF，而非原生收藏表情样式） |
| **引用回复（Quote / Reply）** | `reply` 消息段 | 发送时传 `message_reference` | 🟢 | API v2 原生支持 |
| **群聊 `@` 指定成员 / `@全体`** | `at` 消息段（含 `all`） | 纯文本无真 `@` 提醒；需特定 Markdown 权限/语法，不支持 `@all` | 🟡 | 群聊主动 `@` 他人能力明显弱于 OneBot |
| **长消息自动合并转发** | `onebot_forward_long_messages` 自动打包转发 | 无合并转发 API | 🔴 | 需降级为大段文本（或 Markdown / 文本文件附件）发送 |
| **单聊流式输出、Markdown 与输入中状态** | 不支持 | `stream_messages`（50 QPS）+ `msg_type: 2`（Markdown）+ `msg_type: 6`（`input_notify`） | 🟢 / 🟡 | **官方 Bot 独有优势**，可显著提升 AI 对话体验（Markdown 需平台开通对应权限，未开通时自动降级为纯文本） |

### 4.3 `tools/qq.py` 全部 20 个工具对齐评估

| 工具名 | OneBot 能力 | QQ 官方 Bot 对应 API / 方案 | 边界等级 | 说明与限制 |
| :--- | :--- | :--- | :---: | :--- |
| `qq_message_send` | 发私聊/群聊文本、图片、`@`、引用 | `POST /v2/{users\|groups}/{openid}/messages` + `message_reference` + 富媒体 | 🟡 | 目标 ID 为 OpenID；`@` 成员受限；单条消息图文混排不如 OneBot 自由（通常需分条或 Markdown） |
| `qq_file_send` | 上传群/私聊文件（含群目录） | `file_type: 4`（直传 / 4 步分片上传）+ `msg_type: 7` | 🟡 | 可发送文件，但**不支持指定群文件目录 `folder`** |
| `qq_file_download` | 下载入站附件/图片/视频 | 下载入站 `attachments[].url` / `voice_wav_url` | 🟢 | 需放行 QQ 官方附件 CDN 域名（校验 HTTPS 白名单） |
| `qq_message_recall` | 撤回消息（群管可撤他人） | `DELETE /v2/{users\|groups}/{openid}/messages/{id}` | 🟡 | **仅支持撤回 Bot 自己发出的消息**（一般限 2 分钟内），无法撤回他人消息 |
| `qq_group_members` | 拉取群成员列表与筛选 | `GET /v2/groups/{group_openid}/members`（游标分页，30 条/页，60 QPM） | 🟢 | 需 Bot 为群管理员/具备权限；返回 `member_openid` 而非 QQ 号 |
| `qq_group_ban` | 禁言/解禁群成员 | `POST /v2/groups/{group_openid}/restrict_chat_setting`（60 QPM） | 🟢 | 需 Bot 为群管理员；支持单人/批量（≤20 人，≤30 天）及全员禁言 |
| `qq_group_kick` | 踢出群成员（可选拉黑） | `POST /v2/groups/{group_openid}/batch_remove_members`（30 QPM） | 🟡 | 需 Bot 为群管理员；单次 ≤20 人；**不支持直接勾选拉黑** |
| `qq_request_list` / `qq_request_handle` | 处理好友申请 & 入群/邀群申请 | `GROUP_JOIN_REQUEST` (`1 << 24`) + `POST /v2/groups/{group_openid}/approval_join_request/{member_openid}` | 🟡 | **仅支持入群申请审批**（需 Bot 为群管理员，支持拒绝理由与拉黑）；**无好友申请 / 邀机器人入群审批** |
| `qq_message_get` | 按 ID 查询任意单条消息 | 官方无接口 | 🔴 | 仅能查本地 SQLite 缓存的已收/已发消息（降级） |
| `qq_message_history` | 拉取云端群/好友历史记录 | 官方无接口 | 🔴 | 仅能查本地 `group_messages` / 会话历史（上线前的历史不可见） |
| `qq_forward_send` | 发送合并转发消息 | 官方无接口 | 🔴 | 平台硬边界，不可实现 |
| `qq_forward_get` | 展开/读取合并转发内容 | 官方无接口 | 🔴 | 平台硬边界，入站转发消息无法展开 |
| `qq_friend_list` | 拉取全量好友列表 | 官方无接口 | 🔴 | 仅能展示本地观测到的已知好友 OpenID 台账 |
| `qq_friend_delete` | 删除好友 | 官方无接口 | 🔴 | 平台硬边界 |
| `qq_group_list` | 拉取全量已加群列表 | 官方无接口 | 🔴 | 仅能展示本地通过 `GROUP_ADD_ROBOT` / 入站消息记录的已知群台账 |
| `qq_essence_list` / `add` / `delete` | 群精华消息增删查 | 官方无接口 | 🔴 | 平台硬边界 |
| `qq_notice_list` / `send` / `delete` | 群公告增删查 | 官方无接口 | 🔴 | 平台硬边界 |
| `qq_group_invite` | 发 Ark 群推荐卡拉人入群 | 官方无接口 | 🔴 | 平台硬边界 |

---

## 5. 架构与产品设计上必须面对的 4 个硬约束

在决定把 QQ 官方 Bot 做到尽可能接近 OneBot 时，有 4 个底层约束必须在设计期就明确，避免写出一堆半残逻辑：

1. **OpenID 隔离与多身份映射**
   - OneBot 下 `user_id` 是全局统一的 QQ 号；QQ 官方 Bot 下，主人在单聊里的 `user_openid` 与在 A 群、B 群里的 `member_openid` 互不相同。
   - **建议**：在 `AdapterConfig` 中明确区分 `owner_id`（单聊 `user_openid`）与可选的群内主人映射，或继续保持「仅主人单聊具备 Owner Agent 权限，群聊按群策略执行」的安全边界；同时新增一个**全局 `/id` 指令（`safe` 级别）**，直接返回当前发送者与当前会话的 ID（如单聊 `user_openid`、群聊 `group_openid` 与 `member_openid`），方便主人无需翻 Debug 日志即可将自己的 ID 快速填入配置项。
2. **「能做什么」高度依赖群主/管理员授权**
   - 默认刚拉进群的官方 Bot 只能收到 `@` 消息、被动回复 5 次；要达到接近 OneBot 的体验，必须在后台和手机 QQ 群里同时开启：
     - 接收群内全部消息（解锁群上下文 & Heartflow）
     - 允许机器人主动发言（解锁 Proactive / Routine / 插话）
     - 授予机器人群管理员身份（解锁禁言、踢人、查群成员、入群审批、以及 50 次被动回复上限）
   - **建议**：在 WebUI 的适配器诊断面板中清晰展示各项权限探测结果（如是否收到主动消息拒收事件、是否具备全量群消息等），而不是静默失败。
3. **主动消息配额与用户开关治理**
   - 虽然主动消息配额已放宽到单对象 1000 条/天，但仍受 **20 QPM 单关系频控**与**用户手动关闭开关**影响。
   - **建议**：出站队列保留「被动优先、主动兜底」策略；提高文本分片上限（避免不必要的碎包消耗频控）；监听 `C2C_MSG_REJECT` / `C2C_MSG_RECEIVE` / `GROUP_MSG_REJECT` / `GROUP_MSG_RECEIVE` 记录主动推送可用状态。
4. **工具层需要抽象平台能力，而非硬绑 `OneBot`**
   - 当前 `src/shiritaibot/tools/qq.py` 全量耦合 OneBot 的数字 ID 与 `bot.call(...)`。
   - **建议**：把 `qq_*` 工具按能力分层——双端通用能力（发消息、发文件、下文件、撤回、群成员、禁言、踢人、入群审批）通过统一接口同时支持 `OneBot` 与 `QQOfficial`（参数兼容数字 ID 与 OpenID）；OneBot 专属能力（合并转发、云端历史、精华、公告、好友管理等）继续仅在 `OneBot` 会话下暴露，避免模型看到注定报错的工具。

---

## 6. 建议升级路线图

### Phase 1（P0 — 解除最痛的两个枷锁）
1. **接入 WebSocket Gateway（默认传输模式）**：
   - 在 `src/shiritaibot/adapters/qq_official.py` 实现 `/gateway` 获取、`Hello` / `Identify` / `Heartbeat` / `Resume` / `Reconnect` 状态机，订阅 `GROUP_AND_C2C_EVENT (1 << 25)`；保留 Webhook 作为可选模式（`qq_transport = "websocket" | "webhook"`）。
2. **打通主动消息 & 修正被动回复规则**：
   - 解除 `AdapterHub._enqueue` 对 `current_reply` 的硬性拦截：有未过期且未超次的 `reply_anchor` 时走被动回复，否则走主动消息（不传 `msg_id`）；单聊支持按需降级 `is_wakeup`。
   - 修正群聊被动回复有效期（300s → 3600s）与分片策略，同步监听 `C2C_MSG_REJECT/RECEIVE`、`GROUP_MSG_REJECT/RECEIVE`。
3. **WebUI 接入体验升级与全局 `/id` 指令**：
   - 引导页增加「QQ Agent 极速扫码创建」外链指引与 `AppID:AppSecret` 一键粘贴解析，去除 WebSocket 模式下对公网回调地址的强制提示。
   - 新增全局 `/id` 指令（`safe` 级别，未配置白名单/主人前也可安全触发，仅回显当前发送者与会话 ID），便于主人直接获取并把自己的 `user_openid` / `group_openid` / `member_openid` 填入配置项。

### Phase 2（P1 — 对齐核心聊天、多模态与群聊体验）
1. **入站多模态与说话人信息**：
   - 解析 `author.member_nickname` / `author.username` 传入 `Context.actor_name` 与 `record_group`。
   - 解析 `attachments`（图片、视频、语音 `voice_wav_url`、文件），接入 `file_ref` 与 `qq_file_download`、LLM 视觉读取。
2. **群聊 Heartflow、插话与表情包**：
   - 将 `GROUP_MESSAGE_CREATE` 的非 `@` 群消息接入 `Heartflow`、`maybe_interject` 和 `memes.hooker.observe`。
   - 允许出站 `<meme>` 在官方 Bot 下以 `file_type: 1` 图片形式发送。
3. **全类型富媒体出站与引用回复**：
   - 支持 `file_type` 1/2/3/4 及大文件 4 步分片上传（`upload_prepare` → `PUT` → `upload_part_finish` → `files`）。
   - 支持 `message_reference` 引用回复与 `DELETE` 撤回自身消息。
4. **生命周期事件与自动发现**：
   - 监听 `GROUP_ADD_ROBOT` / `GROUP_DEL_ROBOT` / `FRIEND_ADD` / `FRIEND_DEL`，对齐 `auto_enable_new_groups` 并本地维护已知群/好友清单（配合 `GET /v2/groups/{group_openid}/info` 拉取群名）。

### Phase 3（P2 — 工具集对齐 & 官方独有 AI 体验）
1. **适配 `tools/qq.py` 双端可用子集**：
   - 接入 `qq_message_send`、`qq_file_send`、`qq_file_download`、`qq_message_recall`、`qq_group_members`、`qq_group_ban`、`qq_group_kick` 以及 `GROUP_JOIN_REQUEST` (`1 << 24`) 入群审批。
2. **发挥官方 Bot 独有优势**：
   - 单聊接入 `input_notify`（`msg_type: 6`）输入状态提示。
   - 单聊接入原生 Markdown 渲染（`msg_type: 2`，提供配置开关并在未开通平台权限时自动回退纯文本）。
   - 单聊接入 `stream_messages` 实现 LLM 流式回复。

---

## 7. 参考官方文档

- [事件订阅与通知 — WebSocket 方式](https://bot.q.qq.com/wiki/develop/api-v2/dev-prepare/event-emit/websocket.html)
- [事件订阅与通知 — 概述](https://bot.q.qq.com/wiki/develop/api-v2/dev-prepare/interface-framework/event-emit.html)
- [消息收发概述（主动消息 / 被动消息 / 频控 / 互动召回）](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/overview.html)
- [QQ 开放平台 AI Agent 极速创建入口（OpenClaw 通道）](https://q.qq.com/qqbot/openclaw/index.html)
