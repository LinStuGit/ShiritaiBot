# ShiritaiBot WebUI 重构设计（对标 Codex GUI）

日期：2026-12-03　状态：待按规范完全重写新版（保留 `modern` / `legacy` 共存，见第七节交接说明）

> 本设计基于对当前 `web/` 前端代码库（React 19 + TypeScript 5.8 + Vite 6 + TanStack Query + Lucide Icons）的全量架构审计编写。重构全程**不破坏现有后端 REST / SSE 接口**（复用 `web/src/api/client.ts` 与 `web/src/api/types.ts`），并完整兼容 Web 与 Electron 桌面端（Win32 / macOS）。

## 已确认的核心决策

1. **新旧版本共存 + 新版彻底重写（最高优先级硬性要求）**：
   - **必须保留 `modern`（新版工作台）与 `legacy`（旧版界面）双版本共存**：支持首次欢迎引导（`welcome`）及设置页随时切换，偏好持久化（Web 端 `localStorage`、Electron 端 `desktop/main.cjs` + `desktop/preferences.cjs`）。
   - **新版必须完全重新编写，严禁在旧版上套壳偷懒**：旧版代码与旧版全局 CSS 保持原样独立隔离，仅在 `legacy` 模式下加载运行；**新版（`modern`）必须严格按本文档的 Tailwind CSS v4 + Radix UI + `src/ui/` + `src/providers/` + `src/shell/` + `src/features/` 架构从头编写**，禁止通过覆写旧 CSS（如 `workspace.css`）或给旧页面加 `section`/`view` 条件分支的方式变相复用旧实现。
2. **样式与交互原语栈**：新版采用 **Tailwind CSS v4 + Radix UI 无样式原语**（`@tailwindcss/vite` + `@radix-ui/react-{tooltip,popover,dialog,dropdown-menu,switch,tabs}`），以 `@theme` 语义 Token 约束全局设计规范，新版零依赖既有 5,650 行无作用域全局 CSS。
3. **品牌主色与主按钮**：**保留 ShiritaiBot 品牌蓝主按钮**（Light `#4D6BFE` / Dark `#5B7BFF`），其余画布、侧栏、卡片、次级按钮与分割线全部采用 Codex GUI 风格的克制中性灰阶表面体系，新版彻底废除 `glass.css` 的彩色径向渐变、毛玻璃与卡片悬停位移。
4. **深色模式**：新版在 Token 层一步到位支持 **浅色（Light）/ 深色（Dark）/ 跟随系统（System）** 三态主题切换，全量消除硬编码十六进制色值，图表与代码/Diff 高亮同步适配深色模式。
5. **实施节奏**：按 Phase 0–5 分阶段清晰切分依赖边界，可按阶段验收亦可连续推进。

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

> **权威子规范**：所有配置页面的信息架构、左栏分组与搜索、4 种标准区块模式（视觉选项卡 / 键值行 / 列表+二级钻取 / 高级折叠）及控件选型铁律，**一律以 [2026-12-03-settings-design-spec.md](./2026-12-03-settings-design-spec.md) 为准**。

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

### 4. 动效与微交互规范（克制、干脆、零拖沓）

动效定位对标原生桌面工具（Codex / Linear / macOS）：**快进更快出、只服务空间连续性与状态反馈、绝不阻塞交互、严禁油腻弹跳与装饰性漂浮，但是一定要有**。

#### 动效 Token（定义于 `web/src/styles/tokens.css`）

| Token | 数值 | 用途 |
| --- | --- | --- |
| `--motion-instant` | `90ms` | 按钮/列表 hover 态、按压反馈、浮层退场 |
| `--motion-fast` | `140ms` | Tooltip / Popover / Dropdown 入场、Switch 滑块、SegmentedControl 切换、Chevron 旋转 |
| `--motion-base` | `180ms` | Dialog / `⌘K` 面板入场、工具调用折叠展开、SaveBar / 审批条浮出 |
| `--motion-layout` | `220ms` | 侧栏 `248px ↔ 52px` 折叠、窄屏抽屉滑入/滑出 |
| `--ease-out` | `cubic-bezier(0.2, 0, 0, 1)` | 默认入场与展开（起步利落、收尾柔和，无回弹） |
| `--ease-in` | `cubic-bezier(0.4, 0, 1, 1)` | 浮层与胶囊退场（干脆利落不拖尾） |
| `--ease-spring-soft` | `cubic-bezier(0.32, 0.72, 0, 1)` | Switch 滑块、窄屏抽屉、SaveBar 底部胶囊上浮 |

