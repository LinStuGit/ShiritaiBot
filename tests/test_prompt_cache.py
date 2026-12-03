"""Prompt-cache friendly request construction."""

import pytest

from shiritaibot.llm import ANTHROPIC_BREAKPOINTS, request_payload

TOOLS = [
    {
        "type": "function",
        "function": {
            "name": name,
            "description": name,
            "parameters": {"type": "object", "properties": {}},
        },
    }
    for name in ("a_tool", "b_tool")
]


def tool_loop(steps: int) -> list[dict]:
    messages = [{"role": "user", "content": "start"}]
    for step in range(steps):
        call = {
            "id": f"call-{step}",
            "type": "function",
            "function": {"name": "a_tool", "arguments": "{}"},
        }
        messages.append({"role": "assistant", "content": "", "tool_calls": [call]})
        messages.append({"role": "tool", "tool_call_id": call["id"], "content": f"out-{step}"})
    return messages


def breakpoints(body: dict) -> list[tuple[str, int, int]]:
    found = []
    for index, tool in enumerate(body.get("tools", [])):
        if "cache_control" in tool:
            found.append(("tools", index, -1))
    for index, block in enumerate(body.get("system", [])):
        if "cache_control" in block:
            found.append(("system", index, -1))
    for index, message in enumerate(body["messages"]):
        for position, block in enumerate(message["content"]):
            if "cache_control" in block:
                found.append(("messages", index, position))
    return found


def test_anthropic_marks_tools_system_and_rolling_tail():
    messages = tool_loop(3)
    _, body = request_payload("anthropic", "claude", "system", messages, TOOLS, 1024)
    marks = breakpoints(body)
    assert len(marks) <= ANTHROPIC_BREAKPOINTS
    assert ("tools", 1, -1) in marks
    assert ("system", 0, -1) in marks
    last_user = max(i for i, m in enumerate(body["messages"]) if m["role"] == "user")
    previous_user = max(
        i for i, m in enumerate(body["messages"]) if m["role"] == "user" and i < last_user
    )
    assert ("messages", last_user, len(body["messages"][last_user]["content"]) - 1) in marks
    assert any(kind == "messages" and index == previous_user for kind, index, _ in marks)
    # The input history and its content lists are never annotated in place.
    assert all("cache_control" not in str(message) for message in messages)


def test_anthropic_breakpoints_stay_within_limit_and_skip_uncacheable_blocks():
    messages = [
        {"role": "user", "content": "hello"},
        {
            "role": "assistant",
            "content": "",
            "_opaque": {
                "key": "anthropic:claude",
                "data": [{"type": "thinking", "thinking": "x", "signature": "s"}],
            },
        },
        {"role": "user", "content": ""},
        {"role": "user", "content": "again"},
    ]
    _, body = request_payload("anthropic", "claude", "system", messages, TOOLS, 1024)
    assert len(breakpoints(body)) <= ANTHROPIC_BREAKPOINTS
    for message in body["messages"]:
        for block in message["content"]:
            if block.get("type") == "thinking":
                assert "cache_control" not in block

    _, empty = request_payload("anthropic", "claude", "", [{"role": "user", "content": "hi"}], [], 64)
    assert "system" not in empty
    assert breakpoints(empty) == [("messages", 0, 0)]


def test_anthropic_cache_ttl_is_applied_to_every_breakpoint():
    _, body = request_payload(
        "anthropic", "claude", "system", tool_loop(1), TOOLS, 1024, cache_ttl="1h"
    )
    markers = [body["tools"][-1]["cache_control"], body["system"][0]["cache_control"]]
    markers += [
        block["cache_control"]
        for message in body["messages"]
        for block in message["content"]
        if "cache_control" in block
    ]
    assert markers and all(marker == {"type": "ephemeral", "ttl": "1h"} for marker in markers)


def test_anthropic_prefix_is_stable_across_tool_steps():
    """Step k+1 must replay step k's request as an exact prefix (modulo breakpoints)."""

    def strip(body):
        return [
            {
                "role": message["role"],
                "content": [
                    {k: v for k, v in block.items() if k != "cache_control"}
                    for block in message["content"]
                ],
            }
            for message in body["messages"]
        ]

    _, first = request_payload("anthropic", "claude", "system", tool_loop(2), TOOLS, 1024)
    _, second = request_payload("anthropic", "claude", "system", tool_loop(3), TOOLS, 1024)
    assert strip(second)[: len(strip(first))] == strip(first)


