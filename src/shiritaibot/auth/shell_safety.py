"""Shell 命令轻量词法安全扫描与动作键规范化（0-token）。

用于判断某条 shell 命令是否属于结构简单的单一命令，并提取稳定的规则前缀
（例如 ``shell:pytest``、``shell:git:status``、``shell:uv:run:pytest``）。
任何复合语法、子命令替换、重定向、环境变量注入、解释器行内代码或高危包装器
都会被强制标记为 ``safe_for_rule_grant=False``，绝不允许命中前缀放行规则。
"""

from __future__ import annotations

import re
import shlex
from dataclasses import dataclass
from pathlib import PurePosixPath, PureWindowsPath

from shiritaibot.auth.guards import command_touches_sensitive

# 绝不允许进入规则/租约自动放行的包装器、解释器壳、提权命令或自带执行逃逸入口的二进制
UNSAFE_EXECUTABLES = frozenset(
    {
        ".",
        "add-content",
        "awk",
        "bash",
        "bun",
        "certutil",
        "chgrp",
        "chmod",
        "chown",
        "clc",
        "clear-content",
        "cmd",
        "copy-item",
        "cpi",
        "curl",
        "dash",
        "dd",
        "del",
        "deno",
        "doas",
        "env",
        "erase",
        "eval",
        "exec",
        "find",
        "fish",
        "gawk",
        "gdb",
        "icacls",
        "icm",
        "iex",
        "invoke-command",
        "invoke-expression",
        "invoke-restmethod",
        "invoke-webrequest",
        "irm",
        "iwr",
        "kill",
        "ksh",
        "lldb",
        "ln",
        "ltrace",
        "lua",
        "mawk",
        "mi",
        "mkfs",
        "move-item",
        "new-item",
        "nice",
        "nohup",
        "npx",
        "out-file",
        "perl",
        "php",
        "pkill",
        "powershell",
        "pwsh",
        "reboot",
        "remove-item",
        "rename-item",
        "ri",
        "rm",
        "rmdir",
        "rni",
        "ruby",
        "runas",
        "saps",
        "sed",
        "set-content",
        "sh",
        "shutdown",
        "source",
        "spps",
        "start",
        "start-process",
        "stdbuf",
        "stop-process",
        "strace",
        "su",
        "sudo",
        "taskkill",
        "timeout",
        "uvx",
        "wget",
        "xargs",
        "zsh",
    }
)

# 必须按 `可执行文件 + 子命令` 分粒度的 CLI 工具（禁止直接对裸工具名整工具规则放行）
SUBCOMMAND_TOOLS = frozenset(
    {
        "cargo",
        "docker",
        "gh",
        "git",
        "go",
        "kubectl",
        "npm",
        "pip",
        "pip3",
        "pnpm",
        "ruff",
        "uv",
        "yarn",
    }
)

# `uv run` 中不带参数值的纯布尔开关；遇到带值选项（如 `--with`、`--project`）一律回退人工审批
UV_RUN_BOOL_FLAGS = frozenset(
    {
        "--offline",
        "--frozen",
        "--locked",
        "--no-sync",
        "--no-dev",
        "--isolated",
        "-q",
        "--quiet",
        "-v",
        "--verbose",
    }
)

# 不允许通过 `-m` 或子命令规则放行的解释器，以及白名单允许的安全检查模块
INTERPRETER_TOOLS = frozenset({"py", "python", "python3", "node"})
SAFE_PYTHON_MODULES = frozenset({"mypy", "pyright", "pytest", "ruff", "unittest"})
UNSAFE_GIT_SUBCOMMANDS = frozenset({"alias", "config", "credential", "daemon", "filter-branch", "submodule"})
DANGEROUS_FLAG_FRAGMENTS = (
    "--exec-path",
    "--upload-pack",
    "--receive-pack",
    "--ext-diff",
    "--textconv",
    "core.sshcommand",
    "core.fsmonitor",
)

_ENV_ASSIGN = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*=.*")
_SAFE_TOKEN = re.compile(r"^[a-z0-9][a-z0-9_-]{0,31}$")
_SIMPLE_OP_CHARS = frozenset(";&|`<>(){}")


@dataclass(frozen=True, slots=True)
class ShellScanResult:
    """shell 命令词法扫描结果。"""

    action_key: str
    safe_for_rule_grant: bool
    label: str = ""


def _has_compound_syntax(command: str) -> bool:
    """单趟扫描引号/转义之外的复合控制符、重定向、子命令替换与多行语法。"""
    in_single = False
    in_double = False
    escaped = False
    n = len(command)
    for i, ch in enumerate(command):
        if ch in {"\n", "\r", "\x00"}:
            return True
        if escaped:
            escaped = False
            continue
        if in_single:
            if ch == "'":
                in_single = False
            continue
        if in_double:
            if ch == "\\":
                escaped = True
                continue
            if ch == '"':
                in_double = False
                continue
            # 双引号内仍会触发反引号及 $(...) / ${...} 展开
            if ch == "`":
                return True
            if ch == "$" and i + 1 < n and command[i + 1] in {"(", "{"}:
                return True
            continue
        if ch == "\\":
            escaped = True
            continue
        if ch == "'":
            in_single = True
            continue
        if ch == '"':
            in_double = True
            continue
        if ch in _SIMPLE_OP_CHARS:
            return True
        if ch == "$" and i + 1 < n and command[i + 1] in {"(", "{", "'", '"'}:
            return True
        if ch == "#" and (i == 0 or command[i - 1].isspace()):
            return True
    return in_single or in_double or escaped


