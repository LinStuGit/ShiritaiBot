# ShiritaiBot 首次配置引导（Onboarding Wizard）设计文档

日期：2026-12-03　状态：设计草案（待评审后进入开发）

> **技术约束**：基于现有 `web/` 技术栈（React 19 + TypeScript 5.8 + Tailwind CSS v4 + Radix UI + Lucide Icons + TanStack Query），**全部动画使用纯 CSS `@keyframes` 与 CSS Transitions 实现，不引入 `framer-motion` 等额外动画依赖**；全程复用现有后端 REST / SSE 接口，不破坏已有配置结构。

---

## 一、设计目标与核心原则

1. **一次浮窗完成「冷启动 → 首次对话」闭环**：新用户首次打开 WebUI 或桌面端时，无需在 13 个设置页之间来回摸索，只需在居中浮窗里按顺序完成 **称呼 → 提供商 → 4 个核心模型路由 → 第一次对话创建日程**，5 分钟内跑通完整体验。
2. **借鉴浮窗节奏与呼吸感**：
   - 居中悬浮卡片（`rounded-[16px]`），带克制的背景暗化与轻微毛玻璃遮罩，既聚焦又不割裂底层工作台。
   - **双尺寸动态形变**：简单表单步骤使用紧凑单栏（`500px` 宽），需要预览或交互的步骤（提供商探测、4 路模型分配、浮窗内第一次对话）平滑展宽为双栏（`960px` 宽），最后一步再优雅收束回中宽阅读卡片（`680px` 宽）。
   - **顶部细条进度 + 底部等宽状态栏**：顶部 `4px` 分段进度条，底部固定 `48px` 元信息栏（左侧当前阶段名，右侧语言切换、步骤计数 `第 N / 6 步` 与「稍后配置」退出入口）。
3. **非强制、可回退、不卡死**：
   - 只有「配置提供商」与「配置核心模型」是体验第一次对话的前置条件；其余步骤（称呼、第一次对话、QQ/记忆扩展介绍）均允许一键跳过或稍后在设置中心补配。
   - **已有配置的老用户不被打扰**：检测到已有启用的提供商与核心路由时默认不自动弹出；任何时候可在「设置 → 通用」点击「重新运行配置引导」再次唤起。
4. **品牌一致性**：保留 ShiritaiBot 品牌蓝（Light `#4D6BFE` / Dark `#5B7BFF`）与像素小人 `WelcomeAvatar`（`/avatar/avatar.png`），浅色/深色/跟随系统三态主题开箱即用。

---

## 二、总体流程与浮窗尺寸状态机

共 **6 个步骤**，分为 3 种容器形态（`compact` / `wide` / `medium`）：

```mermaid
flowchart LR
  S1["1. 欢迎\nWelcome\ncompact · 500×580"] --> S2["2. 称呼设定\nIdentity\ncompact · 500×620"]
  S2 -->|"expand 展宽"| S3["3. 配置提供商\nProvider\nwide · 960×648"]
  S3 --> S4["4. 分配核心模型\nModels & Routes\nwide · 960×656"]
  S4 -->|"保存配置 saveConfig()"| S5["5. 第一次对话\nFirst Chat · 创建日程\nwide · 960×656"]
  S5 -->|"collapse 收束"| S6["6. 更多玩法\nExplore More · 非强制\nmedium · 680×620"]
  S6 --> Done["进入 ShiritaiBot 工作台"]
```

| 步骤 | `stepKey` | 阶段名（底部状态栏） | 容器模式 | 目标尺寸（桌面端） | 切换形变方向 | 是否必填 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Step 1 | `welcome` | `欢迎` / `Welcome` | `compact` | `500px × 580px` | — | 否 |
| Step 2 | `identity` | `身份与称呼` / `Identity` | `compact` | `500px × 620px` | `forward` / `backward` | 否（有默认值） |
| Step 3 | `provider` | `模型提供商` / `Provider` | `wide` | `960px × 648px` | `expand`（从 2→3） | 是（可稍后配置） |
| Step 4 | `models` | `模型路由` / `Model Routes` | `wide` | `960px × 656px` | `forward` / `backward` | 是（至少 1 个模型） |
| Step 5 | `first-chat` | `第一次对话` / `First Chat` | `wide` | `960px × 656px` | `forward` / `backward` | 否（可跳过） |
| Step 6 | `explore` | `探索更多` / `Explore More` | `medium` | `680px × 620px` | `collapse`（从 5→6） | 否（纯介绍） |

> **与现有 `WorkspaceWelcome` 的衔接**：新版工作台首次启动时，将原先 4 步纯展示型 `WorkspaceWelcome` 合并升级为本配置引导浮窗，避免用户刚关掉一个欢迎弹窗又弹出第二个配置弹窗。界面版本切换（`modern` / `legacy`）保留在「设置 → 外观」中。

---

## 三、公共浮窗框架与排版标尺

