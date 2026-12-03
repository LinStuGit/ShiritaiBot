# ShiritaiBot WebUI 重构设计（对标 Codex GUI）

日期：2026-12-03　状态：已确认（Design Spec）

> 本设计基于对当前 `web/` 前端代码库（React 19 + TypeScript 5.8 + Vite 6 + TanStack Query + Lucide Icons）的全量架构审计编写。重构全程**不破坏现有后端 REST / SSE 接口**（复用 `web/src/api/client.ts` 与 `web/src/api/types.ts`），并完整兼容 Web 与 Electron 桌面端（Win32 / macOS）。

## 已确认的核心决策

1. **样式与交互原语栈**：采用 **Tailwind CSS v4 + Radix UI 无样式原语**（`@tailwindcss/vite` + `@radix-ui/react-{tooltip,popover,dialog,dropdown-menu,switch,tabs}`），以 `@theme` 语义 Token 约束全局设计规范，彻底取代现有 5,650 行无作用域全局 CSS。
2. **品牌主色与主按钮**：**保留 ShiritaiBot 品牌蓝主按钮**（Light `#4D6BFE` / Dark `#5B7BFF`），其余画布、侧栏、卡片、次级按钮与分割线全部采用 Codex GUI 风格的克制中性灰阶表面体系，彻底废除 `glass.css` 的彩色径向渐变、毛玻璃与卡片悬停位移。
3. **深色模式**：在 Token 层一步到位支持 **浅色（Light）/ 深色（Dark）/ 跟随系统（System）** 三态主题切换，全量消除硬编码十六进制色值，图表与代码/Diff 高亮同步适配深色模式。
4. **实施节奏**：按 Phase 0–5 分阶段清晰切分依赖边界，可按阶段验收亦可连续推进。

---

## 一、现状架构审计：为什么现在的 WebUI 感觉“太乱”

通读现有 16 个页面、43 个组件及 8 个全局 CSS 文件（约 5,650 行），当前混乱源自以下 **5 个结构性问题**：

### 1. 双模式硬分裂 + 入口重复
- `web/src/App.tsx` 将应用劈为两套完全独立、互不相干的壳：`mode === "chat"`（`ChatWorkspace.tsx`，260px 侧栏）与 `mode === "console"`（`AppShell.tsx`，232px 侧栏 + 64px 顶栏 + Footer）。
- **存在两套对话实现**：独立对话工作区 `ChatWorkspace.tsx` 与控制台里的 `ChatPage.tsx`（仅 96 行，缺少会话分组、置顶/重命名、流式预览、任务计划、内联审批等能力），体验割裂且维护双份。
- **跳转路径怪异**：对话模式点左下角「设置」会整页跳入控制台；控制台侧栏里 `settings` 既定义在 `navigation.ts` 的 `config` 组，又在 `AppShell.tsx` 中被 `.filter(({ id }) => id !== "settings")` 硬剔除后塞进底部 `sidebar-mode-actions`。

### 2. 信息架构碎片化：功能区与配置区边界混乱
当前 `web/src/navigation.ts` 平铺了 **14 个一级入口 + 2 个二级隐藏 Tab（`mcp`、`skills` 藏在 `approvals` 下）**，高频日常操作与低频静态配置严重混排：

| 混乱表现 | 具体位置 | 根因 |
| --- | --- | --- |
| **配置页里混入日常功能/数据操作** | `MemoryPage.tsx`、`KnowledgePage.tsx`、`MemesPage.tsx` | 顶部堆满 Profile/库/分类配置表单，下方才放上传、搜索、文档浏览与图库浏览，日常查资料必须先滚过两屏配置项 |
| **运行态与配置态混排** | `SubagentsPage.tsx`、`ApprovalsPage.tsx` | 子代理配置与实时任务记录同页；实时待审批处理与静态工具权限策略同页且挂在「配置」组 |
| **同名配置散落多处** | `SettingsPage.tsx`（extensions Tab）vs `MemoryPage.tsx` | 记忆基础参数在「设置 → 扩展」里，记忆库与会话绑定却在「长期记忆」页里 |
| **过薄页面与超级大杂烩并存** | `EventsPage.tsx`（53 行）vs `SettingsPage.tsx`（`general` 单 Tab 堆叠 10+ 节） | 缺少正交的二级分类，新功能不断直接往 `SettingsPage` 或侧栏平铺堆叠 |

