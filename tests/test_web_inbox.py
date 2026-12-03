import asyncio
from threading import Event
from unittest.mock import AsyncMock

import httpx
from fastapi.testclient import TestClient

from shiritaibot.core import Reply
from shiritaibot.dependencies import RuntimeEnvironment
from shiritaibot.llm import ProviderManager
from shiritaibot.web import create_app

HEADERS = {"Authorization": "Bearer test"}
SESSION = "web:inbox"


def send(client, key, text, *, session=SESSION, **fields):
    response = client.post("/api/messages", json={
        "session": session, "client_id": key, "text": text, **fields,
    })
    assert response.is_success, response.text
    return response.json()["status"]


def history(client, session=SESSION):
    response = client.get("/api/history", params={"session": session})
    assert response.is_success, response.text
    return response.json()


def wait_until_idle(client, app, session=SESSION):
    async def wait():
        async with asyncio.timeout(10):
            while app.state.runtime.runtime.busy(session):
                await asyncio.sleep(0.01)

    assert client.portal is not None
    client.portal.call(wait)


def test_server_queue_resumes_after_restart_without_a_client_retry(tmp_path, monkeypatch):
    monkeypatch.setattr(RuntimeEnvironment, "prepare", AsyncMock())
    app = create_app(tmp_path, token="test")
    started = Event()

    async def hold(*args):
        started.set()
        await asyncio.Event().wait()

    with TestClient(app, headers=HEADERS) as client:
        monkeypatch.setattr(app.state.runtime.runtime, "turn", hold)
        send(client, "foreground", "First message")
        assert started.wait(5)
        send(client, "foreground", "First message")
        assert history(client) == []
        send(client, "background", "Recover in the background", enqueue_only=True)
        send(client, "background", "Recover in the background", enqueue_only=True)
        queue = client.get(f"/api/web-chats/{SESSION}/queue").json()
        assert [item["id"] for item in queue] == ["background"]

    replied = Event()
    calls = []

    async def reply(self, route, system, messages, tools, **kwargs):
        if kwargs.get("scope") == SESSION:
            calls.append(messages[-1]["_original_content"])
            if calls[-1] == "Recover in the background":
                replied.set()
        return Reply("Recovered")

    monkeypatch.setattr(ProviderManager, "complete", reply)
    restarted = create_app(tmp_path, token="test")
    with TestClient(restarted, headers=HEADERS) as client:
        assert replied.wait(5)
        wait_until_idle(client, restarted)
        send(client, "background", "Recover in the background", enqueue_only=True)
        wait_until_idle(client, restarted)
        send(client, "foreground", "First message")
        wait_until_idle(client, restarted)
        assert calls == ["First message", "Recover in the background"]
        rows = history(client)
        assert [row["_client_ids"] for row in rows if row["role"] == "user"] == [["foreground"], ["background"]]
        assert [row["content"] for row in rows if row["role"] == "assistant"] == ["Recovered", "Recovered"]


