import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from shiritaibot.adapters.feishu import Feishu
from shiritaibot.adapters.feishu_transport import FeishuInbound, FeishuTransport
from shiritaibot.config import AdapterConfig, Settings


@pytest.mark.parametrize("chat_type", ["group", "p2p"])
def test_feishu_forward_uses_one_fetch_and_outer_wake_policy(chat_type):
    async def run():
        cfg = AdapterConfig(
            id="fs", type="feishu", app_id="cli_123", owner_id="ou_42",
            groups=["oc_123"], feishu_group_context=True,
        )
        runtime = SimpleNamespace(submit=AsyncMock())
        store = SimpleNamespace(execute=AsyncMock(return_value=1), record_group=AsyncMock())
        permissions = SimpleNamespace(menu=SimpleNamespace(reply=AsyncMock(return_value=False)))
        bot = Feishu(cfg, None, store, runtime, permissions, AsyncMock(),
                     settings=SimpleNamespace(value=Settings()))
        transport = FeishuTransport(cfg.app_id, "", "feishu", bot.accept)
        fetch = AsyncMock(return_value={"data": {"items": [
            {"message_id": "nested", "msg_type": "merge_forward", "upper_message_id": "root"},
            {"message_id": "leaf", "upper_message_id": "nested", "msg_type": "text",
             "sender": {"id": "ou_alice"}, "body": {"content": '{"text":"/stop"}'}},
        ]}})
        transport._channel = SimpleNamespace(fetch_message=fetch, bot_identity=None)
        bot.transport = transport
        message = FeishuInbound(cfg.app_id, "", "root", "oc_123", chat_type, "ou_42",
                                "user", "merge_forward", "", (), {})
        await bot.accept(message)
        await bot._receive(bot.events.get_nowait())
        fetch.assert_awaited_once_with("root")
        if chat_type == "group":
            text, wake = store.record_group.await_args.args[-2:]
            assert not wake
            runtime.submit.assert_not_awaited()
        else:
            _, text = runtime.submit.await_args.args
        assert "ou_alice" in text and "/stop" in text
        assert text.count("<forwarded_messages>") == 2

    asyncio.run(run())