### 3. 文字说明泛滥，缺乏 Icon-first 克制表达
- **三重标题噪音**：`AppShell.tsx` 同时存在顶部 64px Header（面包屑 +「仅本机」文字徽章 +「检查更新」文字按钮 + 语言下拉 +「退出」按钮）、页面大号 `<h1>` + `.subtitle` 描述句、每个 `.panel` 内的 `<h2>` + `<p className="muted">` 解释句、以及底部常驻 `<footer>`。
- **表单沦为文字墙**：`FieldForm.tsx` 将 `locales/*/fields.json`（864 行说明文案）默认常驻渲染在标签与控件之间，视觉节奏被大段文字彻底打散。
- **高噪音文字按钮**：列表行内与工具栏操作（完成/取消、重连、检测、删除、重载、安装、新增、重启、退出）几乎全部使用带边框文字按钮，而非「图标按钮 + Tooltip」。

### 4. 三套视觉语言“缝合” + 5,650 行失控全局 CSS
- `web/src/styles/index.css` 串联了 8 个无作用域全局 CSS，实际叠出了 **3 套互相打架的风格**：
  1. 原始蓝粉扁平后台风（`tokens.css` + `components.css` 1,629 行 + `pages.css` 1,824 行）；
  2. 后叠加的毛玻璃 + 粉紫蓝三色径向渐变 + hover 上浮 `translate: 0 -2px` + 380ms `clip-path` 下拉动效（`glass.css` 562 行直接覆写 `:root` 与 `.panel`/`select`）；
  3. DeepSeek 风格纯白对话区（`chat.css` 886 行）。
- 间距（`7/9/11/13/14/18/20/22/28/30/32px`）、圆角（`4/6/7/8/10/11/14/16/999px`）毫无标尺；硬编码色值（`#fafbfd`、`#f0f4fb` 等）遍布文件，不支持深色模式。

### 5. 前端代码耦合与缺失 UI 原语层
- `App.tsx`（572 行）身兼认证、实时事件分发、轮询、重启、更新、路由与全量 props 透传。
- 巨型单文件难以维护：`ModelsPage.tsx`（988 行）、`Dashboard.tsx`（754 行）、`UpdateDialog.tsx`（729 行）、`RoutinePage.tsx`（706 行）、`ApprovalsPage.tsx`（701 行）。
- 缺少统一 UI 原语，弹窗混用 `<dialog>`、`popover="auto"`、自定义 `useState` 浮层甚至内联 `div[role="dialog"]`（`SkillsPage.tsx`）；i18n 混用 `useTranslation()` 与静态 `i18n.t()`。

---

## 二、核心重构蓝图：单一工作台 + 独立设置中心

对标 Codex Desktop / GUI 的信息组织原则：**日常功能归主工作台，静态配置归独立设置中心，彻底取消双模式割裂**。

```mermaid
flowchart LR
  App["ShiritaiBot App (单一壳层)"] --> Main["主工作台 Workspace (功能区)"]
  App --> Settings["设置中心 Settings (配置区, 返回工作台)"]

  Main --> Chat["对话线程 Threads (默认核心视图)"]
  Main --> Routines["日程任务 Routines"]
  Main --> Library["资料库 Library (记忆 · 知识库 · 表情)"]
  Main --> Monitor["运行监控 Monitor (概览 · 审批 · 动态 · 日志 · 子代理)"]

  Settings --> S1["通用 General"]
  Settings --> S2["模型与路由 Models"]
  Settings --> S3["通道连接 Channels"]
  Settings --> S4["人设与交互 Persona"]
  Settings --> S5["工具与权限 Capabilities"]
  Settings --> S6["子代理与插件 Agents & Plugins"]
  Settings --> S7["存储与索引 Storage"]
```

- **彻底删除 `ChatPage.tsx`**，不再存在 `console` / `chat` 双模式切换。
- **主工作台（功能区）**：以对话线程为核心，顶部固定 3 个高频功能入口（日程任务 / 资料库 / 运行监控），点击任意线程即时回到对话。
- **设置中心（配置区）**：复刻 Codex GUI 的独立双栏 Settings 视图——点侧栏左下角 ⚙ 或按 `⌘,` 进入，左上角 `← 返回` 精准回到此前停留的工作台视图；**全部静态配置 100% 归口于此**。