#### 分组件动效细则

| 组件 / 场景 | 动效规格 | 明确禁止 |
| --- | --- | --- |
| **按钮 / IconButton / 列表项** | `background-color` / `color` / `border-color` 过渡 `90ms --ease-out`；主按钮与圆形发送键 `:active` 轻微按压 `scale(0.97)` | **禁止**卡片或面板 hover 上浮位移（`translateY`）、禁止重阴影扩散动画 |
| **侧栏折叠与窄屏抽屉** | 宽屏 `248px ↔ 52px` 过渡 `220ms --ease-out`，收起时文字先 `100ms` 淡出防换行抖动；窄屏抽屉 `translateX(-100% → 0)`（`220ms --ease-spring-soft`）+ 遮罩 `opacity`（`180ms`） | 禁止折行闪烁或内容区跳动 |
| **Tooltip / Popover / Dropdown** | 绑定 Radix `data-[state=open\|closed]` 与 `data-[side=*]`：沿弹出方向微位移 `4px` + `scale(0.97 → 1)` + `opacity(0 → 1)`，入场 `140ms --ease-out`，退场 `90ms --ease-in`；Tooltip 首次延时 `350ms`，连续划过相邻 IconButton 跳过延时（`skipDelayDuration={250}`） | 禁止旧版 `380ms clip-path` 帘幕展开；禁止弹出无方向感的硬闪现 |
| **Dialog / 命令面板（`⌘K`）** | 遮罩 `opacity(0 → 1)` `150ms`；面板 `translateY(6px → 0)` + `scale(0.97 → 1)` + `opacity(0 → 1)`，入场 `180ms --ease-out`，退场 `110ms --ease-in` | 禁止大幅位移或慢于 `250ms` 的弹窗动画 |
| **SegmentedControl / Tabs / Switch** | Switch 轨道底色与圆点滑块 `140ms --ease-spring-soft`；SegmentedControl 激活态 `140ms --ease-out`；Tab 切换内容区保持敏捷（瞬切或 `100ms` 轻淡入） | 禁止整页左右滑动切换造成眩晕与延迟感 |
| **工具调用条 / 线程分组折叠** | `ChevronRight` 旋转 `90deg`（`140ms --ease-out`）；展开区采用 CSS Grid `grid-template-rows: 0fr → 1fr` + `opacity`（`180ms --ease-out`）；执行中 `Loader2` 匀速旋转（`1s linear infinite`） | 禁止 `height: auto` 硬跳变或卡顿的 `max-height: 9999px` 假过渡 |
| **SaveBar / 内联审批条 / Toast** | 浮现 `translateY(8px → 0)` + `opacity(0 → 1)`（`180ms --ease-spring-soft`）；消失 `translateY(0 → 6px)` + `opacity(1 → 0)`（`110ms --ease-in`） | 禁止无过渡突兀闪现或抖动挤压页面底部内容 |
| **对话流 & 主题切换** | 流式输出正文不加整块入场动画（避免跳行）；等待态使用柔和脉冲点（`1.4s ease-in-out infinite`）；**浅/深主题切换必须瞬时完成**，仅底部主题 Icon 切换可带轻量旋转/淡入 | **严禁**全局 `* { transition: all }` 导致切换深浅主题时各区块变色不同步闪烁 |

> **性能与无障碍红线**：所有动效仅驱动 GPU 合成属性（`transform`、`opacity`）及轻量颜色属性；全局在 `@media (prefers-reduced-motion: reduce)` 下关闭位移与缩放过渡（仅保留必要加载态与极简透明度变化）。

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
  P4 --> P5["Phase 5\n新旧隔离 · 快捷键 · 桌面端联调"]
