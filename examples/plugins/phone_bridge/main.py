"""Phone Bridge: MQTT-style low-power event source and tool endpoint.

The phone runs a small background daemon with one long-lived MQTT connection. It
publishes events only when something happens and subscribes to a command topic for
RPC. The ShiritaiBot plugin subscribes to events/status/results and publishes commands,
so the phone is never polled. Large file transfer is optional HTTP on demand.

RPC naming follows the Kami lineage (``ping``, ``exec``, ``nudge``). Byte compatibility
with Kami LinkService's AES-GCM envelope is not claimed: its source is absent from the
local sparse checkout. The transport is pluggable so that layer can be added later.
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import re
import secrets
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal

import httpx
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator

from shiritaibot.api import (
    Actor,
    Context,
    ExternalEvent,
    Plugin,
    PluginSettings,
    ProactiveEvent,
    PublicError,
    ToolContext,
    Triage,
    brief,
    hook,
)
from shiritaibot.core.errors import describe_error
from shiritaibot.i18n import Text, t

from .mqtt_mini import MiniMQTT, MqttMessage

URGENCIES = {"low", "normal", "high", "critical"}


class PhoneSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")

    broker_host: str = Field(min_length=1)
    broker_port: int = Field(default=1883, ge=1, le=65535)
    topic_prefix: str = Field(default="shiritaibot/phone", min_length=1)
    device_id: str = Field(default="phone", min_length=1, max_length=100)
    client_id: str = Field(default="shiritaibot-pc", min_length=1, max_length=200)
    username: str = ""
    password: str = ""
    tls: bool = False
    keepalive: int = Field(default=60, ge=10, le=1200)
    qos: int = Field(default=1, ge=0, le=1)
    command_timeout: int = Field(default=30, ge=5, le=300)
    http_base_url: str = ""
    allowed_roots: list[str] = Field(default_factory=list)
    upload_max_mb: int = Field(default=20, ge=1, le=200)
    ignored_kinds: list[str] = Field(default_factory=list)
    min_importance_battery: int = Field(default=2, ge=0, le=4)
    min_importance_notification: int = Field(default=1, ge=0, le=4)
    min_importance_foreground: int = Field(default=0, ge=0, le=4)

    @field_validator("topic_prefix", "device_id")
    @classmethod
    def clean_topic_part(cls, value: str) -> str:
        value = value.strip().strip("/")
        if not value or "+" in value or "#" in value:
            raise ValueError("topic parts must not contain MQTT wildcards")
        return value

    @field_validator("http_base_url")
    @classmethod
    def normalize_http_url(cls, value: str) -> str:
        value = value.strip().rstrip("/")
        if value and not value.startswith(("http://", "https://")):
            raise ValueError("http_base_url must start with http:// or https://")
        return value


def parse_occurred_at(raw: Any) -> datetime | None:
    if not isinstance(raw, str) or not raw.strip():
        return None
    try:
        value = datetime.fromisoformat(raw.strip().replace("Z", "+00:00"))
    except ValueError:
        return None
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def phone_actor(raw: Any) -> Actor | None:
    if not isinstance(raw, dict):
        return None
    identity = str(raw.get("identity") or raw.get("id") or "").strip()
    if not identity:
        return None
    identity = re.sub(r"\s+", "_", identity)[:200]
    if not identity.startswith("phone:"):
        identity = f"phone:{identity}"
    if not re.fullmatch(r"phone:[A-Za-z0-9_.:@/+=-]+", identity):
        identity = "phone:" + hashlib.sha256(identity.encode()).hexdigest()[:32]
    return Actor(
        identity=identity,
        name=str(raw.get("name") or "")[:200],
        role=str(raw.get("role") or "")[:50],
    )


class PhoneBridge(Plugin):
    def __init__(self, context: Context, config: PluginSettings):
        super().__init__(context, config)
        self.settings: PhoneSettings | None = None
        self.mqtt: MiniMQTT | None = None
        self.http: httpx.AsyncClient | None = None
        self.pending: dict[str, asyncio.Future] = {}
        self.status_key = "status"

    async def initialize(self) -> None:
        try:
            self.settings = PhoneSettings.model_validate(dict(self.config or {}))
        except ValidationError as exc:
            fields = ", ".join(".".join(map(str, error["loc"])) for error in exc.errors())
            raise PublicError("phonePlugin.configInvalid", fields=fields) from None
        password = ""
        if self.settings.password:
            password = await self.context.resolve_secret(self.settings.password)
        prefix = self.settings.topic_prefix
        device = self.settings.device_id
        self.mqtt = MiniMQTT(
            host=self.settings.broker_host,
            port=self.settings.broker_port,
            client_id=self.settings.client_id,
            keepalive=self.settings.keepalive,
            username=self.settings.username,
            password=password,
            tls=self.settings.tls,
            will_topic=f"{prefix}/{device}/status",
            will_payload="offline",
            on_message=self.on_message,
            on_status=self.on_status,
        )
        self.mqtt.subscriptions = [
            (f"{prefix}/+/events", self.settings.qos),
            (f"{prefix}/+/status", self.settings.qos),
            (f"{prefix}/+/results", self.settings.qos),
        ]
        if self.settings.http_base_url:
            self.http = httpx.AsyncClient(
                base_url=self.settings.http_base_url,
                timeout=self.settings.command_timeout,
                follow_redirects=False,
            )
        await self.mqtt.start()

    async def terminate(self) -> None:
        for future in self.pending.values():
            if not future.done():
                future.cancel()
        self.pending.clear()
        if self.mqtt is not None:
            await self.mqtt.stop()
            self.mqtt = None
        if self.http is not None:
            await self.http.aclose()
            self.http = None

    # MQTT callbacks -----------------------------------------------------------------

    async def on_status(self, connected: bool, error: str) -> None:
        if connected:
            await self.put_kv_data(f"{self.status_key}:broker", "connected")
            self.logger.log(Text("phonePlugin.log.brokerConnected"))
            return
        self.logger.warning(Text("phonePlugin.log.brokerLost", error=error))
        previous = await self.get_kv_data(f"{self.status_key}:broker", "unknown")
        if previous == "connected":
            await self.emit_failure(RuntimeError(error or "broker disconnected"))
        await self.put_kv_data(f"{self.status_key}:broker", "disconnected")

    async def on_message(self, message: MqttMessage) -> None:
        suffix = message.topic.split("/", 2)[-1] if "/" in message.topic else message.topic
        if suffix.endswith("/results"):
            await self.handle_result(message.payload)
        elif suffix.endswith("/status"):
            await self.handle_status(message.payload)
        elif suffix.endswith("/events"):
            await self.handle_events(message.payload)

    async def handle_result(self, payload: bytes) -> None:
        try:
            data = json.loads(payload)
        except (ValueError, UnicodeDecodeError):
            return
        if not isinstance(data, dict):
            return
        request_id = str(data.get("request_id") or "")
        future = self.pending.pop(request_id, None)
        if future is None or future.done():
            return
        future.set_result(data)

    async def handle_status(self, payload: bytes) -> None:
        try:
            data = json.loads(payload)
        except (ValueError, UnicodeDecodeError):
            data = {"online": payload.decode("utf-8", "replace") == "online"}
        if not isinstance(data, dict):
            return
        await self.put_kv_data(self.status_key, data)

    async def handle_events(self, payload: bytes) -> None:
        try:
            data = json.loads(payload)
        except (ValueError, UnicodeDecodeError):
            self.logger.warning(Text("phonePlugin.log.badEvent"))
            return
        items = data.get("events") if isinstance(data, dict) else None
        if isinstance(items, list):
            events = items
        elif isinstance(data, dict):
            events = [data]
        else:
            return
        for item in events:
            if isinstance(item, dict):
                await self.emit_event(item)
        if len(events) > 1:
            self.logger.log(Text("phonePlugin.log.batch", count=len(events)))

    # RPC ----------------------------------------------------------------------------

    async def rpc(self, action: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
        if self.settings is None or self.mqtt is None or not self.mqtt.connected:
            raise PublicError("phonePlugin.notReady")
        request_id = secrets.token_hex(12)
        future = asyncio.get_running_loop().create_future()
        self.pending[request_id] = future
        topic = f"{self.settings.topic_prefix}/{self.settings.device_id}/commands"
        envelope = {
            "request_id": request_id,
            "action": action,
            "params": params or {},
            "reply_to": f"{self.settings.topic_prefix}/{self.settings.device_id}/results",
        }
        try:
            ack = await self.mqtt.publish(
                topic,
                json.dumps(envelope, ensure_ascii=False).encode("utf-8"),
                qos=self.settings.qos,
            )
            if ack is not None:
                await asyncio.wait_for(ack, self.settings.command_timeout)
            data = await asyncio.wait_for(future, self.settings.command_timeout)
        except asyncio.TimeoutError:
            raise PublicError("phonePlugin.commandTimeout", action=action) from None
        finally:
            self.pending.pop(request_id, None)
        if not data.get("ok", True):
            raise PublicError(
                "phonePlugin.commandFailed", error=str(data.get("error", "unknown"))
            )
        result = data.get("result")
        return result if isinstance(result, dict) else {"value": result}

    # Events -------------------------------------------------------------------------

    async def emit_event(self, item: dict[str, Any]) -> None:
        if self.settings is None:
            return
        kind = str(item.get("kind") or "phone.unknown").strip()[:200]
        if kind in self.settings.ignored_kinds:
            return
        event_id = str(item.get("id") or "").strip()
        if not event_id:
            event_id = hashlib.sha256(
                f"{kind}:{item.get('occurred_at', '')}:{item.get('title', '')}".encode()
            ).hexdigest()
        title = str(item.get("title") or kind).strip()[:1000]
        payload = item.get("payload") if isinstance(item.get("payload"), dict) else {}
        actors = [actor for raw in (item.get("actors") or []) if (actor := phone_actor(raw))]
        kwargs: dict[str, Any] = {}
        occurred_at = parse_occurred_at(item.get("occurred_at"))
        if occurred_at is not None:
            kwargs["occurred_at"] = occurred_at
        urgency = str(item.get("urgency") or "normal").strip().lower()
        await self.context.emit(
            ExternalEvent(
                source="phone",
                kind=kind,
                dedup_key=f"phone:{event_id}"[:500],
                title=title,
                payload=payload,
                actors=actors[:50],
                urgency=urgency if urgency in URGENCIES else "normal",
                **kwargs,
            )
        )

    async def emit_failure(self, exc: Exception) -> None:
        today = datetime.now(UTC).date().isoformat()
        await self.context.emit(
            ExternalEvent(
                source="phone",
                kind="phone.sync.failed",
                dedup_key=f"phone:sync.failed:{today}"[:500],
                title=t("phonePlugin.event.failed"),
                payload={"error": describe_error(exc)},
                urgency="low",
            )
        )

    @hook.on_proactive_event()
    async def filter_events(self, event: ProactiveEvent) -> None:
        if event.source != "phone" or self.settings is None:
            return
        if event.kind in self.settings.ignored_kinds:
            event.drop(self.t("phonePlugin.dropped", kind=event.kind))

    @hook.on_proactive_judged()
    async def floor_importance(self, event: ProactiveEvent, triage: Triage) -> None:
        if event.source != "phone" or self.settings is None:
            return
        minimum = 0
        if event.kind == "phone.battery_low":
            minimum = self.settings.min_importance_battery
        elif event.kind == "phone.notification":
            minimum = self.settings.min_importance_notification
        elif event.kind == "phone.foreground_changed":
            minimum = self.settings.min_importance_foreground
        if minimum > triage.importance:
            triage.importance = minimum
            triage.reason += self.t("phonePlugin.importanceRaised", minimum=minimum)

    # Files --------------------------------------------------------------------------

    def check_path(self, value: str, *, local: bool) -> Path:
        roots = self.settings.allowed_roots if self.settings else []
        path = Path(value).expanduser()
        if local:
            resolved = path.resolve()
            allowed = [Path(root).expanduser().resolve() for root in roots]
            allowed.append(Path(self.data_dir).resolve())
            if any(resolved == root or root in resolved.parents for root in allowed):
                return resolved
        else:
            if path.is_absolute() or ".." in path.parts:
                raise PublicError("phonePlugin.pathRejected")
            if not roots:
                return path
            for root in roots:
                base = Path(root).expanduser().resolve()
                candidate = (base / path).resolve()
                if candidate == base or base in candidate.parents:
                    return path
        raise PublicError("phonePlugin.pathRejected")

    def destination(self, folder: str, name: str) -> Path:
        safe = re.sub(r"[^A-Za-z0-9_.-]", "_", Path(name).name)[:120] or "file"
        stamp = datetime.now(UTC).strftime("%Y%m%d%H%M%S")
        target = Path(self.data_dir) / folder / f"{stamp}-{safe}"
        target.parent.mkdir(parents=True, exist_ok=True)
        return target

    async def http_request(self, method: str, path: str, **kwargs: Any) -> httpx.Response:
        if self.http is None or self.settings is None or not self.settings.http_base_url:
            raise PublicError("phonePlugin.httpNotConfigured")
        try:
            response = await self.http.request(method, path, **kwargs)
        except httpx.HTTPError as exc:
            raise PublicError("phonePlugin.requestFailed", error=describe_error(exc)) from None
        if response.status_code >= 400:
            raise PublicError("phonePlugin.requestFailed", error=f"HTTP {response.status_code}")
        return response


    # Commands -----------------------------------------------------------------------

    @hook.command_group("phone")
    def phone_group(self):
        """手机桥接：/phone status | ping | screenshot"""

    @phone_group.command("status")
    async def command_status(self, event):
        """查看手机与 Broker 连接状态：/phone status"""
        status = await self.get_kv_data(self.status_key, {})
        broker = await self.get_kv_data(f"{self.status_key}:broker", "unknown")
        data = {"broker": broker, "phone": status}
        return event.plain_result(brief(json.dumps(data, ensure_ascii=False), 1200))

    @phone_group.command("ping")
    async def command_ping(self, event):
        """探活手机守护进程：/phone ping"""
        return event.plain_result(brief(json.dumps(await self.rpc("ping"), ensure_ascii=False), 800))

    @phone_group.command("screenshot")
    async def command_screenshot(self, event):
        """截图并保存到插件目录：/phone screenshot"""
        result = await self.save_screenshot()
        return event.plain_result(self.t("phonePlugin.screenshotSaved", path=result["path"]))

    # Tools: connection and device ---------------------------------------------------

    @hook.llm_tool(
        "phone_status",
        risk="safe",
        chat=True,
        read_only=True,
        tier="core",
        description="读取手机在线状态、电量、网络与前台应用摘要。",
        parameters={"type": "object", "properties": {}},
    )
    async def tool_status(self, ctx: ToolContext):
        status = await self.get_kv_data(self.status_key, {})
        broker = await self.get_kv_data(f"{self.status_key}:broker", "unknown")
        return {"broker": broker, "phone": status}

    @hook.llm_tool(
        "phone_ping",
        risk="safe",
        read_only=True,
        description="确认手机后台守护进程仍在线。",
        parameters={"type": "object", "properties": {}},
    )
    async def tool_ping(self, ctx: ToolContext):
        return await self.rpc("ping")

    @hook.llm_tool(
        "phone_nudge",
        risk="sensitive",
        description="在手机上发起一次确认请求或提醒用户查看 ShiritaiBot。",
        parameters={
            "type": "object",
            "properties": {
                "message": {"type": "string", "description": "提醒文字"},
                "urgent": {"type": "boolean", "description": "是否使用高优先级通知"},
            },
            "required": ["message"],
        },
    )
    async def tool_nudge(self, ctx: ToolContext, message: str, urgent: bool = False):
        return await self.rpc("nudge", {"message": message[:500], "urgent": urgent})

    # Tools: screen and input --------------------------------------------------------

    async def save_screenshot(self) -> dict[str, Any]:
        result = await self.rpc("screenshot", {})
        encoded = result.get("image_base64") or result.get("base64") or ""
        if not isinstance(encoded, str) or not encoded:
            raise PublicError("phonePlugin.badResponse")
        try:
            content = base64.b64decode(encoded, validate=True)
        except ValueError:
            raise PublicError("phonePlugin.badResponse") from None
        target = self.destination("screenshots", "phone.png")
        target.write_bytes(content)
        return {
            "path": str(target),
            "bytes": len(content),
            "mime": str(result.get("mime") or "image/png"),
        }

    @hook.llm_tool(
        "phone_screenshot",
        risk="sensitive",
        read_only=True,
        description="截取手机当前画面并保存到插件目录，返回文件路径。",
        parameters={"type": "object", "properties": {}},
    )
    async def tool_screenshot(self, ctx: ToolContext):
        return await self.save_screenshot()

    @hook.llm_tool(
        "phone_read_screen",
        risk="sensitive",
        read_only=True,
        description="读取手机当前界面控件树，用于判断下一步该点哪里。",
        parameters={
            "type": "object",
            "properties": {"max_chars": {"type": "integer", "minimum": 500, "maximum": 12000}},
        },
    )
    async def tool_read_screen(self, ctx: ToolContext, max_chars: int = 6000):
        result = await self.rpc("read_screen", {"max_chars": max_chars})
        text = str(result.get("text") or "")
        return {"text": text[:max_chars]}

    @hook.llm_tool(
        "phone_touch",
        risk="sensitive",
        description="在手机上点击、滑动或长按；坐标是屏幕像素。",
        parameters={
            "type": "object",
            "properties": {
                "action": {"type": "string", "enum": ["tap", "swipe", "long_press"]},
                "x": {"type": "integer", "minimum": 0},
                "y": {"type": "integer", "minimum": 0},
                "x2": {"type": "integer", "minimum": 0},
                "y2": {"type": "integer", "minimum": 0},
                "duration_ms": {"type": "integer", "minimum": 0, "maximum": 10000},
            },
            "required": ["action", "x", "y"],
        },
    )
    async def tool_touch(
        self,
        ctx: ToolContext,
        action: Literal["tap", "swipe", "long_press"],
        x: int,
        y: int,
        x2: int = 0,
        y2: int = 0,
        duration_ms: int = 300,
    ):
        params: dict[str, Any] = {"x": x, "y": y, "duration_ms": duration_ms}
        if action == "swipe":
            params.update({"x2": x2, "y2": y2})
        return await self.rpc("touch", {"action": action, **params})

    @hook.llm_tool(
        "phone_key",
        risk="sensitive",
        description="按下手机系统按键：home、back 或 recents。",
        parameters={
            "type": "object",
            "properties": {
                "key": {"type": "string", "enum": ["home", "back", "recents"]}
            },
            "required": ["key"],
        },
    )
    async def tool_key(self, ctx: ToolContext, key: Literal["home", "back", "recents"]):
        return await self.rpc("key", {"key": key})

    @hook.llm_tool(
        "phone_input_text",
        risk="sensitive",
        description="向手机当前输入框发送文本；非 ASCII 文本由手机端输入法处理。",
        parameters={
            "type": "object",
            "properties": {"text": {"type": "string", "maxLength": 4000}},
            "required": ["text"],
        },
    )
    async def tool_input_text(self, ctx: ToolContext, text: str):
        return await self.rpc("input_text", {"text": text[:4000]})

    @hook.llm_tool(
        "phone_app",
        risk="sensitive",
        description="按包名启动或停止手机应用。",
        parameters={
            "type": "object",
            "properties": {
                "action": {"type": "string", "enum": ["launch", "stop"]},
                "package": {"type": "string", "minLength": 1, "maxLength": 200},
            },
            "required": ["action", "package"],
        },
    )
    async def tool_app(self, ctx: ToolContext, action: Literal["launch", "stop"], package: str):
        if not re.fullmatch(r"[A-Za-z0-9_.]+", package):
            raise PublicError("phonePlugin.pathRejected")
        return await self.rpc("app", {"action": action, "package": package})

    @hook.llm_tool(
        "phone_notify",
        risk="normal",
        description="在手机上显示一条通知。",
        parameters={
            "type": "object",
            "properties": {
                "title": {"type": "string", "maxLength": 200},
                "message": {"type": "string", "maxLength": 1000},
            },
            "required": ["title", "message"],
        },
    )
    async def tool_notify(self, ctx: ToolContext, title: str, message: str):
        return await self.rpc(
            "notify", {"title": title[:200], "message": message[:1000]}
        )

    # Tools: personal data -----------------------------------------------------------

    @hook.llm_tool(
        "phone_query",
        risk="safe",
        read_only=True,
        description="查询手机端课表、提醒、日历、记忆、技能、MCP 工具、模型目录或登录状态。",
        parameters={
            "type": "object",
            "properties": {
                "domain": {
                    "type": "string",
                    "enum": [
                        "timetable",
                        "reminders",
                        "calendar",
                        "memory",
                        "mcp",
                        "skills",
                        "models",
                        "idp",
                    ],
                },
                "date": {"type": "string", "description": "可选日期 YYYY-MM-DD"},
            },
            "required": ["domain"],
        },
    )
    async def tool_query(self, ctx: ToolContext, domain: str, date: str = ""):
        params = {"domain": domain}
        if date:
            params["date"] = date[:32]
        return await self.rpc("query", params)

    @hook.llm_tool(
        "phone_reminder_add",
        risk="sensitive",
        visibility="owner_private",
        description="在手机上创建一条提醒；由手机闹钟负责触发。",
        parameters={
            "type": "object",
            "properties": {
                "title": {"type": "string", "maxLength": 200},
                "due_at": {"type": "string", "description": "带时区的 ISO 时间"},
                "repeat": {"type": "string", "description": "none/daily/weekly，默认 none"},
            },
            "required": ["title", "due_at"],
        },
    )
    async def tool_reminder_add(
        self, ctx: ToolContext, title: str, due_at: str, repeat: str = "none"
    ):
        if repeat not in {"none", "daily", "weekly"}:
            raise PublicError("phonePlugin.pathRejected")
        return await self.rpc(
            "reminder_add",
            {"title": title[:200], "due_at": due_at[:64], "repeat": repeat},
        )

    @hook.llm_tool(
        "phone_calendar_add",
        risk="sensitive",
        visibility="owner_private",
        description="在手机系统日历中创建日程。",
        parameters={
            "type": "object",
            "properties": {
                "title": {"type": "string", "maxLength": 200},
                "start": {"type": "string", "description": "带时区的 ISO 时间"},
                "end": {"type": "string", "description": "带时区的 ISO 时间"},
            },
            "required": ["title", "start", "end"],
        },
    )
    async def tool_calendar_add(self, ctx: ToolContext, title: str, start: str, end: str):
        return await self.rpc(
            "calendar_add",
            {"title": title[:200], "start": start[:64], "end": end[:64]},
        )

    # Tools: files -------------------------------------------------------------------

    @hook.llm_tool(
        "phone_file_pull",
        risk="sensitive",
        read_only=True,
        visibility="owner_private",
        description="从手机拉取一个文件到插件下载目录，返回本地路径。",
        parameters={
            "type": "object",
            "properties": {"remote_path": {"type": "string", "minLength": 1}},
            "required": ["remote_path"],
        },
    )
    async def tool_file_pull(self, ctx: ToolContext, remote_path: str):
        self.check_path(remote_path, local=False)
        response = await self.http_request("GET", "/file", params={"path": remote_path})
        target = self.destination("downloads", remote_path)
        target.write_bytes(response.content)
        return {"path": str(target), "bytes": len(response.content)}

    @hook.llm_tool(
        "phone_file_push",
        risk="dangerous",
        visibility="owner_private",
        description="把插件目录内的本地文件推送到手机；需配置允许的目录。",
        parameters={
            "type": "object",
            "properties": {
                "local_path": {"type": "string", "minLength": 1},
                "remote_path": {"type": "string", "minLength": 1},
            },
            "required": ["local_path", "remote_path"],
        },
    )
    async def tool_file_push(self, ctx: ToolContext, local_path: str, remote_path: str):
        assert self.settings is not None
        local = self.check_path(local_path, local=True)
        self.check_path(remote_path, local=False)
        size = local.stat().st_size
        if size > self.settings.upload_max_mb * 1024 * 1024:
            raise PublicError("phonePlugin.fileTooLarge")
        payload = {
            "path": remote_path,
            "content_base64": base64.b64encode(local.read_bytes()).decode("ascii"),
        }
        result = await self.http_request("POST", "/file", json=payload)
        return {"ok": True, "bytes": size, "response": brief(result.text, 500)}