---

### 1. 主工作台布局（Codex GUI 风格线框）

```text
┌──────────────────────────┬──────────────────────────────────────────────────────────┐
│ [☰] ShiritaiBot    [⌘K] │  当前会话标题 / 视图标题           [📁 workspace] [📌][⋯]│  ← 44px 极简顶栏（无面包屑/无大标题）
├──────────────────────────┼──────────────────────────────────────────────────────────┤
│ [+ 新对话]           ⌘N  │                                                          │
│ ──────────────────────── │                                                          │
│  📅 日程任务         3   │               主内容区（对话流居中 max 760px）             │
│  📚 资料库               │                                                          │
│  📊 运行监控        (2)  │   ┌──────────────────────────────────────────────────┐   │
│ ──────────────────────── │   │ ▸ ⚙ Shell · pytest tests/web  (1.2s)        [✓] │   │  ← 单行紧凑折叠工具条
│  ▼ 本机对话 (4)          │   └──────────────────────────────────────────────────┘   │
│   ┃ 默认对话        [⋯]  │                                                          │
│     重构方案讨论         │   助手正文（无气泡、清晰排版、代码块右上角纯 Icon 复制）     │
│     API 调试             │                                                          │
│  ▸ QQ 私聊 (2)           │   ┌──────────────────────────────────────────────────┐   │
│  ▸ QQ 群聊 (5)           │   │ 🛡 待审批：shell · rm -rf tmp/   [✗ 拒绝] [✓ 允许]│   │  ← 紧凑内联审批条
│  ▸ 后台任务 (1)          │   └──────────────────────────────────────────────────┘   │
│                          │   ┌──────────────────────────────────────────────────┐   │
│                          │   │ 给 ShiritaiBot 发消息，或输入 / 调用命令...        │   │
│                          │   │                                                  │   │
│                          │   │ [📎][📁 workspace][✨ gpt-5 ▾][🛡 均衡 ▾]  [◔][↑]│   │  ← Icon-first Composer（品牌蓝主发送键）
│ ──────────────────────── │   └──────────────────────────────────────────────────┘   │
│ ● v1.4.2  [☀][⚙][↻][⬇] │                                                          │  ← 40px 底部纯 Icon 系统轨 + Tooltip
└──────────────────────────┴──────────────────────────────────────────────────────────┘
  ↑ 248px（支持折叠为 52px 纯 Icon 轨；< 860px 自动切换抽屉）
```

**关键交互规范：**
1. **可折叠侧栏**：`248px` 完整侧栏 ↔ `52px` 纯 Icon 轨自由切换，窄屏（`< 860px`）自动退化为侧滑抽屉，释放最大内容视口。
2. **44px 单行上下文顶栏**：
   - 取消 64px 控制台顶栏、面包屑、`仅本机` 文字徽章、大号 `<h1>` + 副标题、以及底部 `<footer>`。
   - Electron 桌面端（macOS 交通灯留白 / Win32 窗口控制按钮）与 44px 顶栏自然融合，不再额外叠出一层割裂横条。
3. **40px 底部纯 Icon 系统轨**：
   - 左：状态圆点（绿=在线 / 黄=重启中 / 红=离线）+ 精简版本号 `v1.x.x`（悬停 Tooltip 显示实例状态、仅本机提示、数据目录）。
   - 右：统一 `28×28` 透明底 `IconButton` + 延时 Tooltip：
     - `Sun / Moon / Monitor`（快速切换浅色 / 深色 / 跟随系统主题）
     - `Settings`（⚙ 设置中心，`⌘,`）
     - `RotateCw`（↻ 重启服务，Web 端）
     - `CloudDownload`（⬇ 检查更新，有新版本亮右上角圆点）
     - `LogOut`（↪ 退出登录，Web 端，或收纳至系统更多菜单）
4. **全局命令面板（`⌘K` / `Ctrl+K`）**：一键模糊搜索直达任意会话线程、功能视图、或具体设置项（如输入“飞书”“心流”“模型”直接跳转定位）。

---

### 2. 设置中心布局（独立双栏配置区）