所有 6 个步骤共享同一套浮窗外框（`OnboardingModalFrame`）：

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│  ▓▓▓▓▓▓▓  ▓▓▓▓▓▓▓  ░░░░░░░  ░░░░░░░  ░░░░░░░  ░░░░░░░          [跳过 / ×]   │ ← 顶部进度区 (52px)
├──────────────────────────────────────────────────────────────────────────────┤
│                                                                              │
│                                                                              │
│                     动态内容区 (OnboardingAnimatedSurface)                    │ ← flex-1, min-h-0
│                     compact: 单栏居中 max-w-[420px]                           │
│                     wide:    左栏 44% (操作/表单) | 右栏 56% (预览/对话)       │
│                     medium:  单栏居中 max-w-[600px]                           │
│                                                                              │
│                                                                              │
├──────────────────────────────────────────────────────────────────────────────┤
│  模型提供商                                       [中 / EN]  ·  第 3 / 6 步  │ ← 底部状态栏 (48px)
└──────────────────────────────────────────────────────────────────────────────┘
```

### 公共排版与尺寸规范

| 元素 | 规格 |
| :--- | :--- |
| **背景遮罩（Overlay）** | `rgba(15, 23, 42, 0.36)`（深色模式 `rgba(0, 0, 0, 0.56)`）+ `backdrop-filter: blur(6px)` |
| **浮窗容器** | 圆角 `16px`，边框 `1px solid var(--ob-border)`，阴影 `0 24px 64px -12px rgba(15, 23, 42, 0.18)`，最大高度 `min(656px, calc(100dvh - 48px))`，最大宽度 `min(targetWidth, calc(100vw - 32px))` |
| **顶部进度条** | 6 条等宽 `4px` 高圆角胶囊（`gap: 6px`，`max-width: 360px`），已完成项为 `var(--accent)` 40% 透明度，当前项为 `var(--accent)` 实心并带微妙流光，未开始为 `var(--ob-track)` |
| **步骤主标题（`h2`）** | `22px` / `font-weight: 600` / `line-height: 1.3` / `letter-spacing: -0.02em` / `color: var(--text-strong)` |
| **步骤副标题（`p`）** | `13.5px` / `line-height: 1.55` / `color: var(--muted)`，严格控制在 1–2 行 |
| **区块眉标** | `11.5px` / `font-weight: 600` / `letter-spacing: 0.04em` / `text-transform: uppercase`（英文）/ `color: var(--muted)` |
| **主操作按钮** | 高 `42px`（表单内紧凑按钮 `34px`），圆角 `10px`，品牌蓝 `var(--accent)`，悬停 `var(--accent-strong)`，按下 `scale(0.98)` |
| **次操作按钮** | 高 `42px`，圆角 `10px`，`1px solid var(--border)`，背景 `var(--panel)`，文字 `var(--text)` |
| **底部状态栏** | 高 `48px`，上边框 `1px solid var(--border)`，背景 `var(--bg-raised)`，等宽数字 `font-variant-numeric: tabular-nums`，字号 `12px`，颜色 `var(--muted)`；当前步数字使用 `var(--text-strong)` 高亮 |

---

## 四、分步详细设计（排版 + 交互 + 完整文案）

### Step 1：欢迎（Welcome）

- **容器尺寸**：`compact`（`500px × 580px`）
- **视觉焦点**：居中的像素形象 `WelcomeAvatar`（放大至 `1.35×` 展示，首次进入自动触发 `appear` 出场动作，点击可触发随机互动动作），背后叠一层极柔和的品牌蓝呼吸光晕；下方是简洁的品牌名、一句核心价值主张、3 个一行精简能力标签，以及主按钮。

#### 排版线框

```text
┌────────────────────────────────────────────────────────┐
│  ▓▓▓▓▓▓  ░░░░░░  ░░░░░░  ░░░░░░  ░░░░░░  ░░░░░░   [×] │
│                                                        │
│                    ╭──────────────╮                    │
│                    │  (呼吸光晕)   │                    │
│                    │  WelcomeAvatar│  ← 88×88px 居中   │
│                    ╰──────────────╯                    │
│                                                        │
│                  你好，我是 ShiritaiBot                 │ ← 24px semibold
│         你的私人 AI 伙伴，随时待命，也懂你的日常。        │ ← 14px muted, 最多2行
│                                                        │
│        ┌──────────────────────────────────────┐        │
│        │  💬 多端陪伴   📅 日程事务   🧠 长期记忆 │        │ ← 3 枚轻胶囊，gap-2
│        └──────────────────────────────────────┘        │
│                                                        │
│               预计只需 2 分钟完成基础配置                │ ← 12px muted
│                                                        │
│        ┌──────────────────────────────────────┐        │
│        │           开始配置  →                │        │ ← 44px 品牌蓝主按钮
│        └──────────────────────────────────────┘        │
│                       稍后自己配置                      │ ← 12.5px 幽灵文字按钮
│                                                        │
├────────────────────────────────────────────────────────┤
│  欢迎                             [中 / EN] · 第 1 / 6 步│
└────────────────────────────────────────────────────────┘
```

#### 完整文案

| 位置 | 中文（zh-CN） | 英文（en） |
| :--- | :--- | :--- |
| 阶段名 | `欢迎` | `Welcome` |
| 主标题 | `你好，我是 ShiritaiBot` | `Hi, I'm ShiritaiBot` |
| 副标题 | `你的私人 AI 伙伴——能聊日常、管日程、跑工具，也会慢慢记住你的习惯。` | `Your personal AI companion — ready to chat, manage routines, run tools, and remember what matters.` |
| 能力胶囊 1 | `多端对话` | `Multi-channel Chat` |
| 能力胶囊 2 | `日程与工具` | `Routines & Tools` |
| 能力胶囊 3 | `长期记忆` | `Long-term Memory` |
| 耗时提示 | `预计只需 2 分钟，即可完成基础配置并开始第一次对话` | `Takes about 2 minutes to set up and start your first chat` |
| 主按钮 | `开始配置` | `Get Started` |
| 次按钮 | `稍后自己配置` | `Configure later` |

---

### Step 2：认识彼此（Bot 与主人称呼）

- **容器尺寸**：`compact`（`500px × 620px`）
- **配置字段映射**：
  - `config.assistant_name`（Bot 称呼，默认 `"Shiritai"` 或当前配置值）
  - `config.owner_name`（主人称呼，默认 `""`，占位符引导填写）
- **交互亮点**：
  - 下方内置一张**实时打招呼预览卡**（模拟工作台对话样式）：用户每敲一个字符，预览气泡中的称呼立即更新，并触发轻微的文字高光反馈，让枯燥的表单立刻有「正在唤醒一个伙伴」的温度。
  - 输入框下方提供 3–4 个**快捷建议胶囊**（借鉴 Einsia-Partner `PersonalizeStep` 的 Tag suggestions），点一下即可填入。

#### 排版线框

```text
┌────────────────────────────────────────────────────────┐
│  ▓▓▓▓▓▓  ▓▓▓▓▓▓  ░░░░░░  ░░░░░░  ░░░░░░  ░░░░░░   [×] │
│  [← 返回]                                              │
│                                                        │
│                    先互相认识一下吧                     │ ← 22px semibold 居中
│                                                         │ 
│                                                        │
│  BOT 的名字                                            │ ← 11.5px 眉标
│  ┌──────────────────────────────────────────────────┐  │
│  │ Shiritai                                         │  │ ← 40px 单行输入框
│  └──────────────────────────────────────────────────┘  │
│  快捷建议： [Shiritai]  [小知]  [爱丽丝]  [小助手]       │ ← 可点击胶囊
│                                                        │
│  希望它怎么称呼你                                       │
│  ┌──────────────────────────────────────────────────┐  │
│  │ 例如：主人，或你的昵称                       │  │ ← 40px 单行输入框
│  └──────────────────────────────────────────────────┘  │
│  快捷建议： [主人]  [老板]  [朋友]                      │
│                                                        │
│  ┌─ 实时预览 ───────────────────────────────────────┐  │
│  │  [头像]  Shiritai                                │  │ ← 圆角 12px 浅底卡
│  │  「你好，{主人}！我是 {Shiritai}，                │  │   名字用品牌蓝加粗
│  │   很高兴认识你，接下来帮我接上大脑吧。」            │  │
│  └──────────────────────────────────────────────────┘  │
│                                                        │
│        ┌──────────────────────────────────────┐        │
│        │              下一步  →               │        │ ← 42px 品牌蓝主按钮
│        └──────────────────────────────────────┘        │
├────────────────────────────────────────────────────────┤
│  身份与称呼                        [中 / EN] · 第 2 / 6 步│
└────────────────────────────────────────────────────────┘
```

#### 完整文案

| 位置 | 中文（zh-CN） | 英文（en） |
| :--- | :--- | :--- |
| 阶段名 | `身份与称呼` | `Identity` |
| 主标题 | `先互相认识一下吧` | `Let's introduce ourselves` | 
| 字段 1 眉标 | `BOT 的名字` | `BOT NAME` |
| 字段 1 占位符 | `例如：Shiritai、小知` | `e.g. Shiritai, Nova` |
| 字段 1 建议 | `Shiritai` / `小知` / `爱丽丝` / `小助手` | `Shiritai` / `Nova` / `Alice` / `Buddy` |
| 字段 2 眉标 | `希望它怎么称呼你` | `HOW SHOULD IT CALL YOU` |
| 字段 2 占位符 | `例如：主人、或你的昵称` | `e.g. your nickname or first name` |
| 字段 2 建议 | `主人` / `老板` / `朋友` | `Boss` / `Master` / `Friend` |
| 实时预览（已填称呼） | `「你好，{owner}！我是 {bot}，很高兴认识你，接下来帮我接上大脑吧。」` | `"Hi {owner}! I'm {bot}. Nice to meet you — let's connect my brain next."` |
| 实时预览（未填主人名） | `「你好呀！我是 {bot}，很高兴认识你，接下来帮我接上大脑吧。」` | `"Hi there! I'm {bot}. Nice to meet you — let's connect my brain next."` |
| 主按钮 | `下一步` | `Continue` |

