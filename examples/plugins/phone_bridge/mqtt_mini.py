"""Minimal MQTT 3.1.1 client for the phone bridge (no third-party dependency).

Only what the bridge needs is implemented: CONNECT with LWT, SUBSCRIBE, QoS 0/1
PUBLISH, PUBACK, PINGREQ/PINGRESP, and reconnect with backoff. Payloads are opaque
bytes; JSON framing is done by the plugin.
"""

from __future__ import annotations

import asyncio
import contextlib
import struct
from collections.abc import Awaitable, Callable


def encode_length(length: int) -> bytes:
    out = bytearray()
    while True:
        digit = length % 128
        length //= 128
        if length:
            digit |= 0x80
        out.append(digit)
        if not length:
            return bytes(out)


def encode_string(value: str) -> bytes:
    raw = value.encode("utf-8")
    return struct.pack("!H", len(raw)) + raw


async def read_length(reader: asyncio.StreamReader) -> int:
    value = 0
    multiplier = 1
    for _ in range(4):
        byte = (await reader.readexactly(1))[0]
        value += (byte & 0x7F) * multiplier
        if not byte & 0x80:
            return value
        multiplier *= 128
    raise ValueError("invalid MQTT remaining length")


class MqttMessage:
    def __init__(self, topic: str, payload: bytes, qos: int, retain: bool):
        self.topic = topic
        self.payload = payload
        self.qos = qos
        self.retain = retain


class MiniMQTT:
    def __init__(
        self,
        *,
        host: str,
        port: int,
        client_id: str,
        keepalive: int = 60,
        username: str = "",
        password: str = "",
        tls: bool = False,
        will_topic: str = "",
        will_payload: str = "offline",
        on_message: Callable[[MqttMessage], Awaitable[None]] | None = None,
        on_status: Callable[[bool, str], Awaitable[None]] | None = None,
    ):
        self.host = host
        self.port = port
        self.client_id = client_id
        self.keepalive = keepalive
        self.username = username
        self.password = password
        self.tls = tls
        self.will_topic = will_topic
        self.will_payload = will_payload
        self.on_message = on_message
        self.on_status = on_status
        self.subscriptions: list[tuple[str, int]] = []
        self.connected = False
        self._writer: asyncio.StreamWriter | None = None
        self._write_lock = asyncio.Lock()
        self._packet_id = 0
        self._pending_pub: dict[int, asyncio.Future] = {}
        self._task: asyncio.Task | None = None

    def next_id(self) -> int:
        self._packet_id = self._packet_id % 65535 + 1
        return self._packet_id

    async def start(self) -> None:
        self._task = asyncio.create_task(self.run(), name="phone-mqtt")

    async def stop(self) -> None:
        if self._task is not None:
            self._task.cancel()
            await asyncio.gather(self._task, return_exceptions=True)
            self._task = None
        writer = self._writer
        if writer is not None:
            with contextlib.suppress(Exception):
                writer.write(b"\xe0\x00")
                await writer.drain()
            writer.close()
            with contextlib.suppress(Exception):
                await writer.wait_closed()
        self.connected = False

    async def run(self) -> None:
        delay = 1
        while True:
            try:
                await self.session()
                delay = 1
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                if self.connected:
                    self.connected = False
                    if self.on_status:
                        await self.on_status(False, str(exc))
                await asyncio.sleep(delay)
                delay = min(delay * 2, 60)

    async def session(self) -> None:
        reader, writer = await asyncio.open_connection(self.host, self.port, ssl=self.tls)
        self._writer = writer
        packet_id = self.next_id()
        flags = 0x02  # clean session
        payload = encode_string(self.client_id)
        if self.will_topic:
            flags |= 0x04 | 0x08 | 0x10  # will, QoS 1, retain
            payload += encode_string(self.will_topic) + encode_string(self.will_payload)
        if self.username:
            flags |= 0x80
            payload += encode_string(self.username)
        if self.password:
            flags |= 0x40
            payload += encode_string(self.password)
        body = (
            encode_string("MQTT")
            + bytes((4, flags))
            + struct.pack("!H", self.keepalive)
            + payload
        )
        await self.write(bytes((0x10,)) + encode_length(len(body)) + body)
        first = await reader.readexactly(1)
        remaining = await read_length(reader)
        connack = await reader.readexactly(remaining) if remaining else b""
        if first[0] != 0x20 or len(connack) < 2 or connack[1] != 0:
            raise ConnectionError(f"MQTT CONNACK rejected: {connack[1:]!r}")
        if self.subscriptions:
            subscribe = struct.pack("!H", packet_id)
            for topic, qos in self.subscriptions:
                subscribe += encode_string(topic) + bytes((qos,))
            await self.write(
                bytes((0x82,)) + encode_length(len(subscribe)) + subscribe
            )
            sub_header = (await reader.readexactly(1))[0]
            sub_remaining = await read_length(reader)
            sub_body = await reader.readexactly(sub_remaining) if sub_remaining else b""
            if sub_header != 0x90 or 0x80 in sub_body[2:]:
                raise ConnectionError("MQTT SUBSCRIBE rejected")
        self.connected = True
        if self.on_status:
            await self.on_status(True, "")
        ping = asyncio.create_task(self.ping_loop())
        try:
            while True:
                header = (await reader.readexactly(1))[0]
                remaining = await read_length(reader)
                body = await reader.readexactly(remaining) if remaining else b""
                kind = header >> 4
                if kind == 3:
                    await self.handle_publish(header, body)
                elif kind == 4 and len(body) >= 2:
                    packet = struct.unpack("!H", body[:2])[0]
                    future = self._pending_pub.pop(packet, None)
                    if future is not None and not future.done():
                        future.set_result(None)
                elif kind == 13:
                    continue
                else:
                    continue
        finally:
            ping.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await ping
            self.connected = False
            writer.close()
            with contextlib.suppress(Exception):
                await writer.wait_closed()
            self._writer = None

    async def ping_loop(self) -> None:
        while True:
            await asyncio.sleep(max(5, self.keepalive // 2))
            await self.write(b"\xc0\x00")

    async def write(self, data: bytes) -> None:
        async with self._write_lock:
            writer = self._writer
            if writer is None:
                raise ConnectionError("MQTT is not connected")
            writer.write(data)
            await writer.drain()

    async def handle_publish(self, header: int, body: bytes) -> None:
        qos = (header >> 1) & 0x03
        if len(body) < 2:
            return
        (topic_len,) = struct.unpack("!H", body[:2])
        topic = body[2 : 2 + topic_len].decode("utf-8", "replace")
        index = 2 + topic_len
        packet_id = 0
        if qos:
            if len(body) < index + 2:
                return
            packet_id = struct.unpack("!H", body[index : index + 2])[0]
            index += 2
        payload = body[index:]
        if qos == 1:
            await self.write(b"\x40\x02" + struct.pack("!H", packet_id))
        if self.on_message:
            await self.on_message(MqttMessage(topic, payload, qos, bool(header & 0x01)))

    async def publish(
        self, topic: str, payload: bytes, *, qos: int = 0, retain: bool = False
    ) -> asyncio.Future | None:
        header = 0x30 | (qos << 1) | (1 if retain else 0)
        body = encode_string(topic)
        future: asyncio.Future | None = None
        if qos:
            packet_id = self.next_id()
            body += struct.pack("!H", packet_id)
            future = asyncio.get_running_loop().create_future()
            self._pending_pub[packet_id] = future
        body += payload
        await self.write(bytes((header,)) + encode_length(len(body)) + body)
        return future
