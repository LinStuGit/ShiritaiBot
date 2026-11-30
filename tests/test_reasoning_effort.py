import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock

import httpx
import pytest

from shiritaibot.config import Settings
from shiritaibot.llm import ProviderManager


@pytest.mark.parametrize(
    ("protocol", "base_url", "extra_body", "expected"),
    [
        (
            "chat_completions",
            "https://provider.example.test",
            {"reasoning_effort": "high"},
            {"reasoning_effort": "low"},
        ),
        (
            "chat_completions",
            "https://openrouter.ai/api/v1",
            {"reasoning": {"effort": "high", "exclude": False}},
            {"reasoning": {"effort": "low", "exclude": False}},
        ),
        (
            "responses",
            "https://provider.example.test",
            {"reasoning": {"effort": "high", "summary": "auto"}},
            {"reasoning": {"effort": "low", "summary": "auto"}},
        ),
        (
            "openai_subscription",
            "https://api.openai.com/v1",
            {},
            {"reasoning": {"effort": "low"}},
        ),
        (
            "anthropic",
            "https://provider.example.test",
            {"thinking": {"type": "adaptive"}},
            {"output_config": {"effort": "low"}, "thinking": {"type": "adaptive"}},
        ),
        (
            "gemini",
            "https://provider.example.test",
            {
                "generationConfig": {
                    "thinkingConfig": {"thinkingBudget": 1024, "includeThoughts": True}
                }
            },
            {
                "generationConfig": {
                    "maxOutputTokens": 4096,
                    "thinkingConfig": {"thinkingLevel": "low", "includeThoughts": True},
                },
            },
        ),
    ],
)
def test_model_reasoning_effort_in_completion(protocol, base_url, extra_body, expected):
    async def run():
        cfg = Settings.model_validate(
            {
                "providers": [{"id": "provider", "protocol": protocol, "base_url": base_url}],
                "models": [
                    {
                        "id": "chat",
                        "provider": "provider",
                        "model": "example",
                        "extra_body": extra_body,
                    }
                ],
                "routes": {"chat": ["chat"]},
            }
        )
        client = ProviderManager(SimpleNamespace(value=cfg), AsyncMock(), AsyncMock())
        client.vault.resolve.return_value = ""
        client.subscriptions.access_token = AsyncMock(return_value="test")
        reply = {"choices": [{"message": {"content": "OK"}}]}
        if protocol in {"responses", "openai_subscription"}:
            reply = {"output": [{"type": "message", "content": [{"text": "OK"}]}]}
        elif protocol == "anthropic":
            reply = {"content": [{"type": "text", "text": "OK"}]}
        elif protocol == "gemini":
            reply = {"candidates": [{"content": {"parts": [{"text": "OK"}]}}]}
        client._generate = AsyncMock(return_value=httpx.Response(200, json=reply))

        async def request():
            answer = await client.complete("chat", "", [{"role": "user", "content": "test"}], [])
            assert answer.text == "OK"
            return client._generate.await_args.args[2]

        try:
            model = cfg.models[0]
            original = await request()
            for key, value in extra_body.items():
                if protocol == "gemini":
                    assert original[key]["thinkingConfig"] == value["thinkingConfig"]
                else:
                    assert original[key] == value
            cfg.models[0] = type(model).model_validate(
                {**model.model_dump(), "reasoning_effort": " low "}
            )
            configured = await request()
            assert {key: configured[key] for key in expected} == expected
            assert cfg.models[0].extra_body == extra_body
        finally:
            await client.close()

    asyncio.run(run())