---

### Step 3：接入大脑（配置提供商 Provider）

- **容器尺寸**：`wide`（`960px × 648px`）— 从 Step 2 切入时触发 **`expand` 展宽形变动画**。
- **配置字段映射**：向 `config.providers` 新增或编辑 `ProviderConfig`（`id`、`enabled: true`、`protocol`、`base_url`、`api_key`、`proxy`），复用 `web/src/config/provider-presets.ts` 的 `PROVIDER_PRESETS`。
- **交互亮点**：
  - **左栏（46% 宽，`416px`）**：
    - 顶部是 **2×3 热门预设快捷网格**（OpenAI、DeepSeek、Anthropic、Gemini、并行智算云、OpenAI 兼容），选中预设后自动填充 `protocol` 与 `base_url`，免去手敲地址和选协议的心智负担。
    - 精简表单只保留 **3 个高频项**：`提供商标识（id）`、`API Base URL`、`API Key`（带内置显隐眼标）；`协议类型` 与 `HTTP 代理` 收纳进底部单行可折叠「高级选项 ▸」。
    - 若用户已在草稿中配置了多个提供商，顶部显示可切换的提供商胶囊标签（如 `[deepseek ✓] [+ 添加提供商]`），支持为不同路由准备多个提供商。
  - **右栏（54% 宽，浅灰预览面板 `bg-raised`）**：
    - 顶部操作栏：「获取可用模型」（调用 `client.discoverModels(draftProvider)`）+ 搜索过滤框。
    - **3 种清晰状态**：
      1. *未填写密钥前*：温和的说明卡片，解释「你的 API Key 仅保存在本机配置文件中，不会上传到第三方服务器」，并列出各常见提供商获取 Key 的简短提示。
      2. *拉取中*：3 行骨架屏微光动画（`ob-shimmer`）。
      3. *拉取成功*：展示发现的模型列表（带模型 ID 与可选价格标签），用户可以直接勾选想导入的模型（默认智能预选 1–3 个常用模型，也可点击「手动添加模型 ID」兜底）。

#### 排版线框

```text
┌────────────────────────────────────────────────────────────────────────────────────────┐
│  ▓▓▓▓▓▓  ▓▓▓▓▓▓  ▓▓▓▓▓▓  ░░░░░░  ░░░░░░  ░░░░░░                                   [×] │
├────────────────────────────────────────┬───────────────────────────────────────────────┤
│  [← 返回]                              │  可用模型探测                [↻ 获取模型列表] │
│                                        │  ┌─────────────────────────────────────────┐  │
│  接入模型提供商                         │  │ 🔍 搜索模型名称...                     │  │
│  选择一个常用预设并填入 API Key。        │  └─────────────────────────────────────────┘  │
│                                        │                                               │
│  [● deepseek]  [+ 再加一个]            │  已发现 12 个模型（已勾选 2 个导入下一步）      │
│                                        │  ┌─────────────────────────────────────────┐  │
│  选择预设                               │  │ [✓] deepseek-chat        $0.27 / $1.10 │  │
│  ┌──────────┐ ┌──────────┐ ┌────────┐ │  ├─────────────────────────────────────────┤  │
│  │ DeepSeek │ │  OpenAI  │ │ Gemini │ │  │ [✓] deepseek-reasoner    $0.55 / $2.19 │  │
│  ├──────────┤ ├──────────┤ ├────────┤ │  ├─────────────────────────────────────────┤  │
│  │Anthropic │ │并行智算云│ │兼容接口│ │  │ [ ] deepseek-coder                     │  │
│  └──────────┘ └──────────┘ └────────┘ │  └─────────────────────────────────────────┘  │
│                                        │                                               │
│  API Base URL                          │  没看到想要的模型？                            │
│  ┌──────────────────────────────────┐  │  ┌───────────────────────────────┐ ┌───────┐ │
│  │ https://api.deepseek.com         │  │  │ 手动输入模型 ID，如 gpt-5-mini │ │ +添加 │ │
│  └──────────────────────────────────┘  │  └───────────────────────────────┘ └───────┘ │
│                                        │                                               │
│  API Key                               │  🔒 密钥仅保存在你的本机配置中，直连目标接口。 │
│  ┌──────────────────────────────────┐  │                                               │
│  │ sk-•••••••••••••••••••••••  [👁] │  │                                               │
│  └──────────────────────────────────┘  │                                               │
│  ▸ 高级选项（协议 / 标识 / 代理）        │                                               │
│                                        │                                               │
│  ┌──────────────────────────────────┐  │                                               │
│  │          下一步：分配模型  →      │  │                                               │
│  └──────────────────────────────────┘  │                                               │
├────────────────────────────────────────┴───────────────────────────────────────────────┤
│  模型提供商                                                  [中 / EN]  ·  第 3 / 6 步 │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

#### 完整文案

| 位置 | 中文（zh-CN） | 英文（en） |
| :--- | :--- | :--- |
| 阶段名 | `模型提供商` | `Provider` |
| 左栏主标题 | `接入模型提供商` | `Connect a Model Provider` |
| 左栏副标题 | `选择一个预设并填入 API Key，支持先拉取模型列表验证连通性。` | `Pick a preset and enter your API key. Fetch models to verify connectivity.` |
| 预设标签 | `DeepSeek` / `OpenAI` / `Gemini` / `Anthropic` / `并行智算云` / `OpenAI 兼容` | `DeepSeek` / `OpenAI` / `Gemini` / `Anthropic` / `Paratera` / `OpenAI Compatible` |
| 高级折叠 | `高级选项（协议类型、标识 ID、代理）` | `Advanced (Protocol, ID, Proxy)` |
| 右栏标题 | `可用模型` | `Available Models` |
| 拉取按钮 | `获取模型列表` / `获取中…` | `Fetch Models` / `Fetching…` |
| 右栏空态标题 | `填入 API Key 后获取模型` | `Enter an API key to discover models` |
| 右栏空态说明 | `点击上方「获取模型列表」即可自动检测可用模型；如果提供商不支持列出模型，也可以直接在下方手动输入模型 ID。` | `Click "Fetch Models" to discover available models automatically, or add a model ID manually below.` |
| 隐私提示 | `密钥仅保存在你的本机配置文件中，请求由本机直连提供商。` | `Your API key is stored locally and sent only to the provider you configure.` |
| 手动添加占位符 | `手动输入模型 ID（如 deepseek-chat）` | `Enter model ID manually (e.g. gpt-5-mini)` |
| 错误提示 | `获取失败：{error}。请检查 Base URL、API Key 或代理设置，也可以手动添加模型。` | `Failed to fetch: {error}. Check your Base URL, API key, or proxy, or add a model manually.` |
| 主按钮 | `下一步：分配模型` | `Next: Assign Models` |

---

### Step 4：分配核心模型（Chat / Agent Chat / Agent Work / Light）

- **容器尺寸**：`wide`（`960px × 656px`）
- **配置字段映射**：
  - `config.routes.chat` → **Chat 模型**
  - `config.routes.agent_chat` → **Agent Chat 模型**
  - `config.routes.agent` → **Agent Work 模型**
  - `config.routes.light` → **Light 模型（分诊与摘要）**
  - `config.agent_split`：当 `agent_chat` 与 `agent` 选用不同模型时自动设为 `true`，相同时可保持 `false`（或在右侧说明中直观展示）。
- **交互亮点**：
  - **降低新手门槛的双模式切换**：左栏顶部提供极简 2 项分段器（符合 Settings Spec 铁律，每项 ≤ 4 字）：`[快速统一]` vs `[按需分工]`。
    - **快速统一**：选定 1 个主力模型，自动同时填入 `Chat`、`Agent Chat`、`Agent Work`、`Light` 四个槽位，10 秒搞定。
    - **按需分工**：展开 4 个清晰卡片槽位，每个槽位用一句话讲清「它负责什么 + 推荐什么类型的模型」，支持从 Step 3 导入的模型下拉选择（也支持直接在下拉底部点「+ 手动输入新模型」）。
  - **右栏（实时架构与连通性面板）**：
    - 上半区：**4 角色分工可视化流图**（纯 HTML/CSS 绘制，随左侧焦点高亮对应节点）：
      - 用户消息进入 → 日常群聊走 **Chat**；私聊/工作台聊天走 **Agent Chat**；需要调用工具/建日程/读文件时转交 **Agent Work**；后台压缩摘要与事件分诊交给 **Light**。
    - 下半区：**一键连通性检测**（调用 `client.testModel(provider, model)` 对已选的去重模型逐一并发测试），实时展示延迟（如 `320ms`）与成功描边打勾动画。
  - 点击「保存配置并开始体验」时，真正调用 `client.saveConfig(draft, revision)` 持久化 Step 2–4 的全部修改（失败时内联报错可重试）。

#### 排版线框

```text
┌────────────────────────────────────────────────────────────────────────────────────────┐
│  ▓▓▓▓▓▓  ▓▓▓▓▓▓  ▓▓▓▓▓▓  ▓▓▓▓▓▓  ░░░░░░  ░░░░░░                                   [×] │
├─────────────────────────────────────────────┬──────────────────────────────────────────┤
│  [← 返回]              [快速统一 | 按需分工] │  角色分工一览                             │
│                                             │  ┌────────────────────────────────────┐  │
│  为不同场景分配模型                          │  │  💬 Chat        日常群聊、快速闲聊  │  │
│  可以先用一个模型跑通，以后再按成本细调。      │  │  ✨ Agent Chat  私聊陪伴与日常问答  │  │
│                                             │  │  🛠 Agent Work  调用工具、创建日程  │  │
│  ┌─ 💬 Chat 默认模型 ─────────────────────┐ │  │  ⚡ Light       上下文摘要与事件分诊│  │
│  │ 群聊等日常对话回复                      │ │  └────────────────────────────────────┘  │
│  │ [deepseek / deepseek-chat           ▾] │ │                                          │
│  └────────────────────────────────────────┘ │  模型连通性检查              [▶ 立即测试] │
│  ┌─ ✨ Agent Chat 模型 ───────────────────┐ │  ┌────────────────────────────────────┐  │
│  │ 私聊与网页端的日常陪伴和问答             │ │  │ ● deepseek-chat        ✓ 340ms     │  │
│  │ [deepseek / deepseek-chat           ▾] │ │  ├────────────────────────────────────┤  │
│  └────────────────────────────────────────┘ │  │ ● deepseek-reasoner    ✓ 610ms     │  │
│  ┌─ 🛠 Agent Work 模型 ───────────────────┐ │  └────────────────────────────────────┘  │
│  │ 执行多步工具调用与长程任务（如建日程）    │ │                                          │
│  │ [deepseek / deepseek-reasoner       ▾] │ │  💡 提示：如果 Agent Chat 与 Agent Work  │
│  └────────────────────────────────────────┘ │     选择了不同模型，系统会自动开启智能分流。│
│  ┌─ ⚡ Light 轻量模型 ────────────────────┐ │                                          │
│  │ 短期记忆摘要、上下文压缩与事件分诊        │ │                                          │
│  │ [deepseek / deepseek-chat           ▾] │ │                                          │
│  └────────────────────────────────────────┘ │                                          │
│                                             │                                          │
│  ┌────────────────────────────────────────┐ │                                          │
│  │       保存配置，开始第一次对话  →       │ │                                          │
│  └────────────────────────────────────────┘ │                                          │
├─────────────────────────────────────────────┴──────────────────────────────────────────┤
│  模型路由                                                    [中 / EN]  ·  第 4 / 6 步 │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

