from types import SimpleNamespace

import pytest

from shiritaibot.config import Settings, SubagentConfig
from shiritaibot.core import PublicError
from shiritaibot.i18n import use_locale
from shiritaibot.subagent import SubagentManager


@pytest.mark.parametrize(
    ("name", "enabled_ids", "locale", "available"),
    [
        ("missing", ["codex", "claude"], "en", "(available: codex, claude)"),
        ("disabled", ["codex", "claude"], "zh-CN", "（可用实例：codex, claude）"),
        ("missing", [], "en", "(available: none)"),
        ("missing", [], "zh-CN", "（可用实例：无）"),
    ],
)
def test_instance_error_lists_enabled_subagents(tmp_path, name, enabled_ids, locale, available):
    settings = Settings(
        subagents=[
            SubagentConfig(id="disabled", enabled=False),
            *(SubagentConfig(id=instance_id) for instance_id in enabled_ids),
        ]
    )
    manager = SubagentManager(SimpleNamespace(value=settings), None, tmp_path, None)

    with pytest.raises(PublicError) as error:
        manager.instance(name)

    with use_locale(locale):
        message = str(error.value)
    assert name in message
    assert message.endswith(available)