def test_plan_updates_append_to_the_tail_and_keep_the_system_prompt_stable(tmp_path):
    import asyncio
    from copy import deepcopy
    from types import SimpleNamespace
    from unittest.mock import AsyncMock

    from shiritaibot.agent import AgentRuntime
    from shiritaibot.agent.plan import update_plan
    from shiritaibot.auth import Permissions
    from shiritaibot.config import Settings
    from shiritaibot.core import Context, EventBus, Reply, Tool
    from shiritaibot.store import Store
    from shiritaibot.tools import ToolRegistry

    def call(key):
        return {"id": key, "type": "function", "function": {"name": "probe", "arguments": "{}"}}

    async def run():
        config = SimpleNamespace(value=Settings.model_validate({
            "policy": {"owner_default": {"mode": "agent"}},
            "memory": {"inject": False},
        }))
        store = Store(tmp_path, EventBus())
        await store.open()
        plans = iter([
            [{"id": "a", "title": "Alpha", "active_form": "Doing alpha", "status": "in_progress"}],
            None,
        ])

        async def probe(ctx, args):
            plan = next(plans)
            if plan:
                await update_plan(store, ctx, plan)
            return "done"

        registry = ToolRegistry(Permissions(config, store), store)
        registry.add(Tool("probe", "Probe", {"type": "object"}, probe, "safe"))
        requests = []
        replies = iter([Reply("", [call("one")]), Reply("", [call("two")]), Reply("Finished", [])])

        async def complete(route, system, messages, tools, **kwargs):
            requests.append((system, deepcopy(messages)))
            return next(replies)

        runtime = AgentRuntime(
            config, store, SimpleNamespace(complete=complete), registry, None, AsyncMock()
        )
        ctx = Context("web:owner", "owner", mode="agent", owner=True)
        try:
            await runtime.submit(ctx, "Do the work")
            async with asyncio.timeout(5):
                while True:
                    turns = await store.list("turn")
                    if len(requests) == 3 and turns and turns[0]["status"] == "completed":
                        break
                    await asyncio.sleep(0.005)
        finally:
            await runtime.close()
            await store.close()

        systems = {system for system, _ in requests}
        assert len(systems) == 1 and "Alpha" not in systems.pop()
        for (_, before), (_, after) in zip(requests, requests[1:]):
            assert after[: len(before)] == before
        # The plan appears once, right after the step that changed it.
        assert "Alpha" not in str(requests[0][1])
        assert requests[1][1][-1]["role"] == "user" and "Alpha" in requests[1][1][-1]["content"]
        # An unchanged plan is not injected again.
        assert str(requests[2][1]).count("Alpha") == 1

    asyncio.run(run())


def openai_client(base_url, extra_body=None, protocol="chat_completions"):
    from types import SimpleNamespace
    from unittest.mock import AsyncMock

    from shiritaibot.config import Settings
    from shiritaibot.llm import ProviderManager

    cfg = Settings.model_validate({
        "providers": [{"id": "provider", "protocol": protocol, "base_url": base_url}],
        "models": [{
            "id": "chat", "provider": "provider", "model": "example",
            "extra_body": extra_body or {},
        }],
        "routes": {"chat": ["chat"]},
    })
    client = ProviderManager(SimpleNamespace(value=cfg), AsyncMock(), AsyncMock())
    client.vault.resolve.return_value = ""
    return client


def test_openai_requests_carry_a_stable_hashed_prompt_cache_key():
    import asyncio
    from unittest.mock import AsyncMock

    import httpx

    async def bodies(client, scopes):
        reply = httpx.Response(200, json={"choices": [{"message": {"content": "OK"}}]})
        client._generate = AsyncMock(return_value=reply)
        result = []
        try:
            for scope in scopes:
                await client.complete(
                    "chat", "system", [{"role": "user", "content": "hi"}], [], scope=scope
                )
                result.append(client._generate.await_args.args[2])
        finally:
            await client.close()
        return result

    async def run():
        first, again, other = await bodies(
            openai_client("https://api.openai.com/v1"), ["private:qq:1", "private:qq:1", "web:owner"]
        )
        assert first["prompt_cache_key"] == again["prompt_cache_key"]
        assert first["prompt_cache_key"] != other["prompt_cache_key"]
        assert first["prompt_cache_key"].startswith("srtb:")
        assert "qq" not in first["prompt_cache_key"]

        (gateway,) = await bodies(openai_client("https://gateway.example.test/v1"), ["web:owner"])
        assert "prompt_cache_key" not in gateway

        (custom,) = await bodies(
            openai_client("https://api.openai.com/v1", {"prompt_cache_key": "mine"}), ["web:owner"]
        )
        assert custom["prompt_cache_key"] == "mine"

    asyncio.run(run())