#### 完整文案

| 位置 | 中文（zh-CN） | 英文（en） |
| :--- | :--- | :--- |
| 阶段名 | `模型路由` | `Model Routes` |
| 主标题 | `为不同场景分配模型` | `Assign Models to Roles` |
| 副标题 | `不同任务可搭配不同模型兼顾效果与成本；新手可以直接用一个模型快速开始。` | `Pair different models for quality and cost, or use one model for everything to start fast.` |
| 分段器 | `快速统一` / `按需分工` | `Single Model` / `By Role` |
| 路由 1：Chat | 标题：`Chat 默认模型`<br>简述：`用于群聊等 Chat 模式对话，适合响应快、表达自然的模型。` | Title: `Chat Model`<br>Desc: `Handles casual and group chats. Fast, natural models work best.` |
| 路由 2：Agent Chat | 标题：`Agent Chat 模型`<br>简述：`用于私聊与网页端的日常问答和陪伴，适合知识面广、语气温润的模型。` | Title: `Agent Chat Model`<br>Desc: `Handles everyday 1-on-1 conversations in Agent mode.` |
| 路由 3：Agent Work | 标题：`Agent Work 模型`<br>简述：`负责调用工具、读写文件、创建日程等实际任务，适合工具调用稳定的强模型。` | Title: `Agent Work Model`<br>Desc: `Runs multi-step tool calls and tasks like creating routines.` |
| 路由 4：Light | 标题：`Light 轻量模型`<br>简述：`负责后台记忆摘要、上下文压缩与事件分诊，适合便宜快速的小模型。` | Title: `Light Model`<br>Desc: `Handles background summaries, compression, and event triage.` |
| 测试按钮 | `测试连通性` / `测试中…` / `重新测试` | `Test Models` / `Testing…` / `Retest` |
| 测试状态 | `已连通 · {ms}ms` / `连接失败：{error}` / `未测试` | `Connected · {ms}ms` / `Failed: {error}` / `Not tested` |
| 分流提示 | `已为 Agent Chat 与 Agent Work 分配不同模型，将自动启用智能分流。` | `Different models selected for Agent Chat and Agent Work — automatic split enabled.` |
| 主按钮 | `保存并开始第一次对话` / `保存中…` | `Save & Start First Chat` / `Saving…` |

---

### Step 5：第一次对话（在浮窗里让模型创建一个日程）

