# Phone Bridge 手机端协议（v0.1）

本插件采用 **MQTT 式发布/订阅**，不是轮询。手机守护进程只在事件发生时上行，插件订阅事件并把命令下发给手机。

## 主题

设 `PREFIX` 为配置里的 `topic_prefix`，`DEVICE` 为 `device_id`：

| 方向 | 主题 | QoS | 说明 |
|---|---|---:|---|
| 手机 → 插件 | `PREFIX/DEVICE/events` | 1 | 单条事件对象或 `{"events":[...]}` 批次 |
| 手机 → 插件 | `PREFIX/DEVICE/status` | 1，retain | 状态 JSON，或 `online` / `offline` |
| 插件 → 手机 | `PREFIX/DEVICE/commands` | 1 | RPC 请求 |
| 手机 → 插件 | `PREFIX/DEVICE/results` | 1 | RPC 结果 |

插件启动时设置 LWT：`PREFIX/DEVICE/status = offline`（retain）。连接建立后手机应发布 `online` 或详细状态 JSON。

## 事件对象

```json
{
  "id": "stable-event-id",
  "kind": "phone.notification | phone.battery_low | phone.foreground_changed | phone.custom",
  "title": "一条需要主人看到的摘要",
  "occurred_at": "2026-12-10T09:00:00+08:00",
  "urgency": "low | normal | high | critical",
  "payload": {},
  "actors": [{"identity": "phone:app:com.example", "name": "Example", "role": "app"}]
}
```

`id` 必须稳定，插件用 `phone:<id>` 做去重键。`payload` 视为不可信材料，不要放凭据。

## RPC 请求

```json
{
  "request_id": "hex",
  "action": "ping | exec | nudge | screenshot | read_screen | touch | key | input_text | app | notify | query | reminder_add | calendar_add",
  "params": {},
  "reply_to": "PREFIX/DEVICE/results"
}
```

手机回复到 `reply_to`：

```json
{"request_id": "hex", "ok": true, "result": {}}
```

失败时 `ok=false` 并提供 `error`。`action=exec` 用于 Kami 风格的 shell 执行：`params={"command": "..."}`，危险命令必须由手机侧敏感操作门批准。

## 文件

文件不走 MQTT 长连接。配置 `http_base_url` 后：

- `GET /file?path=<remote_path>` 返回文件字节；
- `POST /file` 接收 `{"path": ..., "content_base64": ...}`。

手机侧必须校验路径白名单。截图通过 RPC 返回 `result.image_base64`，由插件落盘。

## 低功耗要求

1. 手机只维持一条 MQTT TCP 连接；不轮询、不高频心跳。`keepalive` 默认 60 秒，可按 ROM 调整到 120–300 秒。
2. 事件在手机本地合并后批量发布，短窗口内（约 1–2 秒）只发一条 `events` 消息。
3. 遥测类事件用 QoS 0，重要事件用 QoS 1；命令与结果固定 QoS 1。
4. 使用 LWT 让插件在进程被杀后立即知道离线，而不是靠超时。
5. Doze 期间依赖前台服务、MQTT 长连接与厂商白名单；不要为保活频繁唤醒网络。

## 守护进程保活（参考 Kami-Console）

- 使用 `START_STICKY` 前台服务，必须 `exported=true` 且在 5 秒内调用 `startForeground()`。
- 可选 shell 独立看门狗每 15 秒拉活，并重新施加 Doze / appops 豁免；默认关闭，由用户显式授权后开启。
- 保活能力需要 Shizuku 或系统设置权限；危险操作默认拒绝，不能 fail-open。
- 本机无 Android SDK，手机端 APK 只能由 CI 验证。

## 输入法与设置页

手机 APK 注册了一个轻量输入法 `PhoneBridgeIme`，它不替代日常键盘，只提供「Phone Bridge 设置」入口；`res/xml/method.xml` 的 `settingsActivity` 指向 `SettingsActivity`。系统设置 → 输入法列表中启用后，即可在输入法栏或系统设置里进入该页面。

设置页提供：

- Broker 地址、端口、主题前缀、设备 ID、客户端 ID、Keep Alive 的配置与持久化；
- 启动 / 停止守护进程；
- Shizuku 授权状态检查与授权请求；
- 忽略电池优化白名单申请；
- 启用本输入法与切换输入法。

守护进程的启动状态和链路状态写入 `SharedPreferences`，设置页可直接显示当前运行状态。

## 与 Kami LinkService 的关系

命名沿用 Kami 的 `X-Token` / `ping` / `exec` / `nudge` 思路。Kami 实际的 AES-256-GCM + ECDH P-256 信封源码（`link_crypto.py` / `LinkCrypto.kt`）不在本地 sparse checkout 中，因此本插件**不声明**与其线兼容。后续拿到源码后可在传输层替换，不影响事件、工具和 hook 层。

## 构建约定

- 所有构建只在 GitHub Actions 进行，尤其是手机端守护进程 APK；本地不安装 Android SDK、不产出安装包。
- 本地验证仅限静态检查：语法编译、JSON/YAML 校验、Ruff、插件清单读取。这些检查不生成可发布构建物。
- CI 产物按精确 artifact 名称匹配，例如 `Kami-debug-apk`；不能用 `contains('debug')` 这类模糊匹配。
- 发布侧签名、配对与 OTA 沿用 Kami 已有 CI 机制；本插件不引入新的本地签名或打包路径。