```text
┌──────────────────────────┬──────────────────────────────────────────────────────────┐
│ [← 返回]       设置中心  │  模型与路由                                [🔍 过滤设置] │  ← 44px 顶栏
├──────────────────────────┼──────────────────────────────────────────────────────────┤
│                          │   ┌─ 居中定宽容器 (max-width: 780px) ─────────────────┐  │
│  ⚙  通用                 │   │ [提供商]  [模型列表]  [路由矩阵]  [订阅认证]      │  │  ← 紧凑 Segmented Tabs
│  🤖 模型与路由     ●     │   │                                                   │  │
│  🔌 通道连接             │   │  基本设置                                         │  │
│  🎭 人设与交互           │   │ ┌───────────────────────────────────────────────┐ │  │
│  🛡 工具与权限           │   │ │ 默认路由模型 ⓘ          [gpt-5-mini       ▾]  │ │  │  ← 水平 SettingRow
│  🧩 子代理与插件         │   │ ├───────────────────────────────────────────────┤ │  │
│  🗄 存储与索引           │   │ │ 自动启用视觉路由 ⓘ                    [ ◉ ]   │ │  │  ← Radix Switch
│                          │   │ ├───────────────────────────────────────────────┤ │  │
│                          │   │ │ 最大并发数 ⓘ                      [   4   ]   │ │  │
│                          │   │ └───────────────────────────────────────────────┘ │  │
│                          │   └───────────────────────────────────────────────────┘  │
│                          │              ┌──────────────────────────────────┐        │
│                          │              │ ● 有未保存的更改   [放弃] [保存] │        │  ← 底部悬浮 SaveBar (⌘S)
│                          │              └──────────────────────────────────┘        │
└──────────────────────────┴──────────────────────────────────────────────────────────┘
```

- 左侧栏仅保留 **7 个正交配置分类**；某分类存在未保存草稿改动时，右侧显示 `6px` 品牌蓝圆点提示。
- **全面引入 `SettingRow`（水平键值行）**：
  - 左侧：配置项标题 + 按需出现的 `13px` `Info`（`ⓘ`）图标，**将 864 行冗长 `field-help` 收入 Radix Hover/Click Popover**，界面常驻文字噪音直降 60%–70%；
  - 右侧：紧凑定宽控件（`Switch`、`SegmentedControl`、`Select`、限宽 `220–280px` 的输入框、纯图标操作组）；
  - 长文本 Prompt / JSON / 列表项自动使用清晰的全宽行或折叠块，不挤压常规行节奏。

---

## 三、信息架构重映射（16 个旧页面 → 4 大功能区 + 7 大配置区）

所有既有能力 **100% 保留、零功能删减**，按“日常功能操作 vs 静态系统配置”清晰解耦：

### A. 主工作台（功能区 · 4 大入口）

| 新模块 | 路由 | 收口来源 | 视图设计要点 |
| --- | --- | --- | --- |
| **对话 Threads** | `#/chat/:id` | 原 `ChatWorkspace`（删除 `ChatPage`） | 默认首页；左侧可折叠会话树（本机 / QQ 私聊 / QQ 群聊 / 后台任务，悬停显示置顶/重命名/删除 Icon），右侧极简对话流 + 单行折叠工具条 + 内联审批条 + Icon-first Composer |
| **日程任务 Routines** | `#/routines` | 原 `RoutinePage` | 顶栏内置 `[日历 \| 列表]` 图标分段器 + `[+]` 新建按钮；行内「完成/取消」改为 `Check` / `X` 图标按钮 + Tooltip |
| **资料库 Library** | `#/library/(memory\|knowledge\|memes)` | 原 `MemoryPage` / `KnowledgePage` / `MemesPage` 的**数据浏览、搜索、上传、删除部分** | 顶部分段 Tab 切换「长期记忆 / 知识库 / 表情库」；纯内容管理视图，顶部**不再堆任何配置表单**；右上角提供 ⚙ 图标一键跳往对应「存储与索引」设置 |
| **运行监控 Monitor** | `#/monitor/(overview\|approvals\|events\|logs\|subagents)` | 原 `OverviewPage` + `Dashboard` + `ApprovalsPage`（待审批/记录）+ `EventsPage` + `LogsPage` + `SubagentsPage`（运行记录） | 顶部分段 Tab：「概览统计 / 待审批 `(N)` / 主动动态 / 实时日志 / 子代理任务」；有待审批时主侧栏亮紧凑数字角标 |