- **容器尺寸**：`wide`（`960px × 656px`）
- **核心理念**：**让配置立刻产生真实反馈**。
- **会话与数据流**：
  - 直接向主会话 `web:owner` 发送消息（`client.sendMessage(text, "web:owner")`），订阅已有 SSE 实时事件流，渲染流式回复与工具调用行（复用 `MessageBody` / `ToolCallRow` 的轻量样式）。好处是**引导结束后进入主工作台，这段温暖的初次对话和刚刚创建的日程都真实存在，没有割裂感**。
  - 进入 Step 5 时先记录当前 `client.routines()` 的 ID 集合作为基线；对话期间每当收到工具完成事件或回复结束时刷新 `client.routines()`，对比发现新日程即视为任务达成！
- **左右分栏布局**：
  - **左栏（38% 宽，`356px`）**：
    - 标题 + 任务说明 + **「实时日程回显卡」**：
      - *创建前*：虚线占位框，显示脉冲小圆点「等待 {bot} 为你创建第一条日程…」。
      - *创建后*：播放 `ob-routine-land` 弹入动效，变为实心卡片，展示刚创建的日程标题、时间（如 `明天 10:00`）、类型徽章，右上角亮起绿色勾选印记 `✓ 已写入日程表`。
    - 底部按钮区：任务完成后「继续」按钮高亮为品牌蓝并带轻微提示；任何时候均提供「跳过体验」次按钮。
  - **右栏（62% 宽，`OnboardingChatPane`）**：
    - 独立的圆角对话舱（`rounded-[12px] border border-border bg-panel`），顶部是极简会话栏（`[头像] {bot} · 在线`）。
    - 开场由系统在前端展示一条温暖的引导气泡（不污染后端历史）：「配置好啦！试试让我帮你创建一条日程吧，点击下方示例或直接输入都可以。」
    - 底部输入框**已预填好一段可直接发送的提示语**（用户也可以自由修改，或点上方 2 个快捷示例芯片替换）：
      - 默认预填：`帮我创建一个日程：明天上午 10 点提醒我熟悉 ShiritaiBot 的常用功能`
      - 快捷替换 2：`今晚 9 点提醒我喝水休息 5 分钟`
      - 快捷替换 3：`每周一上午 9 点提醒我整理本周计划`

#### 排版线框

```text
┌────────────────────────────────────────────────────────────────────────────────────────┐
│  ▓▓▓▓▓▓  ▓▓▓▓▓▓  ▓▓▓▓▓▓  ▓▓▓▓▓▓  ▓▓▓▓▓▓  ░░░░░░                                   [×] │
├────────────────────────────────────┬───────────────────────────────────────────────────┤
│  [← 返回]                          │  ┌─ 浮窗对话舱 ─────────────────────────────────┐ │
│                                    │  │  ● Shiritai · 就绪                           │ │
│  和 Shiritai 的第一次对话           │  ├─────────────────────────────────────────────┤ │
│  试着让它帮你建一条真实的日程，      │  │                                             │ │
│  感受 Agent Work 调用工具的能力。   │  │  [头像] 配置好啦！试着让我帮你记一条日程吧。 │ │
│                                    │  │                                             │ │
│  ┌─ 日程任务回显 ────────────────┐ │  │           ┌───────────────────────────────┐ │ │
│  │  ✓ 已成功创建第一条日程！      │ │  │           │ 帮我创建一个日程：明天上午 10 │ │ │
│  │                               │ │  │           │ 点提醒我熟悉 ShiritaiBot...   │ │ │
│  │  📅 熟悉 ShiritaiBot 常用功能  │ │  │           └───────────────────────────────┘ │ │
│  │  🕒 明天 10:00 · 一次性提醒    │ │  │                                             │ │
│  └───────────────────────────────┘ │  │  ▸ ⚙ create_routine · 0.4s             [✓]  │ │
│                                    │  │  好的，已经帮你记下明天上午 10 点的提醒啦！  │ │
│  (未创建时显示虚线占位卡 + 提示)    │  │                                             │ │
│                                    │  ├─────────────────────────────────────────────┤ │
│                                    │  │ 快捷示例：[今晚9点喝水] [每周一整理计划]       │ │
│                                    │  │ ┌─────────────────────────────────────┬───┐ │ │
│  ┌──────────────────────────────┐  │  │ │ 帮我创建一个日程：明天上午 10 点...   │ ↑ │ │ │
│  │          下一步  →           │  │  │ └─────────────────────────────────────┴───┘ │ │
│  └──────────────────────────────┘  │  └─────────────────────────────────────────────┘ │
│               跳过体验             │                                                   │
├────────────────────────────────────┴───────────────────────────────────────────────────┤
│  第一次对话                                                  [中 / EN]  ·  第 5 / 6 步 │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

#### 完整文案

| 位置 | 中文（zh-CN） | 英文（en） |
| :--- | :--- | :--- |
| 阶段名 | `第一次对话` | `First Chat` |
| 主标题 | `和 {bot} 的第一次对话` | `Your first chat with {bot}` |
| 副标题 | `直接发送右侧预填好的消息，看看 {bot} 如何自动调用工具为你创建日程。` | `Send the prefilled message on the right to see {bot} call tools and create a real routine.` |
| 日程槽（等待中） | `等待创建第一条日程…`<br>副文：`发送消息后，新创建的日程会实时出现在这里` | `Waiting for your first routine…`<br>Sub: `Once created, your new routine will appear here live.` |
| 日程槽（已创建） | `已写入日程表！`<br>副文：`进入工作台后可在「日程任务」中随时查看或取消。` | `Added to your routines!`<br>Sub: `You can view or manage it anytime under Routines.` |
| 对话舱开场白 | `配置完成啦，{owner}！我已经准备好工作了。点一下发送试试让我帮你创建第一条日程吧 ✨` | `All set, {owner}! I'm ready to help. Hit send to let me create your very first routine ✨` |
| 默认预填消息 | `帮我创建一个日程：明天上午 10 点提醒我熟悉 ShiritaiBot 的常用功能` | `Create a routine for me: remind me tomorrow at 10:00 AM to explore ShiritaiBot's features` |
| 快捷示例 1 | `今晚 9 点提醒我喝水休息` | `Remind me to hydrate at 9 PM tonight` |
| 快捷示例 2 | `每周一上午 9 点提醒我整理周计划` | `Remind me every Monday at 9 AM to plan my week` |
| 发送提示 | `点击右侧发送按钮或按 Enter 发送` | `Press Enter or click Send to try it out` |
| 模型思考态 | `{bot} 正在思考并调用工具…` | `{bot} is thinking and calling tools…` |
| 异常兜底 | `请求暂时没有成功：{error}。你可以返回上一步检查模型配置，或先跳过此步。` | `Something went wrong: {error}. You can go back to check your model settings, or skip for now.` |
| 主按钮（完成后） | `太棒了，继续` | `Awesome, continue` |
| 次按钮（未完成时） | `跳过体验，先看后续介绍` | `Skip for now` |

---

### Step 6：探索更多（非强制介绍页）