def test_busy_queue_can_be_inspected_cancelled_and_run_as_a_new_turn(tmp_path, monkeypatch):
    monkeypatch.setattr(RuntimeEnvironment, "prepare", AsyncMock())
    app = create_app(tmp_path, token="test")
    entered, finished = Event(), Event()
    release = asyncio.Event()

    async def complete(route, system, messages, tools, **kwargs):
        if kwargs.get("scope") != SESSION:
            return Reply("OK")
        if not entered.is_set():
            entered.set()
            await asyncio.wait_for(release.wait(), 10)
            return Reply(calls=[{
                "id": "probe-id", "type": "function", "function": {"name": "probe", "arguments": "{}"},
            }])
        if messages[-1]["role"] == "tool":
            return Reply("Finished active turn")
        finished.set()
        return Reply("Finished queued turn")

    with TestClient(app, headers=HEADERS) as client:
        config = {
            "agent_split": False,
            "policy": {"owner_default": {"mode": "agent"}},
            "memory": {"inject": False, "extract": False},
            "emotion": {"enabled": False},
        }
        assert client.put("/api/config", json=config).is_success
        runtime = app.state.runtime
        monkeypatch.setattr(runtime.llm, "complete", complete)
        monkeypatch.setattr(runtime.runtime.registry, "execute", AsyncMock(return_value='{"ok":true}'))
        send(client, "active", "Start work")
        assert entered.wait(5)
        endpoint = f"/api/web-chats/{SESSION}"
        upload = client.post(endpoint + "/attachments", params={"name": "notes.txt"}, content=b"notes")
        assert upload.is_success
        file_id = upload.json()["id"]
        send(client, "keep", "Continue later", enqueue_only=True, attachments=[file_id])
        send(client, "cancel", "Withdraw", enqueue_only=True)
        send(client, "keep", "Continue later", enqueue_only=True, attachments=[file_id])
        queued = client.get(endpoint + "/queue").json()
        assert [(item["id"], item["text"]) for item in queued] == [("keep", "Continue later"), ("cancel", "Withdraw")]
        assert queued[0]["attachments"] == [{"id": file_id, "name": "notes.txt"}]
        assert client.delete(endpoint + "/queue/cancel").is_success
        send(client, "cancel", "Withdraw", enqueue_only=True)
        assert [item["id"] for item in client.get(endpoint + "/queue").json()] == ["keep"]

        assert client.portal is not None
        client.portal.call(release.set)
        assert finished.wait(5)
        wait_until_idle(client, app)
        rows = history(client)
        assert [row["_client_ids"] for row in rows if row["role"] == "user"] == [["active"], ["keep"]]
        first_reply = next(i for i, row in enumerate(rows) if row["content"] == "Finished active turn")
        queued_input = next(i for i, row in enumerate(rows) if row.get("_client_ids") == ["keep"])
        assert first_reply < queued_input
        assert "notes.txt" in rows[queued_input]["content"]
        assert client.get(endpoint + "/queue").json() == []


def test_server_queue_survives_sender_close_and_cancels_by_session(tmp_path, monkeypatch):
    monkeypatch.setattr(RuntimeEnvironment, "prepare", AsyncMock())
    app = create_app(tmp_path, token="test")
    other = "web:other"
    started = {session: Event() for session in (SESSION, other)}
    release = asyncio.Event()
    finished = Event()
    calls = []

    async def reply(route, system, messages, tools, *, scope=None, **kwargs):
        if scope in started:
            text = messages[-1]["_original_content"]
            calls.append((scope, text))
            if text == "Hold":
                started[scope].set()
                await asyncio.wait_for(release.wait(), 10)
            else:
                finished.set()
        return Reply("Done")

    async def send_then_disconnect():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver", headers=HEADERS,
        ) as sender:
            for session, key in ((SESSION, "same"), (SESSION, "stop-me"), (other, "same")):
                result = await sender.post("/api/messages", json={
                    "session": session, "text": key, "client_id": key, "enqueue_only": True,
                })
                assert result.is_success, result.text

    with TestClient(app, headers=HEADERS) as client:
        monkeypatch.setattr(app.state.runtime.llm, "complete", reply)
        for session in started:
            send(client, "hold", "Hold", session=session)
            assert started[session].wait(5)
        assert client.portal is not None
        client.portal.call(send_then_disconnect)
        queue = f"/api/web-chats/{SESSION}/queue"
        assert client.delete(queue + "/same").is_success
        assert [row["id"] for row in client.get(queue).json()] == ["stop-me"]
        send(client, "stop", "/stop")
        assert client.get(queue).json() == []
        assert [row["id"] for row in client.get(f"/api/web-chats/{other}/queue").json()] == ["same"]
        client.portal.call(release.set)
        assert finished.wait(5)
        wait_until_idle(client, app, other)
        assert calls == [(SESSION, "Hold"), (other, "Hold"), (other, "same")]
        assert [row["_client_ids"] for row in history(client, other) if row["role"] == "user"] == [["hold"], ["same"]]