### B. 设置中心（配置区 · 7 大分类）

| 新分类 | 路由 | 收口来源（纯配置项） | 结构优化要点 |
| --- | --- | --- | --- |
| **通用 General** | `#/settings/general` | 原 `SettingsPage`（桌面、语言、运行时、Token 说明、导入导出）+ 主题切换 | 拆为「外观与语言 / 运行时与桌面 / 安全与备份」3 个紧凑 Group；新增 Light / Dark / System 主题分段器 |
| **模型与路由 Models** | `#/settings/models` | 原 `ModelsPage`（988 行） | 拆为 4 个独立子视图：「提供商（主从分栏）/ 模型清单（含快捷测试 Icon & 价格拉取 Icon）/ 路由矩阵（全局 vs 会话）/ 订阅认证」 |
| **通道连接 Channels** | `#/settings/channels` | 原 `AdaptersPage` | 左侧连接实例列表（实时状态点）+ 右侧紧凑 `SettingRow` 表单；飞书扫码与手动添加合并进统一 `+` 菜单 |
| **人设与交互 Persona** | `#/settings/persona` | 原 `SettingsPage`（身份、人设、群上下文/Heartflow、消息合并、出站、帮助菜单、主动性、情绪） | 顶部分段 Tab：「身份与人设 / 对话与上下文 / 群聊与心流 / 情绪与主动性」，彻底消除原 10 节超长滚动页 |
| **工具与权限 Capabilities** | `#/settings/capabilities` | 原 `ApprovalsPage`（权限策略部分）+ `McpPage` + `SkillsPage` + 原 `SettingsPage`（网页搜索） | 顶部分段 Tab：「工具权限 / MCP 服务 / 技能 / 网页搜索」；权限预设采用安全/均衡/全放行图标分段器，工具行操作全 Icon 化 |
| **子代理与插件 Agents & Plugins** | `#/settings/agents` | 原 `SubagentsPage`（实例配置）+ `PluginsPage` | 顶部分段 Tab：「子代理实例 / 插件管理」；探测、重载、安装、删除全部改用工具栏与行内 IconButton |
| **存储与索引 Storage** | `#/settings/storage` | 原 `SettingsPage`（记忆参数）+ `MemoryPage`（Profile/绑定）+ `KnowledgePage`（库/参数）+ `MemesPage`（规则/分类） | 顶部分段 Tab：「长期记忆 / 知识库 / 表情规则」，彻底解决记忆配置分散在两页的历史问题 |

### C. 旧 Hash 路由兼容重定向

路由层内置兼容映射表，避免破坏桌面端动作、首次运行清单与历史书签：
- `#/overview` → `#/monitor/overview`
- `#/chat` → `#/chat/web:owner`
- `#/events` → `#/monitor/events`
- `#/logs` → `#/monitor/logs`
- `#/routine` → `#/routines`
- `#/memory` → `#/library/memory`
- `#/knowledge` → `#/library/knowledge`
- `#/memes` → `#/library/memes`
- `#/approvals` → `#/monitor/approvals`
- `#/models` → `#/settings/models`
- `#/adapters` → `#/settings/channels`
- `#/subagents` → `#/settings/agents`
- `#/plugins` → `#/settings/agents?tab=plugins`
- `#/mcp` → `#/settings/capabilities?tab=mcp`
- `#/skills` → `#/settings/capabilities?tab=skills`
- `#/settings` → `#/settings/general`

---

## 四、设计系统规范（Tailwind CSS v4 + 双主题 Token + 品牌蓝主按钮）

### 1. 双主题语义 Token 表（`web/src/styles/tokens.css`）

全部颜色通过 CSS Custom Properties 声明，并映射到 Tailwind v4 的 `@theme` 语义类（如 `bg-canvas`、`bg-sidebar`、`border-subtle`、`text-primary`、`bg-brand`）。根元素 `<html>` 通过 `data-theme="light" | "dark"` 与 `color-scheme` 驱动切换：