- **容器尺寸**：`medium`（`680px × 620px`）— 从 Step 5 切入时触发 **`collapse` 收束形变动画**。
- **核心原则**：**只介绍、不强制、零表单压迫**。采用 3 张克制的**手风琴速览卡片**（默认展开第 1 张或全部折叠保持清爽，建议默认展开第 1 张，其余点击平滑展开 `grid-template-rows`），每张卡片右侧附带「完成后前往配置 ↗」快捷跳转动作（用户点击即完成引导并直接路由到对应设置页）。
- **内容覆盖**：
  1. **连接 QQ 协议端（OneBot 11 / QQ 官方）**：说明如何通过 NapCat / Lagrange 等 OneBot 11 协议端（WebSocket）或 QQ 官方机器人接入私聊与群聊，指明去处 `#/settings/channels`。
  2. **配置长期记忆与 Embedding**：说明默认已支持关键词与名称链接检索；添加支持中文的 Embedding 模型（如 `bge-m3` / `text-embedding-3-small`）并在「路由 → Embedding 模型」绑定后，即可开启语义联想检索，指明去处 `#/settings/models` 与 `#/settings/storage/memory`。
  3. **更多进阶扩展（飞书 / 网页搜索 / 子代理 / MCP）**：用简洁的 2×2 迷你说明格一笔带过，告诉用户「都在设置中心等你慢慢探索」。

#### 排版线框

```text
┌────────────────────────────────────────────────────────────────────┐
│  ▓▓▓▓▓▓  ▓▓▓▓▓▓  ▓▓▓▓▓▓  ▓▓▓▓▓▓  ▓▓▓▓▓▓  ▓▓▓▓▓▓               [×] │
│  [← 返回]                                                          │
│                                                                    │
│                     一切就绪，还有更多                          │ ← 22px semibold 居中
│         以下均为可选能力，随时可在设置中心按需开启。             │ ← 13.5px muted 居中
│                                                                    │
│  ┌─ ▾ 💬 连接 QQ 协议端（私聊 / 群聊） ───────────── [可选] ─────┐ │
│  │  支持 OneBot 11（NapCat / Lagrange）与 QQ 官方机器人。         │ │
│  │  1. 启动 NapCat 等协议端，开启正向或反向 WebSocket 服务        │ │
│  │  2. 打开「设置 → 通道连接」，新增 QQ 连接并填入地址与 Token    │ │
│  │  3. 填写你的主人 QQ 号，即可在 QQ 里直接和 {bot} 对话          │ │
│  │                                          [完成后去配置通道 ↗] │ │
│  └────────────────────────────────────────────────────────────────┘ │
│  ┌─ ▸ 🧠 长期记忆与 Embedding 语义检索 ───────────── [可选] ─────┐ │
│  │  不配置 Embedding 也能用关键词检索；绑定 Embedding 模型后      │ │
│  │  可按语义精准召回历史人物、事实与事件。（支持复用现有提供商）   │ │
│  │                                          [完成后去配置路由 ↗] │ │
│  └────────────────────────────────────────────────────────────────┘ │
│  ┌─ ▸ 🧩 飞书扫码、网页搜索、子代理与 MCP 工具 ───── [可选] ─────┐ │
│  │  支持飞书扫码一键接入、联网搜索、Codex/Claude 子代理与插件生态。│ │
│  └────────────────────────────────────────────────────────────────┘ │
│                                                                    │
│          ┌──────────────────────────────────────────────┐          │
│          │            进入 ShiritaiBot 工作台            │          │ ← 44px 品牌蓝主按钮
│          └──────────────────────────────────────────────┘          │
├────────────────────────────────────────────────────────────────────┤
│  探索更多                                    [中 / EN] · 第 6 / 6 步│
└────────────────────────────────────────────────────────────────────┘
```

#### 完整文案

| 位置 | 中文（zh-CN） | 英文（en） |
| :--- | :--- | :--- |
| 阶段名 | `探索更多` | `Explore More` |
| 主标题 | `一切就绪，还有更多` | `You're all set — explore more anytime` |
| 副标题 | `核心配置已经生效。以下均为可选进阶能力，不需要现在配置，随时可在设置中心开启。` | `Core setup is live. These optional capabilities are waiting in Settings whenever you need them.` |
| 卡片 1 标题 | `连接 QQ 协议端（OneBot 11 / QQ 官方）` | `Connect QQ (OneBot 11 / Official Bot)` |
| 卡片 1 正文 | `1. 部署 NapCat 或 Lagrange 等 OneBot 11 协议端，并开启 WebSocket 服务。`<br>`2. 进入「设置 → 通道连接」，新增连接并填入 WebSocket 地址、Token 与主人 QQ 号。`<br>`3. 保存后即可在 QQ 私聊或群聊中随时唤起 {bot}。` | `1. Run an OneBot 11 bridge (such as NapCat or Lagrange) with WebSocket enabled.`<br>`2. Go to Settings → Channels, add a QQ adapter with its URL, token, and your owner ID.`<br>`3. Save to start chatting with {bot} in QQ DMs and groups.` |
| 卡片 1 跳转链接 | `完成后前往通道连接`（跳转 `#/settings/channels`） | `Open Channels after finish` |
| 卡片 2 标题 | `配置长期记忆与 Embedding 语义检索` | `Long-term Memory & Embedding Search` |
| 卡片 2 正文 | `• 默认开箱即用：不配 Embedding 时，长期记忆会自动使用名称链接与关键词检索。`<br>`• 开启语义联想：在「设置 → 模型与路由」中添加一个 Embedding 模型（如 bge-m3 或 text-embedding-3-small，可复用现有提供商）并绑定到 Embedding 路由，后台会自动为记忆建立向量索引。`<br>`• 记忆库管理：可在「设置 → 长期记忆」为不同群聊或私聊绑定独立记忆库。` | `• Works out of the box: without an embedding model, memory uses entity links and keyword search.`<br>`• Enable semantic recall: add an Embedding model under Settings → Models & Routes and bind it to the Embedding route; existing memories will be indexed in the background.`<br>`• Manage profiles: bind separate memory profiles per chat under Settings → Memory.` |
| 卡片 2 跳转链接 | `完成后前往模型与路由`（跳转 `#/settings/models`） | `Open Models after finish` |
| 卡片 3 标题 | `飞书接入、联网搜索与子代理生态` | `Feishu, Web Search, Subagents & MCP` |
| 卡片 3 正文 | `在设置中心还可以一键扫码接入飞书机器人、开启网页搜索、挂载 MCP 工具服务，或让 {bot} 调度外部编码子代理。` | `In Settings you can also pair Feishu via QR code, enable web search, attach MCP servers, or orchestrate coding subagents.` |
| 卡片 3 跳转链接 | `完成后前往设置中心`（跳转 `#/settings/general`） | `Open Settings after finish` |
| 主按钮 | `进入 ShiritaiBot 工作台` | `Enter ShiritaiBot Workspace` |

---

## 五、CSS 设计 Token 与完整动画规范

> 全部样式收敛于独立文件 `web/src/features/onboarding/onboarding.css`，使用 `.ob-*` 命名空间，零污染全局样式；严禁引入 `framer-motion`，全部使用 GPU 合成属性（`transform`、`opacity`、`clip-path`、`filter`）+ 少量明确触发的容器宽高形变。

### 1. 语义 Token（浅色 / 深色三态自适应）

