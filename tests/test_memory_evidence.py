import asyncio
import json
from unittest.mock import AsyncMock

import pytest

from shiritaibot.core import Context, PublicError
from shiritaibot.i18n import t
from shiritaibot.memory import MemoryManager


def memory_with_messages(*messages):
    store = AsyncMock()
    store.query.return_value = [{"data": json.dumps(m)} for m in messages]
    return MemoryManager(store, None)


def test_proactive_evidence_hint_locates_verbatim_passage_in_long_json():
    course = "Straße  Seminar: Distributed Systems"
    event = json.dumps({"padding": " " * 400, "course": course}, ensure_ascii=False)
    memory = memory_with_messages(
        *({"role": "tool", "content": label} for label in ("one", "two", "three")),
        {"role": "user", "content": "augmented input", "_original_content": event},
        {"role": "tool", "content": json.dumps({"error": "STRASSE SEMINAR: moved earlier"})},
    )
    ctx = Context("background:proactive:event", "owner", background=True, turn="turn")
    with pytest.raises(PublicError) as failure:
        asyncio.run(memory.evidence(ctx, "STRASSE SEMINAR: starts earlier"))
    hint = str(failure.value)
    assert t("memory.longterm.evidenceNear") in hint
    assert f'"course": "{course}"' in hint
    assert '"padding"' not in hint
    assert '"error"' not in hint
    assert asyncio.run(memory.evidence(ctx, course)) == ("derived", "event:proactive:turn", course)


def test_evidence_hint_falls_back_to_opening_and_omits_error_only_results():
    context = Context("private:test", "owner", owner=True, turn="turn")
    source = "0123456789" * 30
    memory = memory_with_messages(
        {"role": "tool", "content": '{"error":"missing record"}'},
        {"role": "user", "content": source},
        {"role": "tool", "content": '{"error":null,"result":42}'},
    )
    with pytest.raises(PublicError) as failure:
        asyncio.run(memory.evidence(context, "ZZZ"))
    assert str(failure.value) == (
        t("memory.longterm.evidenceRule")
        + t("memory.longterm.evidenceSources", sources=source[:160] + ' / {"error":null,"result":42}')
    )