| 语义 Token | 浅色模式（Light） | 深色模式（Dark） | 用途 |
| --- | --- | --- | --- |
| `--surface-canvas` | `#FFFFFF` | `#121214` | 主工作区画布（对话流、内容主背景） |
| `--surface-sidebar` | `#F7F7F8` | `#18181B` | 侧栏、次级分栏、设置左栏背景 |
| `--surface-elevated` | `#FFFFFF` | `#1E1E22` | 卡片、Composer、Popover、Dialog、Dropdown |
| `--surface-subtle` | `#F3F4F6` | `#232329` | 用户消息气泡、代码块底、Segmented 槽位 |
| `--surface-hover` | `rgba(0, 0, 0, 0.045)` | `rgba(255, 255, 255, 0.06)` | 列表项 / IconButton 悬停底 |
| `--surface-active` | `rgba(0, 0, 0, 0.075)` | `rgba(255, 255, 255, 0.10)` | 侧栏选中项、激活状态 |
| `--border-subtle` | `rgba(0, 0, 0, 0.07)` | `rgba(255, 255, 255, 0.08)` | 分割线、侧栏边线、SettingSection 细框 |
| `--border-default` | `rgba(0, 0, 0, 0.13)` | `rgba(255, 255, 255, 0.15)` | 输入框、次按钮、表单控件描边 |
| `--text-primary` | `#0D0D0D` | `#F4F4F5` | 正文、标题 |
| `--text-secondary` | `#5D5D66` | `#A1A1AA` | 辅助信息、次级图标 |
| `--text-tertiary` | `#8E8E98` | `#71717A` | 占位符、弱时间、分组小标 |
| `--brand` | `#4D6BFE` | `#5B7BFF` | **保留品牌蓝主按钮**、焦点环、链接、Dirty 指示点 |
| `--brand-hover` | `#3B5BFD` | `#4D6BFE` | 品牌蓝主按钮 Hover / Active |
| `--brand-soft` | `rgba(77, 107, 254, 0.10)` | `rgba(91, 123, 255, 0.16)` | 强调标签底、焦点浅底 |
| `--brand-ink` | `#FFFFFF` | `#FFFFFF` | 品牌蓝主按钮文字/图标色 |
| `--status-ok` | `#16A34A` | `#22C55E` | 在线状态、执行成功 |
| `--status-warn` | `#D97706` | `#F59E0B` | 待审批、重启中、警告 |
| `--status-danger` | `#DC2626` | `#EF4444` | 错误、删除与危险操作 |
| `--chart-input` / `--chart-output` | `#4D6BFE` / `#EC4899` | `#60A5FA` / `#F472B6` | Dashboard 统计图表双色（深色提高明度） |

> **暗黑模式零遗漏要点**：`Dashboard.tsx` 与 `ModelPerformanceCharts.tsx` 的 SVG 网格线、坐标轴文字、`ShellCall.tsx` 的 Diff 红绿底色（使用 `rgba` 透明度变量而非浅色十六进制）、以及 `DesktopTitleBar` 窗口栏背景均需绑定上述语义 Token。

### 2. 严格间距、圆角与排版标尺（4px 网格）
- **间距（仅用 Tailwind 4px 体系）**：`1 (4px)`、`1.5 (6px)`、`2 (8px)`、`3 (12px)`、`4 (16px)`、`5 (20px)`、`6 (24px)`、`8 (32px)`。
  - 图标与文字：`gap-1.5` 或 `gap-2`
  - 连续 IconButton 工具栏：`gap-1`
  - `SettingRow` 内边距：`px-4 py-3`
  - 内容区水平边距：`px-6`（窄屏 `px-4`），设置页主体 `max-w-[780px]`，对话流主体 `max-w-[760px]`
- **4 级圆角**：`rounded-md (6px)`（IconButton / Tag）、`rounded-lg (8px)`（Input / Button / NavItem）、`rounded-xl (12px)`（SettingSection / Modal / Popover）、`rounded-2xl (16px)`（Composer）。
- **紧凑字体层级**：
  - 44px 顶栏标题：`14px` / `font-semibold`
  - 区块标题：`13px` / `font-semibold`（分组眉标：`11.5px` / `text-tertiary`）
  - 正文与控件：`13.5px` / `leading-[1.55]`
  - 辅助微标：`12px`；所有数值/费用/时间统一开启 `tabular-nums`。

### 3. Icon-first 视觉减负规则