def test_rejected_prompt_cache_key_is_dropped_and_retried():
    import asyncio

    import httpx

    async def run():
        client = openai_client("https://api.openai.com/v1")
        sent = []

        async def generate(_provider, _path, body, *_args, **_kwargs):
            sent.append(dict(body))
            if "prompt_cache_key" in body:
                request = httpx.Request("POST", "https://api.openai.com/v1/chat/completions")
                response = httpx.Response(
                    400, text='{"error":"Unknown parameter: prompt_cache_key"}', request=request
                )
                raise httpx.HTTPStatusError("bad", request=request, response=response)
            return httpx.Response(200, json={"choices": [{"message": {"content": "OK"}}]})

        client._generate = generate
        try:
            reply = await client.complete("chat", "", [{"role": "user", "content": "hi"}], [])
        finally:
            await client.close()
        assert reply.text == "OK"
        assert "prompt_cache_key" in sent[0] and "prompt_cache_key" not in sent[1]

    asyncio.run(run())


def test_short_term_and_emotion_blocks_are_not_repeated_while_visible(tmp_path):
    import asyncio
    from types import SimpleNamespace
    from unittest.mock import AsyncMock

    from shiritaibot.agent import AgentRuntime
    from shiritaibot.auth import Permissions
    from shiritaibot.config import Settings
    from shiritaibot.core import Context, EventBus, Reply
    from shiritaibot.store import Store
    from shiritaibot.tools import ToolRegistry

    async def run():
        config = SimpleNamespace(value=Settings.model_validate({
            "policy": {"owner_default": {"mode": "agent"}},
            "memory": {"inject": False},
        }))
        store = Store(tmp_path, EventBus())
        await store.open()
        registry = ToolRegistry(Permissions(config, store), store)
        rows = [{
            "id": "elsewhere", "session": "private:qq:9", "summary": "SUMMARY-ELSEWHERE",
            "created": "2026-12-01T10:00:00+00:00",
        }]

        async def recent(**_):
            return list(rows)

        short_term = SimpleNamespace(recent=recent, enqueue=AsyncMock())
        moods = iter([("<emotion>MOOD-A</emotion>", "a"), ("<emotion>MOOD-A</emotion>", "a"),
                      ("<emotion>MOOD-B</emotion>", "b")])

        async def context_entry(ctx, cfg):
            return next(moods)

        emotion = SimpleNamespace(
            context_entry=context_entry, observe=AsyncMock(), close=AsyncMock()
        )
        inputs = []

        async def complete(route, system, messages, tools, **kwargs):
            inputs.append(messages[-1]["content"])
            return Reply("ok", [])

        runtime = AgentRuntime(
            config, store, SimpleNamespace(complete=complete), registry, None, AsyncMock(),
            short_term=short_term, emotion=emotion,
        )
        ctx = Context("web:owner", "owner", mode="agent", owner=True)

        async def turn(text):
            count = len(inputs)
            await runtime.submit(ctx, text)
            async with asyncio.timeout(5):
                while True:
                    turns = await store.list("turn")
                    if len(inputs) > count and all(row.get("finished") for row in turns):
                        return
                    await asyncio.sleep(0.005)

        try:
            await turn("first")
            first_turn = (await store.list("turn"))[0]["id"]
            # The first turn's own summary is now available as well.
            rows.append({
                "id": first_turn, "session": "web:owner", "summary": "SUMMARY-OWN",
                "created": "2026-12-01T11:00:00+00:00",
            })
            await turn("second")
            await turn("third")
        finally:
            await runtime.close()
            await store.close()

        first, second, third = inputs
        assert "SUMMARY-ELSEWHERE" in first and "MOOD-A" in first
        # Already visible in the first turn's message, or the session's own visible turn.
        assert "SUMMARY-ELSEWHERE" not in second and "SUMMARY-OWN" not in second
        assert "MOOD-A" not in second
        assert "MOOD-B" in third

    asyncio.run(run())