def _extract_executable(raw_first: str) -> str:
    """从首个原始 token 提取去后缀的规范可执行文件名；可疑相对/转义写法返回空串。"""
    if not raw_first or any(q in raw_first for q in ("'", '"', "$")):
        return ""
    # 不允许靠 `./xxx` 或 `../xxx` 走相对脚本路径命中规则放行
    if raw_first.startswith((".", "~")) or ".." in raw_first.replace("\\", "/").split("/"):
        return ""
    name = PureWindowsPath(raw_first).name if "\\" in raw_first else PurePosixPath(raw_first).name
    lowered = name.casefold()
    for suffix in (".exe", ".cmd", ".bat", ".ps1"):
        if lowered.endswith(suffix):
            lowered = lowered[: -len(suffix)]
            break
    return lowered if _SAFE_TOKEN.fullmatch(lowered) else ""


def _first_raw_word(command: str) -> str:
    """读取未做反斜杠剥离的首个空白分隔词，防止 Windows 路径被 shlex 吃掉分隔符。"""
    stripped = command.lstrip()
    out: list[str] = []
    for ch in stripped:
        if ch.isspace():
            break
        out.append(ch)
    return "".join(out)


def scan_shell_command(command: str) -> ShellScanResult:
    """扫描 shell 命令并返回归一化 `action_key` 及规则免问资格。"""
    cmd = command.strip()
    if not cmd:
        return ShellScanResult("", False, "")
    if command_touches_sensitive(cmd):
        return ShellScanResult("shell:sensitive", False, "")
    if _has_compound_syntax(cmd):
        return ShellScanResult("shell:compound", False, "")

    raw_first = _first_raw_word(cmd)
    if _ENV_ASSIGN.match(raw_first):
        return ShellScanResult("shell:compound", False, "")

    try:
        tokens = shlex.split(cmd, posix=True)
    except ValueError:
        return ShellScanResult("shell:compound", False, "")
    if not tokens:
        return ShellScanResult("", False, "")

    exe = _extract_executable(raw_first)
    if not exe or exe in UNSAFE_EXECUTABLES:
        return ShellScanResult(f"shell:{exe}" if exe else "shell:compound", False, "")

    lowered_args = [tok.casefold() for tok in tokens[1:]]
    if any(any(frag in arg for frag in DANGEROUS_FLAG_FRAGMENTS) for arg in lowered_args):
        return ShellScanResult(f"shell:{exe}", False, "")

    # 解释器仅允许白名单检查模块（如 python -m pytest），禁止任意脚本或 -c/-e 内联代码
    if exe in INTERPRETER_TOOLS:
        if (
            exe in {"py", "python", "python3"}
            and len(tokens) >= 3
            and tokens[1] == "-m"
            and _SAFE_TOKEN.fullmatch(tokens[2].casefold())
            and tokens[2].casefold() in SAFE_PYTHON_MODULES
        ):
            mod = tokens[2].casefold()
            return ShellScanResult(f"shell:python:{mod}", True, f"python -m {mod}")
        return ShellScanResult(f"shell:{exe}", False, "")

    # 子命令 CLI 按具体子命令拆分规则粒度
    if exe in SUBCOMMAND_TOOLS:
        if len(tokens) < 2 or tokens[1].startswith("-"):
            return ShellScanResult(f"shell:{exe}", False, "")
        sub = tokens[1].casefold()
        if not _SAFE_TOKEN.fullmatch(sub):
            return ShellScanResult(f"shell:{exe}", False, "")
        if exe == "git" and sub in UNSAFE_GIT_SUBCOMMANDS:
            return ShellScanResult(f"shell:git:{sub}", False, "")
        if exe == "uv" and sub == "run":
            target_tok = ""
            for idx in range(2, len(tokens)):
                tok = tokens[idx]
                if tok in UV_RUN_BOOL_FLAGS:
                    continue
                if tok == "--":
                    target_tok = tokens[idx + 1] if idx + 1 < len(tokens) else ""
                    break
                if tok.startswith("-"):
                    # 防止 `--with pytest bash ...` 类带值选项把参数值伪装成目标命令
                    return ShellScanResult("shell:uv:run", False, "")
                target_tok = tok
                break
            target_exe = _extract_executable(target_tok)
            if not target_exe or target_exe in UNSAFE_EXECUTABLES or target_exe in INTERPRETER_TOOLS:
                return ShellScanResult("shell:uv:run", False, "")
            return ShellScanResult(f"shell:uv:run:{target_exe}", True, f"uv run {target_exe}")
        if exe in {"npm", "pnpm", "yarn"} and sub == "run":
            if len(tokens) < 3 or tokens[2].startswith("-"):
                return ShellScanResult(f"shell:{exe}:run", False, "")
            script = tokens[2].casefold()
            if not _SAFE_TOKEN.fullmatch(script):
                return ShellScanResult(f"shell:{exe}:run", False, "")
            return ShellScanResult(f"shell:{exe}:run:{script}", True, f"{exe} run {script}")
        return ShellScanResult(f"shell:{exe}:{sub}", True, f"{exe} {sub}")

    return ShellScanResult(f"shell:{exe}", True, exe)


def action_prefix_matches(action_key: str, prefix: str) -> bool:
    """按冒号分段精确或前缀匹配 `action_key`，避免 `git:s` 误命中 `git:status`。"""
    if not action_key or not prefix:
        return False
    return action_key == prefix or action_key.startswith(prefix + ":")