| 界面位置 | 重构前（文字过载） | 重构后（Codex Icon-first） |
| --- | --- | --- |
| 顶栏系统操作（更新/语言/退出） | 多个带框文字按钮 +「仅本机」文字徽章 + 面包屑 | 移入侧栏底部 40px 轨，统一 `28×28` 透明底 `IconButton` + Tooltip |
| 配置说明文案（`field-help`） | 每项下方常驻 1~3 行灰色小字 | 标题旁极简 `Info`（13px）图标，悬停/点击弹出 Radix Popover；仅破坏性风险外露单行简述 |
| 列表行内操作（完成/取消/删除/重连/探测/测试） | 带框文字按钮占满半行 | 紧凑 IconButton 组（`Check`、`X`、`RefreshCw`、`Play`、`Trash2`、`Copy`），默认低饱和度，悬停显色 + Tooltip |
| Composer 工具条 | 宽文字下拉 + 独立顶行 Workspace 按钮 | 融合进 Composer 内部底栏：左 `[Plus 附件]` `[Folder 工作区短名]` `[Sparkles 模型]` `[Shield 权限]` `[ListOrdered 队列]`，右 `[ContextRing]` `[Square / ArrowUp 品牌蓝圆形主按钮]` |
| 工具调用与 Shell Diff | 多层嵌套块 + 文字状态标签 | 单行紧凑折叠条：`[Terminal] 命令摘要 · 1.2s` + 右侧纯状态图标（`Loader2` / `Check` / `AlertCircle`），点击展开参数与 Diff |
| 布尔开关与短枚举 | 原生 checkbox / 零散 `<select>` | 统一右对齐 `Radix Switch` 与带 Icon 的 `SegmentedControl` |

---

## 五、前端工程与目录架构

### 1. 新增依赖清单（`web/package.json`）

```json
{
  "dependencies": {
    "@radix-ui/react-dialog": "^1.1.0",
    "@radix-ui/react-dropdown-menu": "^2.1.0",
    "@radix-ui/react-popover": "^1.1.0",
    "@radix-ui/react-switch": "^1.1.0",
    "@radix-ui/react-tabs": "^1.1.0",
    "@radix-ui/react-tooltip": "^1.1.0",
    "clsx": "^2.1.0",
    "tailwind-merge": "^3.0.0"
  },
  "devDependencies": {
    "@tailwindcss/vite": "^4.1.0",
    "tailwindcss": "^4.1.0"
  }
}
```

### 2. 重组后的 `web/src/` 目录结构

```text
web/src/
├── api/                         # 保持不变：client.ts, types.ts
├── styles/
│   ├── tokens.css               # 唯一设计 Token 源（Light/Dark + @theme 映射）
│   └── global.css               # @import "tailwindcss" + 极简 reset/滚动条/桌面拖拽区（< 150 行）
├── ui/                          # 统一无业务原语层（封装 Radix + Tailwind）
│   ├── Button.tsx               # primary(品牌蓝) / secondary / ghost / danger
│   ├── IconButton.tsx           # 内置 Radix Tooltip 的标准图标按钮（sm:26 / md:30 / lg:34）
│   ├── Tooltip.tsx
│   ├── Switch.tsx
│   ├── SegmentedControl.tsx
│   ├── Popover.tsx / DropdownMenu.tsx / Dialog.tsx
│   ├── SettingRow.tsx           # 左 Label + InfoPopover / 右定宽 Control
│   ├── SettingSection.tsx       # 分组标题 + 细边框圆角容器
│   ├── SplitPane.tsx            # 替代旧 InstanceCollection 的现代主从分栏
│   ├── Badge.tsx / StatusDot.tsx / EmptyState.tsx / CommandPalette.tsx
├── providers/                   # 从 App.tsx 拆出的全局上下文（App.tsx 压至 < 120 行）
│   ├── AuthProvider.tsx         # Token 管理、/token 链接登录、401 登出
│   ├── ThemeProvider.tsx        # Light / Dark / System 持久化与监听
│   ├── ConfigDraftProvider.tsx  # 全局配置草稿、按模块计算 dirty 状态、⌘S 保存
│   └── RealtimeProvider.tsx     # SSE 事件分发、健康检查、重启与更新生命周期
├── shell/                       # 统一壳层
│   ├── WorkspaceShell.tsx       # 主工作台（可折叠左侧栏 + 44px 顶栏 + 主视图）
│   ├── WorkspaceSidebar.tsx     # 顶部功能入口 + 可折叠线程树 + 底部 40px Icon 系统轨
│   ├── SettingsShell.tsx        # 独立双栏设置中心（← 返回 + 7 分类导航 + 780px 居中内容区）
│   ├── SaveBar.tsx              # 底部悬浮未保存胶囊（支持 ⌘S）
│   └── DesktopFrame.tsx         # Win32 自定义标题栏 / macOS 交通灯无缝融合
├── features/                    # 按业务域内聚，拆碎 700~1000 行巨型页面
│   ├── chat/                    # ThreadView, MessageTimeline, ToolCallRow, ShellDiff, Composer, ApprovalBanner
│   ├── routines/                # RoutinesView, CalendarView, ListView, CreateRoutineDialog
│   ├── library/                 # LibraryView + memory/ + knowledge/ + memes/（纯数据操作视图）
│   ├── monitor/                 # MonitorView + overview/ + approvals/ + events/ + logs/ + subagents/
│   └── settings/                # general/ + models/ + channels/ + persona/ + capabilities/ + agents/ + storage/
├── router/                      # 统一 Hash 路由解析 + 旧路由自动重定向表
└── locales/                     # 复用现有中英文 JSON，统一改为 useTranslation() 响应语言切换
```