```css
:root {
  --ob-overlay: rgba(15, 23, 42, 0.34);
  --ob-surface: rgba(255, 255, 255, 0.94);
  --ob-surface-side: #f7f9fc;
  --ob-border: rgba(15, 23, 42, 0.09);
  --ob-track: rgba(15, 23, 42, 0.08);
  --ob-shadow:
    0 24px 64px -12px rgba(15, 23, 42, 0.18),
    0 4px 16px -4px rgba(15, 23, 42, 0.08),
    inset 0 1px 0 rgba(255, 255, 255, 0.8);
  --ob-halo: rgba(77, 107, 254, 0.18);
  --ob-ease-morph: cubic-bezier(0.22, 1, 0.36, 1); /* 对标 Einsia-Partner 缓动曲线 */
  --ob-ease-spring: cubic-bezier(0.32, 0.72, 0, 1);
  --ob-ease-out: cubic-bezier(0.2, 0, 0, 1);
}

[data-workspace-theme="dark"] {
  --ob-overlay: rgba(0, 0, 0, 0.58);
  --ob-surface: rgba(24, 26, 32, 0.96);
  --ob-surface-side: #1d2028;
  --ob-border: rgba(255, 255, 255, 0.1);
  --ob-track: rgba(255, 255, 255, 0.1);
  --ob-shadow:
    0 28px 72px -12px rgba(0, 0, 0, 0.56),
    0 6px 20px -4px rgba(0, 0, 0, 0.36),
    inset 0 1px 0 rgba(255, 255, 255, 0.06);
  --ob-halo: rgba(91, 123, 255, 0.24);
}
```

### 2. 浮窗容器与双尺寸平滑形变（Compact ↔ Wide ↔ Medium）

通过容器的 `data-layout="compact" | "wide" | "medium"` 控制目标尺寸，并在内容层挂载 `data-transition="expand" | "collapse" | "forward" | "backward"` 触发对应关键帧（复刻 Einsia-Partner `OnboardingAnimatedSurface.tsx` 的 `scaleX + translateX + blur + clip-path` 质感）：

```css
/* 遮罩入场 */
.ob-overlay {
  position: fixed;
  inset: 0;
  z-index: 80;
  background: var(--ob-overlay);
  backdrop-filter: blur(6px);
  -webkit-backdrop-filter: blur(6px);
  animation: ob-fade-in 220ms var(--ob-ease-out) both;
}

/* 居中浮窗主壳体：支持宽高的平滑形变 */
.ob-dialog {
  position: fixed;
  left: 50%;
  top: 50%;
  z-index: 81;
  transform: translate(-50%, -50%);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: 16px;
  border: 1px solid var(--ob-border);
  background: var(--ob-surface);
  box-shadow: var(--ob-shadow);
  backdrop-filter: blur(24px);
  -webkit-backdrop-filter: blur(24px);
  max-width: calc(100vw - 32px);
  max-height: calc(100dvh - 48px);

  /* 默认 compact 尺寸 */
  width: 500px;
  height: 600px;

  transition:
    width 340ms var(--ob-ease-morph),
    height 340ms var(--ob-ease-morph);
  animation: ob-dialog-enter 280ms var(--ob-ease-morph) both;
}

.ob-dialog[data-layout="compact"][data-step="welcome"] {
  width: 500px;
  height: 580px;
}
.ob-dialog[data-layout="compact"][data-step="identity"] {
  width: 500px;
  height: 620px;
}
.ob-dialog[data-layout="wide"] {
  width: 960px;
  height: 656px;
}
.ob-dialog[data-layout="medium"] {
  width: 680px;
  height: 620px;
}

/* 退出动画（配合 Radix Dialog data-state="closed"） */
.ob-overlay[data-state="closed"] {
  animation: ob-fade-out 180ms var(--ob-ease-out) both;
}
.ob-dialog[data-state="closed"] {
  animation: ob-dialog-exit 180ms var(--ob-ease-out) both;
}
```

### 3. 核心 `@keyframes` 动画清单（7 套精细微动效）

```css
/* ① 遮罩淡入/淡出 */
@keyframes ob-fade-in {
  from { opacity: 0; }
  to   { opacity: 1; }
}
@keyframes ob-fade-out {
  from { opacity: 1; }
  to   { opacity: 0; }
}

/* ② 浮窗首次弹出（微缩放 + 轻上浮） */
@keyframes ob-dialog-enter {
  from {
    opacity: 0;
    transform: translate(-50%, calc(-50% + 14px)) scale(0.96);
  }
  to {
    opacity: 1;
    transform: translate(-50%, -50%) scale(1);
  }
}
@keyframes ob-dialog-exit {
  from {
    opacity: 1;
    transform: translate(-50%, -50%) scale(1);
  }
  to {
    opacity: 0;
    transform: translate(-50%, calc(-50% + 8px)) scale(0.97);
  }
}

/* ③ Compact → Wide 展宽形变（对标 Einsia-Partner expand） */
.ob-stage[data-transition="expand"] {
  transform-origin: left center;
  animation: ob-surface-expand 340ms var(--ob-ease-morph) both;
}
@keyframes ob-surface-expand {
  from {
    opacity: 0.84;
    transform: translateX(-22px) scaleX(0.92);
    filter: blur(6px);
    clip-path: inset(0% 14% 0% 0% round 16px);
  }
  to {
    opacity: 1;
    transform: translateX(0) scaleX(1);
    filter: blur(0px);
    clip-path: inset(0% 0% 0% 0% round 16px);
  }
}

/* ④ Wide → Medium/Compact 收束形变（对标 Einsia-Partner collapse） */
.ob-stage[data-transition="collapse"] {
  transform-origin: right center;
  animation: ob-surface-collapse 340ms var(--ob-ease-morph) both;
}
@keyframes ob-surface-collapse {
  from {
    opacity: 0.88;
    transform: translateX(18px) scaleX(1.04);
    filter: blur(5px);
    clip-path: inset(0% 0% 0% 12% round 16px);
  }
  to {
    opacity: 1;
    transform: translateX(0) scaleX(1);
    filter: blur(0px);
    clip-path: inset(0% 0% 0% 0% round 16px);
  }
}

/* ⑤ 同尺寸步骤方向感知切换（forward / backward） */
.ob-stage[data-transition="forward"] {
  animation: ob-step-forward 220ms var(--ob-ease-morph) both;
}
.ob-stage[data-transition="backward"] {
  animation: ob-step-backward 220ms var(--ob-ease-morph) both;
}
@keyframes ob-step-forward {
  from { opacity: 0; transform: translateX(18px); }
  to   { opacity: 1; transform: translateX(0); }
}
@keyframes ob-step-backward {
  from { opacity: 0; transform: translateX(-18px); }
  to   { opacity: 1; transform: translateX(0); }
}

/* ⑥ Step 1 欢迎页像素小人背景光晕呼吸 */
.ob-avatar-halo {
  position: absolute;
  width: 128px;
  height: 128px;
  border-radius: 999px;
  background: radial-gradient(circle, var(--ob-halo) 0%, transparent 70%);
  animation: ob-halo-breathe 5.6s ease-in-out infinite;
  pointer-events: none;
}
@keyframes ob-halo-breathe {
  0%, 100% { transform: scale(0.94); opacity: 0.7; }
  50%      { transform: scale(1.08); opacity: 1; }
}

/* ⑦ Step 5 日程创建成功：卡片弹入 + 绿点脉冲 + SVG 描边打勾 */
.ob-routine-card[data-created="true"] {
  animation: ob-routine-land 360ms var(--ob-ease-spring) both;
}
@keyframes ob-routine-land {
  0%   { opacity: 0; transform: translateY(10px) scale(0.96); }
  65%  { opacity: 1; transform: translateY(-2px) scale(1.01); }
  100% { opacity: 1; transform: translateY(0) scale(1); }
}

.ob-check-path {
  stroke-dasharray: 24;
  stroke-dashoffset: 24;
  animation: ob-check-draw 320ms var(--ob-ease-out) 120ms forwards;
}
@keyframes ob-check-draw {
  to { stroke-dashoffset: 0; }
}

/* Step 3 模型拉取骨架屏扫光 */
.ob-shimmer {
  background: linear-gradient(
    90deg,
    var(--ob-track) 25%,
    rgba(77, 107, 254, 0.08) 50%,
    var(--ob-track) 75%
  );
  background-size: 200% 100%;
  animation: ob-shimmer 1.4s ease-in-out infinite;
}
@keyframes ob-shimmer {
  from { background-position: 200% 0; }
  to   { background-position: -200% 0; }
}
```

