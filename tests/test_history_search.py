import asyncio
import json
from collections import deque
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock
from zoneinfo import ZoneInfo

from shiritaibot.auth import Permissions
from shiritaibot.config import Settings
from shiritaibot.core import Context, EventBus
from shiritaibot.memory.history import HistoryIndex, message_text, snippet
from shiritaibot.store import Store
from shiritaibot.tools import ToolRegistry
from shiritaibot.tools.builtin import register_builtin

OWNER = "private:qq:99"
WEB = "web:owner"
GUEST = "web:guest"
ROLE = "这学期数据库课的小组作业我是组长，负责写报告和最后的展示，小李做 PPT"
NAMES = {"user": "主人", "assistant": "Shiri"}
ZONE = ZoneInfo("Asia/Shanghai")


async def say(store, session, turn, role, content, scope="owner"):
    await store.put("turn", turn, {"status": "done", "memory_scope": scope}, session)
    message = {"role": role, "content": content}
    if role == "user":
        message["_original_content"] = content
        message["content"] = content + "\n<context local_time='x'>\n</context>"
    return await store.append(session, turn, message)


async def archive(store):
    """An old exchange about the group project, then later chatter."""
    seqs = {}
    seqs["role"] = await say(store, OWNER, "t1", "user", ROLE)
    seqs["reply"] = await say(store, OWNER, "t1", "assistant", "记住啦，你是组长，负责报告和展示。")
    await say(store, OWNER, "t1", "tool", "小组作业 tool output is not indexed")
    seqs["web"] = await say(
        store, WEB, "t2", "user", "网页里也说一句：小组作业的截止日期是 12 月 10 日"
    )
    seqs["guest"] = await say(store, GUEST, "t3", "user", "访客的小组作业是做海报", scope=GUEST)
    for index in range(4):
        await say(store, OWNER, f"t{10 + index}", "user", f"今天吃什么 {index}")
    return seqs


def test_message_text_and_snippet():
    assert message_text({"role": "tool", "content": "x"}) == ""
    assert message_text({"role": "user", "content": "/new", "_command": 1}) == ""
    assert (
        message_text({"role": "user", "_original_content": "你好", "content": "你好\n<context a>"})
        == "你好"
    )
    assert message_text({"role": "user", "content": [{"type": "text", "text": "图"}]}) == "图"
    text = "开头" * 50 + "小组作业" + "结尾" * 50
    piece = snippet(text, ["小组作业"], 40)
    assert "小组作业" in piece and piece.startswith("…") and piece.endswith("…")
    assert snippet("短句", ["x"], 40) == "短句"


def test_hint_finds_compressed_history_only_when_recall_opens(tmp_path):
    async def run():
        store = Store(tmp_path, EventBus())
        await store.open()
        try:
            seqs = await archive(store)
            index = HistoryIndex(store)
            options = dict(zone=ZONE, names=NAMES, shown=set())
            text = "小组作业下周要交了，我这周该准备什么"

            # Still inside this chat's window: the model already sees it. The owner's
            # WebUI chat is not in this window, so it is still offered.
            block, _ = await index.hint(OWNER, "default", text, recall=0.9, **options)
            assert "负责写报告" not in block and "12 月 10 日" in block

            # Compression moved the window past the old exchange.
            await store.put("context_state", OWNER, {"seq": seqs["web"] + 1, "summary": "s"})
            block, shown = await index.hint(OWNER, "default", text, recall=0.9, **options)
            assert "负责写报告" in block and "history_query" in block
            assert "12 月 10 日" in block  # The owner's WebUI chat is searched too.
            assert "海报" not in block and "tool output" not in block
            assert seqs["role"] in shown

            # The router said the message doesn't rely on the past.
            assert (await index.hint(OWNER, "default", text, recall=0.1, **options))[0] == ""
            # Already shown in a visible turn: not repeated.
            again, _ = await index.hint(
                OWNER, "default", text, recall=0.9, **{**options, "shown": set(shown)}
            )
            assert again == ""
            # No verdict and no decision model: one shared keyword is not enough.
            assert (await index.hint(OWNER, "default", "小组", recall=None, **options))[0] == ""
            # A decision model that disagrees closes it even with keyword hits.
            judge = SimpleNamespace(available=lambda: True, recall=AsyncMock(return_value=0.0))
            closed, _ = await index.hint(
                OWNER, "default", "小组作业 报告", recall=None, judge=judge, **options
            )
            assert closed == "" and judge.recall.await_count == 1
        finally:
            await store.close()

    asyncio.run(run())


