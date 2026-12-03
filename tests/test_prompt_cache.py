"""Prompt-cache friendly request construction."""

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
