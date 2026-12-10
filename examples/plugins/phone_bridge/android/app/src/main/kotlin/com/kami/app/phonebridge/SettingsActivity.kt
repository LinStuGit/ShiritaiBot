package com.kami.app.phonebridge

import android.Manifest
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.text.InputType
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.InputMethodManager
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import rikka.shizuku.Shizuku

/** Settings page reachable from the registered IME and the launcher. */
class SettingsActivity : Activity() {
    private lateinit var hostField: EditText
    private lateinit var portField: EditText
    private lateinit var prefixField: EditText
    private lateinit var deviceField: EditText
    private lateinit var clientField: EditText
    private lateinit var keepaliveField: EditText
    private lateinit var statusView: TextView

    private val prefs by lazy { getSharedPreferences(PhoneBridgeService.PREFS, MODE_PRIVATE) }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(buildUi())
        loadConfig()
        refreshStatus()
    }

    override fun onResume() {
        super.onResume()
        refreshStatus()
    }

    private fun buildUi(): View {
        val content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(48, 32, 48, 48)
        }
        val lp = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT,
        )

        content.addView(
            TextView(this).apply {
                text = "Phone Bridge 设置"
                textSize = 20f
            },
            lp,
        )
        statusView = TextView(this).apply { textSize = 14f }
        content.addView(statusView, lp)

        hostField = addField(content, "MQTT Broker 地址", lp)
        portField = addField(content, "端口", lp, numeric = true)
        prefixField = addField(content, "主题前缀", lp)
        deviceField = addField(content, "设备 ID", lp)
        clientField = addField(content, "客户端 ID", lp)
        keepaliveField = addField(content, "Keep Alive（秒）", lp, numeric = true)

        addButton(content, "保存配置", lp) { saveConfig(); toast("配置已保存") }
        addButton(content, "启动守护进程", lp) { startDaemon() }
        addButton(content, "停止守护进程", lp) { stopDaemon() }
        addButton(content, "授权 / 检查 Shizuku", lp) { requestShizuku() }
        addButton(content, "忽略电池优化", lp) { requestBatteryOptimization() }
        addButton(content, "启用本输入法", lp) { openInputMethodSettings() }
        addButton(content, "切换输入法", lp) { showInputMethodPicker() }

        return ScrollView(this).apply { addView(content) }
    }

    private fun addField(
        parent: LinearLayout,
        label: String,
        lp: ViewGroup.LayoutParams,
        numeric: Boolean = false,
    ): EditText {
        parent.addView(TextView(this).apply { text = label }, lp)
        return EditText(this).apply {
            if (numeric) inputType = InputType.TYPE_CLASS_NUMBER
            parent.addView(this, lp)
        }
    }

    private fun addButton(
        parent: LinearLayout,
        label: String,
        lp: ViewGroup.LayoutParams,
        action: () -> Unit,
    ) {
        parent.addView(
            Button(this).apply {
                text = label
                setOnClickListener {
                    try {
                        action()
                    } catch (t: Throwable) {
                        toast(t.message ?: t.javaClass.simpleName)
                    }
                    refreshStatus()
                }
            },
            lp,
        )
    }

    private fun loadConfig() {
        hostField.setText(prefs.getString("host", "") ?: "")
        portField.setText((prefs.getInt("port", 1883)).toString())
        prefixField.setText(prefs.getString("prefix", "shiritaibot/phone") ?: "shiritaibot/phone")
        deviceField.setText(prefs.getString("device", "phone") ?: "phone")
        clientField.setText(prefs.getString("client_id", "kami-phone") ?: "kami-phone")
        keepaliveField.setText(prefs.getInt("keepalive", 120).toString())
    }

    private fun saveConfig() {
        prefs.edit()
            .putString("host", hostField.text.toString().trim())
            .putInt("port", portField.text.toString().toIntOrNull() ?: 1883)
            .putString("prefix", prefixField.text.toString().trim().ifBlank { "shiritaibot/phone" })
            .putString("device", deviceField.text.toString().trim().ifBlank { "phone" })
            .putString("client_id", clientField.text.toString().trim().ifBlank { "kami-phone" })
            .putInt("keepalive", keepaliveField.text.toString().toIntOrNull() ?: 120)
            .apply()
    }

    private fun daemonIntent(): Intent {
        saveConfig()
        return Intent(this, PhoneBridgeService::class.java).apply {
            putExtra("host", prefs.getString("host", ""))
            putExtra("port", prefs.getInt("port", 1883))
            putExtra("prefix", prefs.getString("prefix", "shiritaibot/phone"))
            putExtra("device", prefs.getString("device", "phone"))
            putExtra("client_id", prefs.getString("client_id", "kami-phone"))
            putExtra("keepalive", prefs.getInt("keepalive", 120))
        }
    }

    private fun startDaemon() {
        if (Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1002)
        }
        startForegroundService(daemonIntent())
        toast("守护进程启动中")
    }

    private fun stopDaemon() {
        stopService(Intent(this, PhoneBridgeService::class.java))
        prefs.edit()
            .putBoolean("daemon_started", false)
            .putString("link_state", "stopped")
            .apply()
        toast("守护进程已停止")
    }

    private fun shizukuStatus(): String = try {
        when {
            !Shizuku.pingBinder() -> "Shizuku 未运行"
            Shizuku.checkSelfPermission() == PackageManager.PERMISSION_GRANTED -> "Shizuku 已授权"
            else -> "Shizuku 未授权"
        }
    } catch (t: Throwable) {
        "Shizuku 不可用"
    }

    private fun requestShizuku() {
        if (Shizuku.pingBinder()) {
            Shizuku.requestPermission(1001)
            toast("已发起 Shizuku 授权请求")
        } else {
            try {
                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=moe.shizuku.privileged.api")))
            } catch (_: ActivityNotFoundException) {
                toast("请先安装 Shizuku")
            }
        }
    }

    private fun requestBatteryOptimization() {
        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        if (pm.isIgnoringBatteryOptimizations(packageName)) {
            toast("已忽略电池优化")
            return
        }
        try {
            startActivity(
                Intent(
                    Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                    Uri.parse("package:$packageName"),
                ),
            )
        } catch (_: ActivityNotFoundException) {
            toast("当前系统不支持该设置")
        }
    }

    private fun openInputMethodSettings() {
        startActivity(Intent(Settings.ACTION_INPUT_METHOD_SETTINGS))
    }

    private fun showInputMethodPicker() {
        (getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager).showInputMethodPicker()
    }

    private fun refreshStatus() {
        val started = prefs.getBoolean("daemon_started", false)
        val link = prefs.getString("link_state", "stopped") ?: "stopped"
        val host = prefs.getString("host", "")?.takeIf { it.isNotBlank() } ?: "未配置"
        statusView.text = listOf(
            "守护进程：${if (started) "已启动" else "未启动"}",
            "链路状态：$link",
            "Broker：$host",
            shizukuStatus(),
        ).joinToString("\n")
    }

    private fun toast(message: String) {
        Toast.makeText(this, message, Toast.LENGTH_SHORT).show()
    }
}