---

## 六、分阶段实施路线图与验收标准

```mermaid
flowchart LR
  P0["Phase 0\nTailwind v4 · Tokens · UI 原语"] --> P1["Phase 1\n统一壳层 · Providers · 路由"]
  P1 --> P2["Phase 2\nCodex 对话工作台打磨"]
  P2 --> P3["Phase 3\n功能区整合\nRoutines / Library / Monitor"]
  P3 --> P4["Phase 4\n配置区重构\n7 大 Settings 分类"]
  P4 --> P5["Phase 5\n清理旧 CSS · 快捷键 · 桌面端联调"]
```

| 阶段 | 核心交付 | 阶段验收标准 |
| --- | --- | --- |
| **Phase 0** | 接入 `@tailwindcss/vite` + Radix 原语；落地双主题 `tokens.css`、`ThemeProvider` 与 `src/ui/` 原语库 | 现有页面不受破坏，`npm run build` 通过；浅色/深色 Token 与 `IconButton`/`SettingRow`/`Switch`/`Dialog` 可独立渲染 |
| **Phase 1** | 拆分 `App.tsx` 为 `providers/`；上线 `WorkspaceShell`、`SettingsShell` 与统一路由（含旧 Hash 重定向）；移除 `ChatPage.tsx` 与双模式切换 | 单一工作台与独立设置中心无缝切换，所有旧 Hash 正确跳转，刷新保留当前视图 |
| **Phase 2** | 重构 `features/chat/`：侧栏线程树（悬停 Icon 操作）、44px 顶栏、单行紧凑工具调用条与 Diff、审批 Action Banner、Icon-first Composer（品牌蓝主发送键） | 对话区 1440px / 960px / 390px 均无横向滚动；浅/深双色下排版、代码 Diff 与审批交互清晰 |
| **Phase 3** | 重构三大功能区：`Routines`（日历/列表 Icon 分段 + 行内 Icon）、`Library`（记忆/知识库/表情库纯浏览上传）、`Monitor`（双主题图表 + 审批 + 动态 + 日志 + 子代理运行态） | 资料库页面彻底剥离配置表单；运行监控各子视图切换流畅、图表双主题清晰可读 |
| **Phase 4** | 重构七大设置区：升级 `FieldForm` 为 `SettingRow` + Tooltip 帮助气泡；拆解 `ModelsPage` / `ApprovalsPage` / `SettingsPage`；支持按分类 dirty 圆点与 `⌘S` 保存 | 7 个设置分区覆盖 100% 原配置项且零重复；常驻文字密度大幅下降 |
| **Phase 5** | 删除旧 `glass.css` / `components.css` / `pages.css` / `chat.css` / `layout.css`；接入 `⌘K` 命令面板与快捷键；Electron Win32/macOS 标题栏与拖拽区联调 | `npm run build`、`npm run format:check`、`python scripts/check_i18n.py` 全绿；浅/深/跟随系统三态无硬编码残留 |
