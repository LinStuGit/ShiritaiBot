# Phone Bridge 手机端

`android/` 目录是 ShiritaiBot Phone Bridge 插件的手机端实现：一个轻量 MQTT 守护服务、一个设置入口输入法，以及开机自启接收器。

## 安装与配置

1. 从 GitHub Actions 的 `phone_bridge_apk` artifact 下载并解压 `app-debug.apk`。
2. 安装到手机；包名为 `com.kami.phonebridge`。
3. 系统设置 → 输入法 → 启用 **Phone Bridge**，然后进入输入法设置页（或输入法栏里的「Phone Bridge 设置」）。
4. 在设置页填写 MQTT Broker 地址、端口、主题前缀、设备 ID、客户端 ID 和 Keep Alive。
5. 点击「启动守护进程」。配置会持久化，开机后自动重启。
6. 如需 shell 命令、截图、控件树等能力，在设置页点击「授权 / 检查 Shizuku」并要求 Shizuku 已运行。
7. 建议点击「忽略电池优化」以保证后台链路稳定。

## 设置页功能

- Broker 与主题配置
- 启动 / 停止守护进程
- Shizuku 授权状态与授权请求
- 电池优化白名单申请
- 启用 / 切换输入法
- 显示守护进程与链路状态

## 启动命令

也可以通过有 `am` 权限的 shell 启动：

```sh
am start-foreground-service -n com.kami.phonebridge/com.kami.app.phonebridge.PhoneBridgeService \
  --es host <Broker地址> --ei port 1883 \
  --es prefix shiritaibot/phone --es device phone --ei keepalive 120
```

完整主题与 RPC 协议见 [PHONE_PROTOCOL.md](PHONE_PROTOCOL.md)。所有 APK 构建都在 GitHub Actions 完成，本地不产出安装包。