```

| 阶段 | 核心交付 | 阶段验收标准 |
| --- | --- | --- |
| **Phase 0** | 接入 `@tailwindcss/vite` + Radix 原语；落地双主题 `tokens.css`、`ThemeProvider` 与 `src/ui/` 原语库；完成 `modern` / `legacy` 入口与样式作用域彻底隔离 | `legacy` 界面不受破坏，`npm run build` 通过；新版浅色/深色 Token 与 `IconButton`/`SettingRow`/`Switch`/`Dialog` 可独立渲染且不依赖旧 CSS |
| **Phase 1** | 拆分全局状态为 `providers/`；独立编写新版 `WorkspaceShell`、`SettingsShell` 与统一路由（含旧 Hash 重定向）；`modern` 不再存在 `console`/`chat` 双模式 | `modern` 单一工作台与独立设置中心无缝切换，所有旧 Hash 正确跳转，刷新保留当前视图；`legacy` 保持完整可用 |
| **Phase 2** | 全新实现 `features/chat/`：侧栏线程树（悬停 Icon 操作）、44px 顶栏、单行紧凑工具调用条与 Diff、审批 Action Banner、Icon-first Composer（品牌蓝主发送键） | 对话区 1440px / 960px / 390px 均无横向滚动；浅/深双色下排版、代码 Diff 与审批交互清晰；零复用旧 `ChatWorkspace`/`chat.css` |
| **Phase 3** | 全新实现三大功能区：`Routines`（日历/列表 Icon 分段 + 行内 Icon）、`Library`（记忆/知识库/表情库纯浏览上传）、`Monitor`（双主题图表 + 审批 + 动态 + 日志 + 子代理运行态） | 资料库页面彻底剥离配置表单；运行监控各子视图切换流畅、图表双主题清晰可读；零复用旧 `pages/*.tsx` |
| **Phase 4** | 全新实现七大设置区：以 `SettingRow` + Tooltip 帮助气泡重构配置表单；按子模块拆解原 `ModelsPage` / `ApprovalsPage` / `SettingsPage`；支持按分类 dirty 圆点与 `⌘S` 保存 | 7 个设置分区覆盖 100% 原配置项且零重复；常驻文字密度大幅下降；无 `FieldForm` 文字墙残留 |
| **Phase 5** | 验证 `modern` 与 `legacy` 懒加载/样式完全隔离（`modern` 零加载旧 `glass.css` / `components.css` / `pages.css` / `chat.css` / `layout.css`）；完善 `⌘K` 命令面板与快捷键；Electron Win32/macOS 标题栏与拖拽区联调 | `npm run build`、`npm run format:check`、`python scripts/check_i18n.py` 全绿；`modern` 三态主题无硬编码残留；`legacy` 切换回退完全正常 |

### 6.1 明确验收清单（Definition of Done，以设计验收为核心）

重构验收以**视觉与交互设计体验**为核心标准，辅以实施红线与工程门槛（**全部勾选通过**视为验收达标）：

#### 一、整体视觉气质与表面层级（对标 Codex GUI）
- [ ] **克制中性灰阶 + 品牌蓝焦点**：全站画布、侧栏、卡片、次级按钮与分割线严格使用中性灰阶 Token；除**主操作按钮、焦点环、链接与 Dirty 指示点**使用品牌蓝（Light `#4D6BFE` / Dark `#5B7BFF`）以及状态语义色（在线绿 / 待审批黄 / 危险红）外，禁止出现多余装饰彩色。
- [ ] **彻底告别旧版视觉噪音**：新版中完全不存在粉紫蓝径向渐变背景、毛玻璃 `backdrop-filter`、重阴影、卡片 hover 上浮位移（`translate: 0 -2px`）或夸张的 `clip-path` 动画。
- [ ] **清晰的表面层级，不堆砌多层边框**：
  - 浅色模式靠 `sidebar(#F7F7F8)` 与 `canvas(#FFFFFF)` 的克制色差 + `1px` 极细分割线（`--border-subtle`）区分层次；
  - 深色模式不是简单反色，严格保持 `canvas(#121214) < sidebar(#18181B) < elevated(#1E1E22) < subtle(#232329)` 四级明度递增，边框克制清晰，绝不糊成一团黑或出现刺眼白框；
  - 禁止「卡片套卡片（Card-in-Card）」或为了分组反复套多层阴影框。
- [ ] **留白、定宽与 4px 标尺纪律**：
  - 对话流主体居中限宽 `max-w-[760px]`，设置中心主体居中限宽 `max-w-[780px]`，宽屏（1440px+）下绝不把表单或正文拉成通栏长条；
  - 严格遵守 4px 间距体系（`4 / 6 / 8 / 12 / 16 / 20 / 24 / 32px`）、4 级圆角（`6 / 8 / 12 / 16px`）与 4 级字号（顶栏 `14px` / 区块 `13px` / 正文 `13.5px` / 辅助 `12px`），所有数值、费用、时间戳统一 `tabular-nums`。

#### 二、信息密度与 Icon-first 视觉减负
- [ ] **44px 极简顶栏，消除三重标题噪音**：取消旧版 64px 控制台顶栏、面包屑、大号 `<h1>` + 副标题解释句、`仅本机` 文字徽章及底部常驻 `<footer>`；顶栏仅保留当前会话/视图标题与极少量高频上下文操作。
- [ ] **40px 底部纯 Icon 系统轨**：状态圆点 + 精简版本号在左，主题切换（Sun/Moon/Monitor）、设置（⚙）、重启（↻）、检查更新（⬇，有新版亮角标点）、退出（↪）统一为 `28×28` 透明底 `IconButton` + 延时 Radix Tooltip；系统级操作不再散落顶栏。
- [ ] **表单零文字墙**：设置项统一采用水平 `SettingRow`（左 Label + 按需 `13px` `ⓘ` 图标，右定宽控件 `220–280px`），原 864 行冗长 `field-help` 一律收纳进 Radix Hover/Click Popover；除破坏性风险外，标签与控件之间不常驻大段灰色解释文字。
- [ ] **列表行内操作全 Icon 化**：完成/取消、删除、测试、重连、探测、重载、复制、置顶、重命名等高频操作统一改为透明底 `IconButton` + Tooltip，平时低饱和度、悬停显色（危险操作悬停显红），禁止整排带框文字按钮占满半行。
- [ ] **表单控件现代统一**：所有布尔开关一律右对齐 Radix `Switch`（禁止原生 checkbox）；2–4 项短枚举（如主题、日历/列表、权限预设、子 Tab）一律使用紧凑 `SegmentedControl`（禁止塞进笨重原生 `<select>`）。

#### 三、分视图设计验收细则
- [ ] **对话工作台（默认核心视图）**：
  - **左侧线程树**：`248px` 完整侧栏与 `52px` 纯 Icon 轨切换自然，窄屏（`< 860px`）自动退化为侧滑抽屉；分组可折叠带计数；当前选中项高亮克制；会话行的置顶/重命名/删除 Icon **仅在悬停或聚焦时浮现**，平时保持标题干净对齐。
  - **对话消息流**：助手正文**无气泡**直接呈现在画布上，行高与段落间距舒适（`leading-[1.55]`）；用户消息采用克制浅底圆角块（`--surface-subtle`）；代码块配有简洁顶栏与右上角纯 Icon 复制按钮。
  - **工具调用与 Shell Diff**：默认折叠为**单行紧凑条**（`[Icon] 工具/命令摘要 · 耗时` + 右侧纯状态图标 `Loader2`/`Check`/`AlertCircle`），不把大段 JSON 或终端日志默认摊在对话流中；展开后的 Shell Diff 使用柔和半透明红绿底色，浅/深双色均易读不刺眼。
  - **内联审批条**：紧凑 Action Banner，一眼看清待审批工具名、关键命令/参数与清晰的 `[拒绝]` / `[允许]` 主次按钮，不打断对话阅读节奏。
  - **Icon-first Composer**：单一 `rounded-2xl` 容器；底栏**必须保持单行对齐、严禁折成两行**（不得把上下文环和蓝色发送键挤到第二行右下角）。左侧集成 `[附件]` `[工作区短名 ▾]` `[模型 ▾]` `[队列 ▾]` `[权限 ▾]` 紧凑芯片，其中「切换工作区 / 恢复默认工作区」必须合并进**同一个工作区芯片的下拉菜单**（严禁把「使用默认工作区」单独做成带框大按钮并排占位）；右侧为上下文容量环 + **品牌蓝圆形主发送/停止键**；禁止在输入框外再叠一层独立工具栏。
- [ ] **日程任务（Routines）**：顶栏内嵌 `[日历 | 列表]` 图标分段器与 `[+]` 新建入口；列表行内完成/取消使用 `Check` / `X` 图标按钮 + Tooltip，视觉轻量无表格重边框。
- [ ] **资料库（Library：记忆 / 知识库 / 表情库）**：
  - 打开即直达内容浏览、搜索、上传与删除操作，**首屏彻底零配置表单干扰**；顶部用紧凑分段 Tab 切换三类资料，右上角提供 ⚙ `IconButton` 一键跳转「存储与索引」设置；
  - **三页必须严格共用同一套布局骨架，严禁出现“三套排版”**（禁止一页套大卡片+大标题、另两页裸铺；禁止把下拉框/分段器/搜索框垂直硬堆成 3~4 行）：
    - **第 1 行统一工具栏（单行水平对齐）**：`[库选择器 ▾]` + `[搜索框（放大镜图标内置在输入框左侧，禁止在输入框外右侧挂孤立放大镜图标或独立「搜索」大按钮）]` + 右对齐 `[主操作按钮，如上传]`；
    - **第 2 行辅助筛选栏（仅在需要分类/模式筛选时出现）**：左对齐紧凑 `SegmentedControl`，右对齐精简统计微标（如 `0 篇 · 0 分块`），与上下元素保持明确 12px 间距（禁止零间距粘连）；
    - **内容区与分页**：三页统一列表/网格容器风格；无数据时展示居中克制的 `EmptyState`（禁止干巴巴左对齐一行纯文本或无意义空圆圈）；**数据为 0 条或总页数 ≤ 1 时隐藏分页条**。
- [ ] **运行监控（Monitor：概览 / 待审批 / 动态 / 日志 / 子代理）**：
  - 顶部紧凑分段 Tab 切换，有待审批时主侧栏亮紧凑数字角标；
  - **概览页必须彻底重写**（禁止继续挂载旧 `OverviewPage` / `Dashboard`）：
    - 统计口径/估算说明（如 Token、缓存命中、花费估算规则）统一收纳进区块标题旁的 `ⓘ` Popover，**禁止在图表下方常驻 3~4 行灰字文字墙**；
    - 卡片标题图标回归中性次级灰（禁止残留旧版玫粉色装饰图标）；空态使用统一 `EmptyState` 且文案同步新导航名称（如「通道连接」而非旧名「协议连接」）；
    - 状态圆点严格遵守语义色：**失败/错误事件（如 `provider.failed`）必须为危险红**，警告为琥珀黄，成功/在线为绿色（严禁报错事件亮绿点）；
    - 概览卡片数字统一 `tabular-nums`；SVG 图表网格线、坐标轴、图例与交互 Tooltip 在浅/深双色下对比度自然清晰，无孤立悬空的时间文本、无暗色黑字隐身或浅色硬编码底块。
- [ ] **设置中心（Settings）**：严格按 [2026-12-03-settings-design-spec.md](./2026-12-03-settings-design-spec.md) 实现与验收：
  - 左侧 `240px` 栏内置实时搜索框 + 3 组清晰分类（应用 / 能力 / 数据与存储），取消右侧顶部多余套娃 Tab；有未保存改动时对应分类亮 `6px` 品牌蓝圆点；
  - 右侧居中 `740px` 容器仅由 4 种标准模式组合：视觉选项卡（主题/权限预设）、`SettingSection` + `SettingRow`、**实例列表 + 二级钻取（废除 740px 内的拥挤 SplitPane）**、高级折叠区；
  - **控件选型铁律**：严禁把 3 项及以上或长文案枚举（如沙箱模式）塞进 `SegmentedControl` 折成多行（一律用 `Select`）；严禁把单行命令（如 `codex`）放进多行 `<textarea>`（一律用 `34px` 单行 `<input>`）；
  - 底部悬浮胶囊 `SaveBar`（带未保存圆点、`[放弃]`、`[保存 ⌘S]`）视觉轻盈且不遮挡页面最底部配置项。

#### 四、交互质感、响应性与桌面端融合
- [ ] **统一浮层与动效质感**：所有 Tooltip、Popover、Dropdown、Dialog、CommandPalette、Switch、折叠条、SaveBar 与侧栏严格落实第 4.4 节动效 Token 与微交互规范（入场 `140–180ms --ease-out`、退场 `90–110ms --ease-in`、`skipDelayDuration` 连续 Tooltip、`grid-template-rows` 顺滑折叠、主题瞬时切换不闪烁、尊重 `prefers-reduced-motion`），键盘 `Tab` / `Esc` / 方向键导航与焦点环一致。
- [ ] **多视口无横向溢出**：在 `1440×900`（桌面）、`960×720`（半屏）、`390×844`（窄屏）三个宽度下遍历全部功能区与 7 个设置分类，确认主体无横向滚动条（`scrollWidth <= clientWidth`），Composer、子 Tab、主从分栏与 SaveBar 均无裁切或重叠。
- [ ] **三态主题无缝切换**：Light / Dark / System 切换即时生效且刷新后持久化；逐页核验对话流、代码块、Diff、图表、Dialog/Popover、桌面标题栏无残留浅色硬编码。
- [ ] **桌面端窗口自然融合**：Electron Win32 自定义标题栏（最小化/最大化/关闭与拖拽区）和 macOS 交通灯留白与 44px 顶栏浑然一体，无额外割裂横条、无按钮遮挡。
- [ ] **核心链路与快捷键**：对话收发/流式/停止/审批、配置草稿/保存/放弃/阻断提示、`⌘K` 全局命令面板（模糊直达视图、设置项与会话线程）、`⌘,` 进设置、`⌘S` 保存、`← 返回` 精准回退均流畅无阻；弹窗打开或输入态下快捷键不误触发。

#### 五、实施红线（反偷懒硬约束）与工程门槛
- [ ] **技术栈必须落地**：`web/package.json` 必须实际安装并使用 `@tailwindcss/vite`、`tailwindcss` 与 Radix UI 原语（`tooltip`、`popover`、`dialog`、`dropdown-menu`、`switch`、`tabs`），并在 `web/src/ui/` 下封装统一原语层。
- [ ] **新版必须从零重写，禁止套壳覆写**：`modern` 模式下**严禁**渲染或包裹旧 `AppShell.tsx`、`ChatWorkspace.tsx`、`pages/*.tsx` 或旧 `FieldForm.tsx`，**严禁**通过 `workspace.css` 这类覆写样式表在旧 DOM 上改皮来替代组件重写。
- [ ] **巨型旧页面必须拆解重构**：原 `ModelsPage`（988 行）、`Dashboard`（754 行）、`RoutinePage`（706 行）、`ApprovalsPage`（701 行）、`SettingsPage` 与 `App.tsx`（572 行）在新版 `features/` 与 `providers/` 中必须按职责拆分为清晰内聚的小模块，禁止原样复制粘贴大文件。
- [ ] **新旧版共存且彻底隔离**：保留 `modern` / `legacy` 切换与首次欢迎引导（Web 存 `localStorage`，Electron 经 `desktop/main.cjs` + `desktop/preferences.cjs` 持久化）；`legacy` 保持原样独立隔离，`modern` 零加载也不依赖 `glass.css` / `components.css` / `pages.css` / `chat.css` / `layout.css`，切回 `legacy` 不受新版样式污染。
- [ ] **旧 Hash 100% 兼容**：16 个旧路由（`#/overview`、`#/chat`、`#/events`、`#/logs`、`#/routine`、`#/memory`、`#/knowledge`、`#/memes`、`#/approvals`、`#/models`、`#/adapters`、`#/subagents`、`#/plugins`、`#/mcp`、`#/skills`、`#/settings`）及 `?tab=plugins|mcp|skills` 变体全部自动跳转对应新路由，刷新保留当前视图与会话。
- [ ] **自动化与运行时门槛**：`cd web && npm run build` 通过；改动文件通过 `cd web && npm run format:check`（Phase 5 全量通过）；`python scripts/check_i18n.py` 对 `web/src/` 与 `web/src/locales/` 零报错且中英文切换即时生效；浏览器 Console 零未捕获异常、Network 零 404、后端 REST / SSE 接口零破坏。

---

## 七、当前实现审计与整改清单（2026-12-03，基线 `88761c5`，给 Codex）

### 7.1 已完成进度

- **基础底座**：已安装 Tailwind CSS v4（`@tailwindcss/vite`）与 Radix UI 原语，拆分出 `web/src/providers/`（`Auth`、`Theme`、`ConfigDraft`、`Realtime`）、`web/src/shell/`（`WorkspaceShell`、`WorkspaceSidebar`、`SystemRail`、`SaveBar`、`ModernWorkspace`）与基础 `web/src/ui/`（`IconButton`、`SettingRow`、`Switch`、`ActionDialog`、`SegmentedControl`、`CommandPalette`）。
- **已重写的部分视图**：`RoutinesView`、`MemoryBrowser`、`KnowledgeBrowser`、`GeneralSettings`、`PersonaSettings`、`SearchSettings`、`MemoryStorage`、`KnowledgeStorage`（工作区另有未接线的 `web/src/features/library/memes/`）。

### 7.2 评审发现的突出问题（必须整改）

1. **排版松散与同模块风格分裂（实机截图暴露的核心问题）**：
   - **对话 Composer 爆行**：`web/src/features/chat/ThreadView.tsx` 仍在复用旧版 `ChatComposer.tsx`（以及旧版 `AgentTimeline.tsx`、`ApprovalCard.tsx`）。旧 Composer 把「工作区名称」与「使用默认工作区」并排做成两个带框大按钮，直接把右侧上下文环和蓝色发送键挤到了第二行右下角。
   - **资料库三页出现三套完全打架的排版**：
     - `library/memes` 尚未接线新版 `MemeGallery`，仍在渲染旧版 `MemesPage`（带大白边框卡片、大号 `表情库` 标题、带框 `[↑ 上传]` 和 `[🔍 搜索]` 按钮、分类栏与搜索框零间距粘连、空圆圈空态）；
     - `MemoryBrowser` 与 `KnowledgeBrowser` 各自垂直堆叠了 3~5 层控件（筛选与搜索顺序相反、搜索框右侧外挂孤立放大镜图标、左对齐干巴巴空态文本、0 条数据仍显示分页栏），缺乏统一工具栏骨架与 `EmptyState`。
   - **运行监控概览页完全未改**：`monitor/overview` 仍直接渲染旧版 `OverviewPage.tsx` + `Dashboard.tsx`，存在大段 3 行统计口径文字墙常驻页面、卡片右上角残留旧版玫粉色图标、失败事件（`provider.failed`）误亮绿点、文案仍引用旧名「协议连接」、图表底部悬空显示孤立时间点、空态为无意义空圆圈等问题。
2. **新旧样式尚未真正隔离**：`web/src/styles/index.css` 仍无条件全局导入全部 10 个旧 CSS（含 `glass.css`、`components.css`、`pages.css`、`chat.css`），同时又手写了 632 行 `web/src/shell/studio.css` 与 `controls.css`，Tailwind v4 实际未接管新版样式体系。
3. **仍有大量页面继续回退到旧 `pages/*.tsx`**（见 `web/src/router/WorkspacePage.tsx`）：
   - 资料库：`MemesPage`；
   - 运行监控全部 5 页：`OverviewPage`、`ApprovalsPage`、`EventsPage`、`LogsPage`、`SubagentsPage`；
   - 设置中心剩余页面：`ModelsPage`、`AdaptersPage`、`SubagentsPage`、`PluginsPage`、`SkillsPage`、`McpPage`、`ApprovalsPage`、`MemesPage`。

### 7.3 下一阶段整改步骤（按优先级）

1. **统一资料库三页排版并接入 `MemeGallery`**：抽取共用的 `LibraryToolbar`（单行：`[库选择]` + `[内置放大镜的搜索框]` + 右对齐主操作）与 `EmptyState` 组件；`MemoryBrowser`、`KnowledgeBrowser`、`MemeGallery` 严格共用同一骨架，0 条数据或总页数 ≤ 1 时隐藏分页条；将 `MemeGallery` 与表情存储设置接入 `WorkspacePage.tsx`。
2. **彻底重写 `features/chat/` 内部组件**：不再复用旧 `ChatComposer`、`AgentTimeline`、`ApprovalCard`；将工作区切换与「恢复默认工作区」收进同一个工作区下拉芯片，确保 Composer 底栏单行对齐不折行；落地单行折叠工具调用条、双主题 Shell Diff 与紧凑内联审批条。
3. **补齐剩余页面重写**：按 Phase 3–4 重写运行监控 5 个子视图（含双主题 SVG 图表）与设置中心剩余 7 个子模块（拆解 `ModelsPage`、`ApprovalsPage` 等巨型页面），确保 `WorkspacePage.tsx` 在 `modern` 模式下零引用 `pages/*.tsx`。
4. **彻底隔离 `modern` 与 `legacy` 样式**：停止在 `modern` 模式下加载旧 `styles/index.css`（`glass.css` / `components.css` / `pages.css` / `chat.css` / `layout.css`），新版统一收敛到 Tailwind v4 `@theme` Token；`legacy` 独立按需加载旧样式，互不污染。
5. **按第 6.1 节验收清单逐项自检**：重点实机核对三视口（`1440px` / `960px` / `390px`）、浅/深/跟随系统三态、单行 Composer、资料库三页一致性、16 个旧 Hash 路由与 Electron 标题栏。