def test_history_query_tool(tmp_path):
    async def run():
        config = SimpleNamespace(
            value=Settings.model_validate({"adapters": [{"id": "qq", "owner_id": "99"}]})
        )
        store = Store(tmp_path, EventBus())
        await store.open()
        try:
            seqs = await archive(store)
            permissions = Permissions(config, store)
            registry = ToolRegistry(permissions, store)
            app = SimpleNamespace(
                config=config,
                store=store,
                permissions=permissions,
                registry=registry,
                memory_for=Mock(),
                memes=Mock(),
                skills=Mock(),
                adapters=SimpleNamespace(instances={}),
                vault=AsyncMock(),
            )
            await register_builtin(app)
            owner = Context(OWNER, "99", "agent", owner=True)

            async def call(context, **args):
                return json.loads(await registry.execute(context, "history_query", args))

            await say(store, OWNER, "t20", "user", "ShiritaiBot 的 Release Notes 我来写")
            english = await call(owner, query="shiritaibot release")
            assert "Release Notes" in english["messages"][0]["text"]

            found = await call(owner, query="小组作业 角色")
            texts = [m["text"] for m in found["messages"]]
            assert any("负责写报告" in text for text in texts)
            assert any(m.get("session") == WEB for m in found["messages"])
            assert not any("海报" in text or "tool output" in text for text in texts)
            assert found["next_before_seq"] is None

            page = await call(owner, query="小组作业", limit=1)
            assert len(page["messages"]) == 1 and page["next_before_seq"]
            older = await call(owner, query="小组作业", limit=1, before_seq=page["next_before_seq"])
            assert older["messages"][0]["seq"] < page["messages"][0]["seq"]

            read = await call(owner, message_seq=seqs["role"])
            assert read["content"] == ROLE and read["after"][0]["seq"] == seqs["reply"]
            assert "error" in await call(owner, message_seq=seqs["guest"])

            browse = await call(owner, limit=2)
            assert [m["text"] for m in browse["messages"]] == [
                "今天吃什么 3",
                "ShiritaiBot 的 Release Notes 我来写",
            ]

            guest = Context(GUEST, "42", "agent")
            assert "error" in await call(guest, query="小组作业")

            # Deleting a WebUI chat removes it from the index as well.
            await store.delete_web_chat(WEB)
            rows = await store.query("SELECT rowid FROM message_fts WHERE rowid=?", (seqs["web"],))
            assert rows == []
        finally:
            await store.close()

    asyncio.run(run())


def test_turn_attaches_history_hint_once(tmp_path):
    import httpx

    from shiritaibot.agent import AgentRuntime
    from shiritaibot.agent.context import dialogue_message
    from shiritaibot.llm import ProviderManager

    async def run():
        cfg = Settings.model_validate(
            {
                "adapters": [{"id": "qq", "owner_id": "99"}],
                "providers": [{"id": "provider", "base_url": "https://provider.example.test"}],
                "models": [{"id": "work", "provider": "provider", "model": "work"}],
                "routes": {"agent": ["work"]},
                "policy": {"private_default": {"mode": "agent"}, "max_steps": 1},
                "memory": {"inject": False},
            }
        )
        config = SimpleNamespace(value=cfg)
        store = Store(tmp_path, EventBus())
        await store.open()
        llm = ProviderManager(config, SimpleNamespace(resolve=AsyncMock(return_value="")), store)
        requests = []

        async def generate(_provider, _path, body, *_):
            requests.append(body)
            return httpx.Response(200, json={"choices": [{"message": {"content": "好的"}}]})

        llm._generate = generate
        registry = ToolRegistry(Permissions(config, store), store)
        runtime = AgentRuntime(config, store, llm, registry, None, AsyncMock())
        runtime.history_index = HistoryIndex(store)
        ctx = Context(OWNER, "99", "agent", owner=True)
        try:
            seqs = await archive(store)
            await store.put("context_state", OWNER, {"seq": seqs["web"] + 1, "summary": ""})
            question = "小组作业我负责什么来着"
            await runtime.turn(SimpleNamespace(steering=deque()), ctx, question)
            sent = requests[-1]["messages"][-1]["content"]
            assert "<history>" in sent and "负责写报告" in sent
            assert "history_query" not in str(
                dialogue_message({**requests[-1]["messages"][-1], "_original_content": question})
            )
            shown = (await store.get("context_injected", OWNER))["history"]
            assert str(seqs["role"]) in shown

            # The excerpt is still visible in the window: the next turn doesn't repeat it.
            await runtime.turn(SimpleNamespace(steering=deque()), ctx, question)
            assert "负责写报告" not in requests[-1]["messages"][-1]["content"]
        finally:
            await llm.client.aclose()
            await store.close()

    asyncio.run(run())
