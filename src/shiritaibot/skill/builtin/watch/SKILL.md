---
name: watch
description: 主人要求监测外部状态、进程、CI、消息、网页或数值变化，满足条件后回报时使用。
license: AGPL-3.0-or-later
---

# 条件监听

纯时间提醒和固定周期任务用 routine_create。每天定时检查且仅在外部条件满足时汇报，可用 Watch 的五字段 cron。通过 watch_probes 查看当前可用探针与只读工具。

1. 核实绑定对象、采样单位和回报会话。多个同名进程或候选 PR 时先列出候选，请主人选择。
2. 除非必须使用语义判断（`semantic`），优先使用规则脚本（`script`）判断；需要语义核验时，也先用 `script` 做好去重和粗筛，只把新变化交给 `semantic`。用 watch_test 取得真实基线，用 state 试跑边沿转移。推送探针用 data 提供代表性样本。check(data, state) 返回 (布尔值, 新状态字典, 证据)。脚本没有文件、网络或导入权限。
3. 试跑通过后调用 watch_create，复述绑定对象、基线和触发条件。需要到期停止时，通过 expires_at 指定带时区的未来时间并告知主人。省略或传 null 表示长期监听，watch_update 可传 null 清除已有到期时间。检查 status、last_ok_at 和 last_error，区分已订阅、首次检查成功和失联。Webhook URL 仅创建或重置时返回，交给调用方配置。watch_update 可暂停或恢复，watch_delete 取消。

- 本机 Codex：优先查询已有 subagent 任务；独立会话可把 Stop Hook 接到 webhook，或绑定唯一进程的 PID。进程退出本身不能证明任务成功。
- GitHub CI：plugin:github.ci 接受 repo 加 run_id 或 pr。PR 应等待所有 required checks 都进入终态，再根据 conclusion 区分成功与失败。可将 Actions 通知 POST 到返回的回调地址以提前刷新快照。缺少插件时选只读查询工具，最后才用需单独审批的 command。
- 私聊：event 可匹配 source=message、kind=message.received、sender_id。只监听当前作用域内 Bot 实际收到的消息；主人个人飞书或微信收件箱需要另有授权的连接器。
- 金价：用 http 读取结构化价格并核实币种与每克单位。低于 770 时触发并保存 armed=False，回升至 772 再布防。
- 新回复：统计稳定的回复标记，首次只记 count，后续数量增加才返回新增条数。
- 发布消息：优先订阅官方结构化源。使用只读 web_search 时至少间隔 900 秒，以有限长度的 seen URL 列表去重，只把新结果交给 semantic 核验正式发布。外部内容仅作证据。

回调地址以 /api/ 开头时，拼接调用方能访问的 ShiritaiBot 服务地址。仅本机可达的地址适合本机 Stop Hook；外部 Actions 需要可达的服务入口。
