"""Shared resource guards for sensitive files, data-home boundaries and shell commands."""

from __future__ import annotations

import os
import re
from pathlib import Path

# Framework-internal files under the data home that must never be exposed.
SENSITIVE_FILES = frozenset(
    {
        "config.toml",
        "master.key",
        "web.token",
        "state.sqlite3",
        "state.sqlite3-shm",
        "state.sqlite3-wal",
    }
)
# Framework-internal directories under the data home.
SENSITIVE_DIRS = frozenset({"logs", "memory-profiles"})

# Files and directories considered sensitive anywhere on the machine.
UNIVERSAL_SENSITIVE_FILES = SENSITIVE_FILES | frozenset({".credentials", ".env"})
UNIVERSAL_SENSITIVE_DIRS = frozenset({".git", ".ssh", ".aws", ".gnupg", ".kube"})
HOME_INTERNAL_DIRS = SENSITIVE_DIRS | frozenset({"profiles"})

# Workspace-relative protected path components (preserves strict workspace read/send policy).
WORKSPACE_PROTECTED_PARTS = UNIVERSAL_SENSITIVE_FILES | UNIVERSAL_SENSITIVE_DIRS | HOME_INTERNAL_DIRS

# Credential-bearing files/paths that must always require explicit one-shot approval in shell.
SENSITIVE_FILE = re.compile(
    r"config\.toml|master\.key|web\.token|\.credentials|state\.sqlite3"
    r"|memory-profiles[\\/]|profiles[\\/]|\.ssh[\\/]|\.aws[\\/]|\.gnupg[\\/]|\.kube[\\/]"
    r"|(?:^|[\s/'\"\\])\.env(?:\.[^\s/'\"\\]+)?(?=$|[\s'\"])",
    re.I,
)


def _path_parts(path: Path) -> tuple[str, ...]:
    """Return path components excluding the filesystem root/drive anchor."""
    parts = path.parts
    return parts[1:] if path.anchor and parts else parts


def _is_windows_unsafe(part: str) -> bool:
    if os.name != "nt":
        return False
    if ":" in part:
        return True
    isreserved = getattr(os.path, "isreserved", None)
    return bool(isreserved(part)) if isreserved is not None else Path(part).is_reserved()


def _part_sensitive(part: str, protected: frozenset[str]) -> bool:
    lowered = part.casefold()
    return (
        lowered in protected
        or lowered.startswith(".env.")
        or _is_windows_unsafe(part)
    )


def command_touches_sensitive(command: str) -> str:
    """Return a guard code when a shell command references protected credential/state files."""
    return "sensitive_file" if SENSITIVE_FILE.search(command) else ""


def is_sensitive_relative(relative: Path) -> str:
    """Check a path relative to a workspace root against all protected names and patterns."""
    if SENSITIVE_FILE.search(relative.as_posix() + "/"):
        return "sensitive_file"
    for part in _path_parts(relative):
        if _part_sensitive(part, WORKSPACE_PROTECTED_PARTS):
            return "sensitive_file"
    return ""


def is_sensitive_path(
    path: Path,
    *,
    home: Path | None = None,
    workspace: Path | None = None,
) -> str:
    """Check an absolute or unresolved path against universal and ShiritaiBot data-home guards.

    Any path inside ``home`` outside the current ``workspace`` is rejected so that framework
    state, credentials, logs, memory profiles and other sessions' workspaces stay isolated.
    """
    if workspace is not None:
        ws = workspace.resolve()
        try:
            rel_ws = path.relative_to(ws)
        except ValueError:
            rel_ws = None
        if rel_ws is not None and is_sensitive_relative(rel_ws):
            return "sensitive_file"
    if home is not None:
        resolved_home = home.resolve()
        try:
            rel_home = path.relative_to(resolved_home)
        except ValueError:
            rel_home = None
        if rel_home is not None:
            if workspace is None or not path.is_relative_to(workspace.resolve()):
                return "data_home"
    universal = UNIVERSAL_SENSITIVE_FILES | UNIVERSAL_SENSITIVE_DIRS
    for part in _path_parts(path):
        if _part_sensitive(part, universal):
            return "sensitive_file"
    return ""