def test_pruning_rewrites_history_in_batches_not_every_step():
    import asyncio
    from copy import deepcopy
    from types import SimpleNamespace
    from unittest.mock import AsyncMock

    from shiritaibot.agent.execution import TurnExecution
    from shiritaibot.config import Settings
    from shiritaibot.core import Reply

    async def run():
        cfg = Settings.model_validate({"policy": {"max_context_chars": 20000}})
        llm = SimpleNamespace(complete=AsyncMock(return_value=Reply("summary", [])))
        execution = TurnExecution(cfg, llm, "web:owner")
        history = [{"role": "user", "content": "go"}]
        rewritten = []

        async def checkpoint(*_):
            pass

        for step in range(40):
            call = {"id": str(step), "type": "function",
                    "function": {"name": "probe", "arguments": "{}"}}
            history += [
                {"role": "assistant", "content": "", "tool_calls": [call]},
                {"role": "tool", "tool_call_id": str(step), "content": "x" * 2400},
            ]
            before = deepcopy(history)
            compactions = execution.compactions
            await execution.reduce(history, 0, "", checkpoint)
            if history != before and execution.compactions == compactions:
                rewritten.append(step)
        assert rewritten
        # Every rewrite invalidates the cached prefix after it; the old one-step-at-a-time
        # pruning did so on each consecutive step once the history hovered at the trigger.
        assert all(b - a >= 3 for a, b in zip(rewritten, rewritten[1:])), rewritten
        assert all(len(m["content"]) == 2400 for m in history[-6:] if m["role"] == "tool")

    asyncio.run(run())


def test_short_term_summaries_skip_the_model_for_short_turns_and_clip_tool_output(tmp_path):
    import asyncio
    from types import SimpleNamespace
    from unittest.mock import AsyncMock

    from shiritaibot.config import Settings
    from shiritaibot.core import EventBus, Reply
    from shiritaibot.memory import ShortTermMemory
    from shiritaibot.store import Store

    async def run():
        store = Store(tmp_path, EventBus())
        await store.open()
        llm = SimpleNamespace(complete=AsyncMock(return_value=Reply("model summary", [])))
        memory = ShortTermMemory(store, llm, config=SimpleNamespace(value=Settings()))

        def row(turn, status="completed"):
            return {
                "id": turn, "session": "web:owner", "turn_status": status, "loop": "main",
                "memory_scope": "owner", "memory_profile": "default",
                "assistant_name": "Bot", "owner_name": "Owner",
            }

        try:
            await store.append("web:owner", "short", {
                "role": "user", "content": "What time is it?\n<context>long context</context>",
                "_original_content": "What time is it?",
            })
            await store.append("web:owner", "short", {"role": "assistant", "content": "3 pm."})
            await memory.compress(row("short"))
            llm.complete.assert_not_awaited()
            saved = await store.get("short_term", "short")
            first, second = saved["summary"].split("\n")
            assert first.startswith("Owner") and first.endswith("What time is it?")
            assert second.startswith("Bot") and second.endswith("3 pm.")

            call = {"id": "c", "type": "function", "function": {"name": "probe", "arguments": "{}"}}
            await store.append("web:owner", "tool", {"role": "user", "content": "Read it"})
            await store.append("web:owner", "tool", {
                "role": "assistant", "content": "", "tool_calls": [call],
            })
            await store.append("web:owner", "tool", {
                "role": "tool", "tool_call_id": "c", "content": "y" * 50000,
            })
            await store.append("web:owner", "tool", {"role": "assistant", "content": "Done"})
            await memory.compress(row("tool"))
            # One request: the 50k output is clipped instead of split into chunks.
            assert llm.complete.await_count == 1
            material = llm.complete.await_args.args[2][0]["content"]
            assert len(material) < 6000
            assert (await store.get("short_term", "tool"))["summary"] == "model summary"

            await store.append("web:owner", "failed", {"role": "user", "content": "Hi"})
            await memory.compress(row("failed", "failed"))
            assert llm.complete.await_count == 2
        finally:
            await store.close()

    asyncio.run(run())


def test_long_tool_results_become_artifacts_with_head_and_tail_preview(tmp_path):
    import asyncio
    import json
    from types import SimpleNamespace

    from shiritaibot.auth import Permissions
    from shiritaibot.config import Settings
    from shiritaibot.core import Context, EventBus, Tool
    from shiritaibot.store import Store
    from shiritaibot.tools import ToolRegistry

    async def run():
        config = SimpleNamespace(value=Settings.model_validate({
            "policy": {"owner_default": {"mode": "agent"}},
        }))
        store = Store(tmp_path, EventBus())
        await store.open()
        registry = ToolRegistry(Permissions(config, store), store)
        output = "START" + "x" * 20000 + "ERROR at the end"

        async def big(ctx, args):
            return output

        registry.add(Tool("big", "Big", {"type": "object"}, big, "safe"))
        registry.add(Tool("artifact_read", "Read", {"type": "object"}, big, "safe"))
        ctx = Context("web:owner", "owner", mode="agent", owner=True)
        try:
            result = await registry.execute(ctx, "big", "{}")
            value = json.loads(result)
            assert len(result) <= config.value.context.tool_inline_chars
            assert value["truncated"] and value["read_with"] == "artifact_read"
            assert value["preview"].startswith('"START') and value["preview"].endswith('end"')
            assert value["total_chars"] == len(output) + 2
            saved = await store.get("artifact", value["artifact"])
            assert json.loads(saved["content"]) == output

            config.value.context.tool_inline_chars = 30000
            assert json.loads(await registry.execute(ctx, "big", "{}")) == output
            config.value.context.tool_inline_chars = 8000
            # Paging through an artifact never creates another artifact.
            assert json.loads(await registry.execute(ctx, "artifact_read", "{}")) == output
        finally:
            await store.close()

    asyncio.run(run())


