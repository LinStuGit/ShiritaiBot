import asyncio
from pathlib import Path
from types import SimpleNamespace

import shiritaibot.subagent as subagent
from shiritaibot.subagent import SubagentManager


def _run(monkeypatch, exit_code: int, stderr: str) -> dict:
    async def fake_run_process(*args, **kwargs):
        return {"stdout": "partial output", "stderr": stderr, "exit_code": exit_code, "truncated": False}

    monkeypatch.setattr(subagent, "run_process", fake_run_process)
    monkeypatch.setattr(subagent, "command_for", lambda *args: ["cli"])
    manager = SimpleNamespace(child_env=lambda config: None, notes=lambda: "")
    row: dict = {}
    config = SimpleNamespace(kind="generic", id="cli")
    asyncio.run(SubagentManager.run_cli(manager, row, config, Path("."), "task", None))
    return row


def test_failed_cli_run_keeps_stderr_tail(monkeypatch):
    stderr = "x" * 5000 + "\nFatal: auth token expired\n"
    row = _run(monkeypatch, 2, stderr)
    assert row["status"] == "failed"
    assert row["result"].startswith("partial output")
    assert "Fatal: auth token expired" in row["result"]
    # Only the tail is kept.
    assert "x" * 2000 not in row["result"]


def test_successful_cli_run_omits_stderr(monkeypatch):
    row = _run(monkeypatch, 0, "warning: noisy diagnostics\n")
    assert row["status"] == "completed"
    assert row["result"] == "partial output"
    assert "noisy diagnostics" not in row["result"]


def test_failed_cli_run_with_blank_stderr_adds_nothing(monkeypatch):
    row = _run(monkeypatch, 1, "  \n")
    assert row["status"] == "failed"
    assert row["result"] == "partial output"