### 4. 顶部进度条与 Step 6 手风琴展开动效

```css
.ob-progress-bar {
  position: relative;
  height: 4px;
  flex: 1;
  overflow: hidden;
  border-radius: 999px;
  background: var(--ob-track);
}
.ob-progress-fill {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  background: var(--accent);
  transform-origin: left center;
  transform: scaleX(0);
  transition:
    transform 300ms var(--ob-ease-morph),
    opacity 200ms var(--ob-ease-out);
}
.ob-progress-bar[data-state="done"] .ob-progress-fill {
  transform: scaleX(1);
  opacity: 0.42;
}
.ob-progress-bar[data-state="active"] .ob-progress-fill {
  transform: scaleX(1);
  opacity: 1;
}

/* Step 6 可选能力手风琴（零 height 跳动） */
.ob-accordion-body {
  display: grid;
  grid-template-rows: 0fr;
  opacity: 0;
  transition:
    grid-template-rows 220ms var(--ob-ease-out),
    opacity 180ms var(--ob-ease-out);
}
.ob-accordion-body[data-open="true"] {
  grid-template-rows: 1fr;
  opacity: 1;
}
.ob-accordion-body > div {
  min-height: 0;
  overflow: hidden;
}
```

### 5. 响应式与无障碍降级（必须实现）

```css
/* 窄屏（< 980px）自动退化为单栏可滚动，防止双栏挤压 */
@media (max-width: 979px) {
  .ob-dialog[data-layout="wide"] {
    width: min(640px, calc(100vw - 24px));
    height: min(760px, calc(100dvh - 32px));
  }
  .ob-split {
    display: flex;
    flex-direction: column;
    overflow-y: auto;
  }
  .ob-split-right {
    border-left: 0;
    border-top: 1px solid var(--ob-border);
  }
}

/* 遵循系统减少动态效果偏好 */
@media (prefers-reduced-motion: reduce) {
  .ob-dialog,
  .ob-progress-fill,
  .ob-accordion-body {
    transition: none !important;
  }
  .ob-overlay,
  .ob-dialog,
  .ob-stage,
  .ob-avatar-halo,
  .ob-routine-card,
  .ob-shimmer {
    animation-duration: 1ms !important;
    animation-iteration-count: 1 !important;
    filter: none !important;
    clip-path: none !important;
  }
}
```

---

## 六、触发策略、状态持久化与代码组织

### 1. 自动弹出与手动重开规则

- **持久化存储**：`localStorage` 键 `shiritaibot.onboarding.v1`：
  ```ts
  interface OnboardingState {
    status: "completed" | "dismissed";
    completedAt: string;
    version: 1;
  }
  ```
- **首次自动弹出条件**（全部满足时）：
  1. 用户已通过认证（WebUI 登录完成或本机免登）；
  2. `localStorage` 中无 `shiritaibot.onboarding.v1` 记录；
  3. 当前后端配置满足「冷启动状态」：`providers.filter(p => p.enabled).length === 0` **或** `routes.agent` 与 `routes.chat` 均为空。
  - 若老用户已有可用配置，自动静默标记为跳过，不弹窗打扰。
- **手动重开入口**：
  1. 在「设置 → 通用（`#/settings/general`）」底部增加一行操作：`配置引导 [重新打开]`；
  2. 在 `FirstRunChecklist`（若未完成基础配置）中增加「打开配置向导」快捷按钮。

### 2. 前端目录结构规划

严格归口至新版 `web/src/features/onboarding/`，保持与设置中心、对话工作区低耦合：

```text
web/src/features/onboarding/
├── onboarding.css                  # 浮窗样式、Token 与全部 @keyframes
├── types.ts                        # StepKey, LayoutMode, TransitionDirection, DraftState
├── useOnboardingController.ts      # 6 步状态机、草稿合并、saveConfig、日程回显监听
├── OnboardingWizard.tsx            # Radix Dialog 壳体 + 顶部进度条 + 底部状态栏
├── components/
│   ├── OnboardingStepProgress.tsx  # 顶部 6 段胶囊进度条
│   ├── OnboardingChatPane.tsx      # Step 5 轻量浮窗对话舱（复用 SSE 与消息渲染）
│   └── RoutinePreviewCard.tsx      # Step 5 实时日程回显卡（占位态 → 成功弹入态）
└── steps/
    ├── WelcomeStep.tsx             # Step 1：WelcomeAvatar + 光晕 + 价值主张
    ├── IdentityStep.tsx            # Step 2：Bot/主人称呼 + 实时打招呼预览
    ├── ProviderStep.tsx            # Step 3：预设网格 + 密钥表单 + discoverModels
    ├── ModelsStep.tsx              # Step 4：4 路核心模型分配 + testModel 连通性测试
    ├── FirstChatStep.tsx           # Step 5：第一次对话创建日程
    └── ExploreMoreStep.tsx         # Step 6：QQ / 记忆与 Embedding / 进阶扩展手风琴
```

多语言词条新增独立命名空间 `web/src/locales/zh-CN/onboarding.json` 与 `web/src/locales/en/onboarding.json`，并在 `web/src/i18n/index.ts` 注册。

---

## 七、验收清单

- [ ] **浮窗形变丝滑无闪烁**：Step 2 → Step 3 展宽（`500px → 960px`）与 Step 5 → Step 6 收束（`960px → 680px`）过渡顺滑，无滚动条瞬间跳动或文字挤压换行。
- [ ] **浅色 / 深色模式一致**：在浅色与深色主题下，遮罩对比度、浮窗边框、进度条、对话舱与日程成功卡片均层次清晰、无硬编码亮色块。
- [ ] **全链路真实生效**：Step 2–4 填写的称呼、提供商与 4 条核心路由（`chat`、`agent_chat`、`agent`、`light`）经 `saveConfig()` 持久化后，Step 5 能在浮窗内真实调用模型并创建一条落盘日程，关闭引导进入工作台后在「对话」与「日程任务」页均可看到真实记录。
- [ ] **非强制与异常兜底**：Step 3 拉取模型失败时支持手动填模型 ID；Step 5 支持随时跳过；Step 6 纯介绍无必填项，点击任意跳转链接会在关闭引导后精准进入目标设置页。
- [ ] **无障碍与窄屏适配**：支持键盘 Tab 导航与 `prefers-reduced-motion: reduce` 降级；窗口宽度 `< 980px` 时双栏自动切换为单栏滚动，不裁切底部按钮。