def test_text_router_is_skipped_for_obvious_work(tmp_path):
    import asyncio
    from types import SimpleNamespace
    from unittest.mock import AsyncMock

    from shiritaibot.agent import AgentRuntime
    from shiritaibot.auth import Permissions
    from shiritaibot.config import Settings
    from shiritaibot.core import Context, EventBus, Reply
    from shiritaibot.store import Store
    from shiritaibot.tools import ToolRegistry

    async def run():
        cfg = Settings.model_validate({
            "agent_split": True,
            "providers": [{"id": "p", "protocol": "chat_completions", "base_url": "https://x.test"}],
            "models": [{"id": "m", "provider": "p", "model": "m"}],
            "routes": {"agent": ["m"], "agent_chat": ["m"], "router": ["m"]},
        })
        config = SimpleNamespace(value=cfg)
        store = Store(tmp_path, EventBus())
        await store.open()
        llm = SimpleNamespace(
            decide=AsyncMock(return_value=None), complete=AsyncMock(return_value=Reply("chat"))
        )
        registry = ToolRegistry(Permissions(config, store), store)
        runtime = AgentRuntime(config, store, llm, registry, None, AsyncMock())
        ctx = Context("web:owner", "owner", mode="agent", owner=True)
        try:
            for text in ("看下 https://example.com/a", "~/proj/app.py 报错", "```\nx\n```"):
                assert await runtime.route(ctx, cfg, text) == "agent"
            llm.complete.assert_not_awaited()
            assert await runtime.route(ctx, cfg, "今天心情不错") == "agent_chat"
            llm.complete.assert_awaited_once()
        finally:
            await runtime.close()
            await store.close()

    asyncio.run(run())


def test_images_are_evicted_in_batches():
    from shiritaibot.llm.media import retained

    refs, oldest = [], []
    for index in range(12):
        refs.append(f"r{index}")
        kept = retained(refs, 4)
        assert 4 <= len(kept) <= 5 or len(refs) < 4
        assert f"r{index}" in kept
        oldest.append(min(kept, key=lambda ref: int(ref[1:])))
    # The oldest original image changes every second picture, not on every picture.
    changes = sum(a != b for a, b in zip(oldest, oldest[1:]))
    assert changes <= len(refs) // 2
    assert retained(refs, 0) == set()
    assert retained(["a", "b", "a"], 1) == {"a"}


@pytest.mark.parametrize("dialogue_only", [False, True])
def test_discarded_history_moves_in_batches(tmp_path, dialogue_only):
    import asyncio

    from shiritaibot.agent.context import ContextManager
    from shiritaibot.config import Settings
    from shiritaibot.core import EventBus
    from shiritaibot.store import Store

    async def run():
        cfg = Settings.model_validate({"context": {"strategy": "discard", "max_turns": 10,
                                                   "keep_recent_turns": 2}})
        store = Store(tmp_path, EventBus())
        await store.open()
        manager = ContextManager(store, None)
        firsts = []
        try:
            for index in range(30):
                incoming = {"role": "user", "content": f"message {index}"}
                history = await manager.prepare(
                    "web:owner", cfg, incoming, owner=True, current_turn=f"t{index}",
                    dialogue_only=dialogue_only,
                )
                assert len(history) // 2 + 1 <= cfg.context.max_turns
                if history:
                    firsts.append(history[0]["content"])
                await store.append("web:owner", f"t{index}", incoming)
                await store.append(
                    "web:owner", f"t{index}", {"role": "assistant", "content": f"reply {index}"}
                )
        finally:
            await store.close()
        moves = sum(a != b for a, b in zip(firsts, firsts[1:]))
        # Sliding by one turn moved the window start on all of the last ~20 turns.
        assert 2 <= moves <= 8, moves

    asyncio.run(run())
