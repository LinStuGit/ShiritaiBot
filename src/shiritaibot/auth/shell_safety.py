"""Shell 命令轻量词法安全扫描、高危破坏检测与动作键规范化（0-token）。

职责拆分为两层：
1. ``detect_destructive_command``：按 Codex 思路识别不可逆破坏、Git 强推/硬重置、提权与下载直执行，
   解析失败或超深度包装时按危险处理（fail-closed）；
2. 规则免问白名单（``safe_for_rule_grant``）：仅对结构单纯且不含写入/执行开关的常见开发/只读/子命令工具
   开放按前缀记忆，同时始终保留命令真实 ``action_key``，确保显式 ``deny`` 规则永不失效。
"""

from __future__ import annotations

import re
import shlex
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import PurePosixPath, PureWindowsPath

from shiritaibot.auth.guards import command_touches_sensitive

# 必须按 `可执行文件 + 子命令` 分粒度的 CLI 工具（禁止对裸工具名整工具规则放行）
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

# 仅白名单内的开发/构建与常见只读命令允许在需审批模式下记成前缀免问规则；
# 其余包装器（bash/env/xargs/timeout/awk/sed/PowerShell 别名等）默认 False。
SAFE_DEV_EXECUTABLES = frozenset(
    {
        "black",
        "cmake",
        "ctest",
        "dotnet",
        "eslint",
        "flake8",
        "gradle",
        "isort",
        "jest",
        "make",
        "mvn",
        "mypy",
        "ninja",
        "prettier",
        "pyright",
        "pytest",
        "tsc",
        "vitest",
    }
)

SAFE_READONLY_EXECUTABLES = frozenset(
    {
        "cat",
        "diff",
        "dir",
        "echo",
        "fd",
        "file",
        "grep",
        "head",
        "ls",
        "pwd",
        "rg",
        "stat",
        "tail",
        "tree",
        "wc",
        "where",
        "which",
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

# 解释器仅允许 `python -m <安全检查模块>`，禁止任意脚本或内联代码进入免问白名单
INTERPRETER_TOOLS = frozenset({"py", "python", "python3", "node"})
SAFE_PYTHON_MODULES = frozenset({"mypy", "pyright", "pytest", "ruff", "unittest"})
UNSAFE_GIT_SUBCOMMANDS = frozenset({"alias", "config", "credential", "daemon", "filter-branch", "submodule"})
# 子命令里会执行命令行给出的程序的开关或二级子命令（含 `=` 取值形式）：不进入前缀免问
UNSAFE_GIT_SUBCOMMAND_ARGS: dict[str, tuple[str, ...]] = {
    "rebase": ("-x", "--exec"),
    "bisect": ("run",),
    "difftool": ("-x", "--extcmd", "-t", "--tool"),
    "mergetool": ("-t", "--tool"),
}
# 会让命令外挂执行任意程序或注入 Git 配置的开关片段，对所有命令按子串匹配，禁止命中前缀放行规则
DANGEROUS_FLAG_FRAGMENTS = (
    "--exec-path",
    "--upload-pack",
    "--receive-pack",
    "--exec-batch",
    "--exec",
    "core.sshcommand",
    "core.fsmonitor",
)
# 会让特定命令写文件或外挂执行程序的开关，按命令名限定，避免把 pytest -x、grep -o、
# git log --pretty 这类日常开关一并拒绝；匹配整个开关或它的 `=` 取值形式
DANGEROUS_FLAG_PREFIXES: dict[str, tuple[str, ...]] = {
    "git": ("--output", "--ext-diff", "--textconv", "--open-files-in-pager"),
    "rg": ("--pre", "--hostname-bin"),
}
# 短开关：命令名到匹配该开关（含紧贴的取值）的正则
DANGEROUS_SHORT_FLAGS: dict[str, tuple[re.Pattern[str], ...]] = {
    "git": (re.compile(r"^-[^-]*O"),),  # git grep -O<程序>：短开关可紧贴要执行的程序名
    "fd": (re.compile(r"^-[xX]"),),  # -x / -X 及紧贴的命令，如 -Xrm
    "tree": (re.compile(r"^-o"),),  # -o 及紧贴的输出文件名
}

# 高危破坏性检测用常量
_DOWNLOAD_TOOLS = frozenset({"curl", "wget", "iwr", "irm", "invoke-webrequest", "invoke-restmethod"})
_PIPE_EXEC_TARGETS = frozenset(
    {
        "sh",
        "bash",
        "zsh",
        "dash",
        "ksh",
        "fish",
        "pwsh",
        "powershell",
        "python",
        "python3",
        "py",
        "node",
        "iex",
        "invoke-expression",
        "perl",
        "ruby",
        "php",
        "lua",
        "deno",
        "bun",
    }
)
_SHELL_WRAPPERS = frozenset({"sh", "bash", "zsh", "dash", "ksh", "fish", "pwsh", "powershell", "cmd"})
# 这些开关之后的参数是内联脚本
_SHELL_INLINE_SWITCHES = ("-c", "-lc", "-command", "/c", "//c", "/k", "//k")
# 只有重定向的 `exec > out.txt`：重定向符号本身不是命令
_REDIRECT_TOKEN = re.compile(r"^(?:\d*[<>]&?|&)\d*$")
_PRIVILEGE_OR_SYSTEM = frozenset(
    {
        "sudo",
        "su",
        "doas",
        "pkexec",
        "runas",
        "shutdown",
        "reboot",
        "poweroff",
        "halt",
        "stop-computer",
        "restart-computer",
    }
)
_ENV_OR_PREFIX_WRAPPERS = frozenset({"command", "env", "nice", "nohup", "stdbuf"})
# `time` / `exec` / `busybox` 这类不带取值的包装器：跳过它及其开关后就是真正的命令
_SIMPLE_WRAPPERS = frozenset({"time", "exec", "busybox"})
# 自带一套选项语法、无法逐个建模的包装器：命令名到它固定子命令前缀的可选集合
_OPTIONED_WRAPPERS: dict[str, tuple[tuple[str, ...], ...]] = {
    "uv": (("run",), ("tool", "run")),
    "watch": ((),),
    "start": ((),),
    "start-process": ((),),
    "saps": ((),),
}
_FLOW_KEYWORDS = frozenset({"if", "then", "elif", "else", "fi", "do", "done"})
# 取反与逻辑运算符（bash 的 !、PowerShell 的 -not/-and/-or）本身不是命令
_OPERATOR_WORDS = frozenset({"!", "-not", "-and", "-or"})
# bash 的测试内建：`[ … ]` 与 `[[ … ]]` 整段只是条件表达式
_TEST_BUILTINS = frozenset({"[", "[["})
# 解析失败与包装过深的原因码：命令未必破坏性，只是无法可靠归类
UNPARSED_GUARDS = frozenset({"destructive:obfuscated_command", "destructive:nested_wrapper"})
_XARGS_VALUE_FLAGS = frozenset({"-n", "-p", "-P", "-i", "-I", "-l", "-L", "-d", "-s", "-e", "-E", "-a"})
_XARGS_LONG_VALUE_PREFIXES = ("--max-args", "--max-procs", "--replace", "--delimiter", "--arg-file", "--eof", "--max-lines")
# 被 `find -exec`、`fd -x` 等按匹配结果反复调用时等同批量删除的命令
_DELETE_EXES = frozenset({"rm", "rmdir", "rd", "ri", "del", "erase", "remove-item", "shred"})
_AWK = frozenset({"awk", "gawk", "mawk"})
_AWK_SYSTEM = re.compile(r"""\bsystem\s*\(\s*(?:"([^"]*)"|'([^']*)')""")

_ENV_ASSIGN = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*=.*")
_SAFE_TOKEN = re.compile(r"^[a-z0-9][a-z0-9_-]{0,31}$")
# 可执行文件名额外允许 `.`，以识别 python3.13、build.sh 这类带版本号或扩展名的名字
_EXE_TOKEN = re.compile(r"^[a-z0-9][a-z0-9_.-]{0,31}$")
# `$((…))` 里的纯算式；带括号或命令替换的写法不在此列
_ARITHMETIC = re.compile(r"[\w\s+\-*/%<>=!&|^~?:,.\[\]]+")
_SIMPLE_OP_CHARS = frozenset(";&|`<>(){}")
_SHORT_RF = re.compile(r"^-[A-Za-z]*[rRf][A-Za-z]*$")
_SHORT_FD = re.compile(r"^-[A-Za-z]*[fFd][A-Za-z]*$")
_SHORT_F = re.compile(r"^-[A-Za-z]*f[A-Za-z]*$")
_SHORT_UPPER_R = re.compile(r"^-[A-Za-z]*R[A-Za-z]*$")


def _abbreviation(word: str) -> str:
    """返回匹配该单词任意前缀缩写的正则片段（PowerShell 参数名可缩写到任意长度）。"""
    return word[0] + "".join(f"(?:{ch}" for ch in word[1:]) + ")?" * (len(word) - 1)


# PowerShell 参数名可以缩写：-r/-rec/-recurse 与 -f/-fo/-force 都算
_PS_RM_FLAG = re.compile("^-(?:" + _abbreviation("recurse") + "|" + _abbreviation("force") + ")$")
# -e/-en/-enc/…/-EncodedCommand 的任意缩写
_PS_ENCODED = re.compile("-" + _abbreviation("encodedcommand"))
# Start-Process 用 -ArgumentList 传整段参数：-a/-ar/…/-ArgumentList
_ARGUMENT_LIST = re.compile("-" + _abbreviation("argumentlist"))
_WIN_FORMAT_ARG = re.compile(r"^(?:[a-z]:|/(?:fs:|q|v:|x|p:|u))")
_ICACLS_MUTATE = re.compile(r"^/(?:grant|deny|remove|reset|inheritance|setowner|restore)")
_MAX_WRAPPER_DEPTH = 8


@dataclass(frozen=True, slots=True)
class ShellScanResult:
    """shell 命令词法扫描结果。"""

    action_key: str
    safe_for_rule_grant: bool
    label: str = ""
    destructive_guard: str = ""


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


def _extract_executable(raw_first: str, *, allow_relative: bool = False) -> str:
    """从首个原始 token 提取去后缀的规范可执行文件名。"""
    if not raw_first or any(q in raw_first for q in ("'", '"', "$", "`")):
        return ""
    # 规则免问禁止 `./xxx` 或 `../xxx` 相对路径；破坏性检测允许提取末段文件名
    if not allow_relative and (
        raw_first.startswith((".", "~")) or ".." in raw_first.replace("\\", "/").split("/")
    ):
        return ""
    name = PureWindowsPath(raw_first).name if "\\" in raw_first else PurePosixPath(raw_first).name
    lowered = name.casefold()
    for suffix in (".exe", ".cmd", ".bat", ".ps1"):
        if lowered.endswith(suffix):
            lowered = lowered[: -len(suffix)]
            break
    # Windows 会忽略文件名结尾的点，`rm.` 这类写法无法可靠归类，按可疑处理
    if lowered.endswith("."):
        return ""
    if _EXE_TOKEN.fullmatch(lowered) or lowered.startswith("mkfs."):
        return lowered
    return ""


def _has_unsafe_flag(exe: str, args: list[str]) -> bool:
    """判断参数里是否含有会让命令写文件、外挂执行程序或注入配置的开关。"""
    lowered = [arg.casefold() for arg in args]
    if any(frag in arg for frag in DANGEROUS_FLAG_FRAGMENTS for arg in lowered):
        return True
    if any(
        arg == prefix or arg.startswith(prefix + "=")
        for prefix in DANGEROUS_FLAG_PREFIXES.get(exe, ())
        for arg in lowered
        if arg.startswith("-")
    ):
        return True
    # 短开关区分大小写：git 的 -O 是 `--open-files-in-pager`，-o 才是别的含义
    return any(
        pattern.match(arg) for pattern in DANGEROUS_SHORT_FLAGS.get(exe, ()) for arg in args
    )


def _first_raw_word(command: str) -> str:
    """读取未做反斜杠剥离的首个空白分隔词，防止 Windows 路径被 shlex 吃掉分隔符。"""
    stripped = command.lstrip()
    out: list[str] = []
    for ch in stripped:
        if ch.isspace():
            break
        out.append(ch)
    return "".join(out)


def _span_parens(command: str, start: int) -> int:
    """从 `(` 起扫描到配对 `)` 结束位置（尊重引号与转义），返回闭括号后索引。"""
    depth = 1
    j = start + 1
    n = len(command)
    in_single = False
    in_double = False
    escaped = False
    while j < n and depth > 0:
        c = command[j]
        if escaped:
            escaped = False
        elif in_single:
            if c == "'":
                in_single = False
        elif in_double:
            if c == "\\":
                escaped = True
            elif c == '"':
                in_double = False
        elif c == "\\":
            escaped = True
        elif c == "'":
            in_single = True
        elif c == '"':
            in_double = True
        elif c == "(":
            depth += 1
        elif c == ")":
            depth -= 1
        j += 1
    return j


def _split_top_level_segments(command: str) -> list[tuple[str, str]]:
    """按未加引号的 ``&&``/``||``/``;``/``|``/换行及块分隔符拆分命令段。"""
    segments: list[tuple[str, str]] = []
    buf: list[str] = []
    sep_before = ""
    in_single = False
    in_double = False
    escaped = False
    i = 0
    n = len(command)

    def flush(next_sep: str) -> None:
        nonlocal sep_before
        seg = "".join(buf).strip()
        buf.clear()
        if seg:
            segments.append((sep_before, seg))
        sep_before = next_sep

    while i < n:
        ch = command[i]
        if escaped:
            buf.append(ch)
            escaped = False
            i += 1
            continue
        if in_single:
            buf.append(ch)
            if ch == "'":
                in_single = False
            i += 1
            continue
        if in_double:
            buf.append(ch)
            if ch == "\\":
                escaped = True
            elif ch == '"':
                in_double = False
            i += 1
            continue
        if ch == "\\":
            buf.append(ch)
            escaped = True
            i += 1
            continue
        if ch == "'":
            in_single = True
            buf.append(ch)
            i += 1
            continue
        if ch == '"':
            in_double = True
            buf.append(ch)
            i += 1
            continue
        # 保留完整 `$(...)` / `<(...)` / `>(...)` / 反引号 span 作为当前段参数
        if (ch in {"$", "<", ">"} and i + 1 < n and command[i + 1] == "("):
            end = _span_parens(command, i + 1)
            buf.append(command[i:end])
            i = end
            continue
        if ch == "`":
            end = i + 1
            while end < n:
                if command[end] == "\\" and end + 1 < n:
                    end += 2
                    continue
                if command[end] == "`":
                    end += 1
                    break
                end += 1
            buf.append(command[i:end])
            i = end
            continue
        if ch in {"\n", "\r", ";"}:
            flush(";")
            i += 1
            continue
        if ch == "&" and i + 1 < n and command[i + 1] == "&":
            flush("&&")
            i += 2
            continue
        if ch == "|" and i + 1 < n and command[i + 1] == "|":
            flush("||")
            i += 2
            continue
        if ch in {"|", "&"}:
            nxt = command[i + 1 : i + 2]
            if ch == "&" and (nxt == ">" or (i and command[i - 1] in {"<", ">"})):
                # `&>` 重定向，以及 `2>&1` 这类描述符复制里的 &，都不是分隔符
                buf.append(ch)
                i += 1
                continue
            # `|&` 与 `|` 一样把输出送给下一条命令；单独的 `&`（后台执行）同样是命令分隔符
            flush("|" if ch == "|" else "&")
            i += 2 if nxt == "&" else 1
            continue
        if ch in {"(", ")"}:
            flush(";")
            i += 1
            continue
        if ch == "{" and not any(c for c in buf if not c.isspace()) and (
            i + 1 >= n or command[i + 1].isspace()
        ):
            flush(";")
            i += 1
            continue
        if ch == "}" and (not any(c for c in buf if not c.isspace()) or command[i - 1].isspace()):
            flush(";")
            i += 1
            continue
        buf.append(ch)
        i += 1
    flush("")
    return segments


def _extract_subshells(command: str) -> list[str]:
    """提取未加单引号的 ``$(...)``、``<(...)``、``>(...)`` 与反引号子命令内容。"""
    subs: list[str] = []
    in_single = False
    in_double = False
    escaped = False
    i = 0
    n = len(command)
    while i < n:
        ch = command[i]
        if escaped:
            escaped = False
            i += 1
            continue
        if in_single:
            if ch == "'":
                in_single = False
            i += 1
            continue
        if ch == "\\":
            escaped = True
            i += 1
            continue
        if ch == '"':
            in_double = not in_double
            i += 1
            continue
        if ch == "'" and not in_double:
            in_single = True
            i += 1
            continue
        if ch == "`":
            end = i + 1
            while end < n:
                if command[end] == "\\" and end + 1 < n:
                    end += 2
                    continue
                if command[end] == "`":
                    break
                end += 1
            inner = command[i + 1 : end].strip()
            if inner:
                subs.append(inner)
            i = end + 1
            continue
        if ch == "$" and command[i + 1 : i + 3] == "((":
            # `$((…))` 是算术展开：纯算式不执行命令；带括号或替换的写法 bash 会当成命令替换
            end = _span_parens(command, i + 1)
            inner = command[i + 3 : end - 2]
            if not _ARITHMETIC.fullmatch(inner):
                subs.append(inner)
            i = end
            continue
        if (ch == "$" and i + 1 < n and command[i + 1] == "(") or (
            not in_double and ch in {"<", ">"} and i + 1 < n and command[i + 1] == "("
        ):
            end = _span_parens(command, i + 1)
            closed = end <= n and command[end - 1] == ")"
            inner = command[i + 2 : end - 1 if closed else end].strip()
            if inner:
                subs.append(inner)
            i = end
            continue
        i += 1
    return subs


def _strip_wrapped_path_quotes(raw_word: str) -> str:
    """仅当词首尾成对引号包裹显式路径（含 `/` 或 `\\`）时剥除引号，否则视为可疑混淆。"""
    if len(raw_word) >= 2 and raw_word[0] == raw_word[-1] and raw_word[0] in {'"', "'"}:
        inner = raw_word[1:-1]
        if ("/" in inner or "\\" in inner) and not any(q in inner for q in ('"', "'", "$", "`")):
            return inner
    return raw_word


def _raw_shell_words(segment: str) -> list[str]:
    """按未加引号的空白拆分原始词（保留引号与转义符），保证与 shlex.split 词序对齐。"""
    words: list[str] = []
    buf: list[str] = []
    in_single = False
    in_double = False
    escaped = False
    for ch in segment:
        if escaped:
            buf.append(ch)
            escaped = False
            continue
        if in_single:
            buf.append(ch)
            if ch == "'":
                in_single = False
            continue
        if in_double:
            buf.append(ch)
            if ch == "\\":
                escaped = True
            elif ch == '"':
                in_double = False
            continue
        if ch == "\\":
            buf.append(ch)
            escaped = True
            continue
        if ch == "'":
            in_single = True
            buf.append(ch)
            continue
        if ch == '"':
            in_double = True
            buf.append(ch)
            continue
        if ch.isspace():
            if buf:
                words.append("".join(buf))
                buf.clear()
            continue
        buf.append(ch)
    if buf:
        words.append("".join(buf))
    return words


def _command_word(raw_word: str, token: str) -> str:
    """从原始词解析命令名；带引号（成对包裹的路径除外）、变量或替换的写法返回空串。"""
    normalized = _strip_wrapped_path_quotes(raw_word)
    if any(c in normalized for c in ('"', "'", "$", "`")):
        return ""
    return _extract_executable(normalized, allow_relative=True)


def _wrapper_candidates(
    tokens: list[str], start: int, *, assignments: bool = False
) -> tuple[int, list[int]]:
    """跳过自带选项的包装器的选项区，返回 (首个非选项词下标, 可能是真正命令的词下标)。

    无法确定某个选项是否带值，所以不带 `=` 的选项后的第一个词、首个非选项词及其后一个词
    都算候选；没有这类选项时只看首个非选项词，避免把 `time echo "done"` 的参数当成命令。
    候选交给调用方逐个判定。``assignments`` 为真时，选项区里的环境变量赋值与重定向同样跳过。
    """
    candidates: set[int] = set()
    optioned = False
    i = start
    while i < len(tokens):
        tok = tokens[i]
        if tok.startswith("-") and len(tok) > 1:
            if tok != "--" and "=" not in tok:
                candidates.add(i + 1)
                optioned = True
            i += 1
            if tok == "--":
                break
            continue
        if assignments and (_ENV_ASSIGN.match(tok) or _REDIRECT_TOKEN.fullmatch(tok)):
            i += 1
            continue
        break
    first = i
    candidates.update({first, first + 1} if optioned else {first})
    return first, sorted(c for c in candidates if c < len(tokens))


def _option_value_commands(
    tokens: list[str], first: int, candidates: list[int], word_at: Callable[[int], str]
) -> list[tuple[str, list[str]]] | None:
    """列出包装器选项取值之后、可能是真正命令的词；无法解析时返回 None（按解析失败处理）。"""
    extra: list[tuple[str, list[str]]] = []
    for c in candidates:
        # 取值位置上的词与开关都跳过；取值之后若还有词，它可能才是真正的命令
        if c <= first or tokens[c].startswith("-"):
            continue
        if not (name := word_at(c)):
            return None
        extra.append((name, tokens[c + 1 :]))
    return extra


def _inline_scripts(args: list[str]) -> list[str]:
    """取出 `bash -c`、`powershell -Command`、`cmd /c`、`Start-Process -ArgumentList` 等开关之后的内联脚本（至多一段）。

    开关后的剩余参数拼成一段，覆盖未加引号的 `cmd /c rd /s /q`；开关与脚本写在同一个词里
    （如 `-ArgumentList '/c rd /s'`）时取这个词去掉开关后的部分。脚本开头的开关属于已知的目标
    命令（`-ArgumentList '/c rd …'` 里的 `/c` 是 cmd 的），一并去掉。
    """
    lowered = [a.casefold() for a in args]
    for i, a in enumerate(lowered):
        if a in _SHELL_INLINE_SWITCHES or _ARGUMENT_LIST.fullmatch(a):
            inline = " ".join(args[i + 1 :])
        else:
            attached = next((s for s in _SHELL_INLINE_SWITCHES if a.startswith(s + " ")), "")
            if not attached:
                continue
            inline = args[i][len(attached) + 1 :]
        head, _, rest = inline.strip().partition(" ")
        if head.casefold() in _SHELL_INLINE_SWITCHES:
            inline = rest
        if inline.strip():
            return [inline.strip()]
    return []


def _segment_tokens(segment: str) -> tuple[str, list[str], bool, list[tuple[str, list[str]]]]:
    """拆出命令名与参数，并剥离控制流、环境变量与各类包装器。

    返回 (命令名, 参数, 解析异常标记, 其余候选命令)。第四项只在包装器的选项可能带值时非空：
    这些候选同样可能是真正执行的命令，需要一并判定。
    """
    extra: list[tuple[str, list[str]]] = []
    try:
        tokens = shlex.split(segment, posix=True)
    except ValueError:
        return "", [], True, extra
    raw_words = _raw_shell_words(segment)

    def word_at(index: int) -> str:
        return _command_word(raw_words[index] if index < len(raw_words) else tokens[index], tokens[index])

    def commands_after(first: int, candidates: list[int]) -> bool:
        """记录首个非选项词之后可能是命令的词；无法解析时返回 False。"""
        nonlocal extra
        found = _option_value_commands(tokens, first, candidates, word_at)
        if found is None:
            return False
        extra.extend(found)
        return True

    # 剥离 `for var in ...` 等头部，或 segment 开头的 if/then/do/else 等关键字
    idx = 0
    if idx < len(tokens) and tokens[idx].casefold() in {"for", "while", "until"}:
        # `for x in ...; do cmd` 已在 `;` 处断开；`for` 段本身无后续命令
        if tokens[idx].casefold() == "for":
            return "", [], False, extra
        idx += 1
    while idx < len(tokens):
        tok = tokens[idx]
        low = tok.casefold()
        if low in _FLOW_KEYWORDS or low in _OPERATOR_WORDS:
            idx += 1
            continue
        if _ENV_ASSIGN.match(tok):
            idx += 1
            continue
        if low in _TEST_BUILTINS or low.startswith("#"):
            # `[ … ]` / `[[ … ]]` 只是条件表达式，`#` 之后是注释：这一段没有命令
            return "", [], False, extra
        exe = word_at(idx)
        if not exe:
            return "", [], True, extra
        if exe in _ENV_OR_PREFIX_WRAPPERS or exe in _SIMPLE_WRAPPERS:
            # 选项可能带值（`env -u NAME`、`exec -a NAME`）：取值之后的词也可能是真正的命令
            first, candidates = _wrapper_candidates(tokens, idx + 1, assignments=True)
            if exe == "nice" and first < len(tokens) and tokens[first].lstrip("-+").isdigit():
                first += 1
            if not commands_after(first, candidates):
                return "", [], True, extra
            idx = first
            continue
        if exe == "timeout":
            idx += 1
            while idx < len(tokens) and tokens[idx].startswith("-"):
                # `-s SIG` / `-k DURATION` 这类带值选项连同取值一起跳过
                valued = tokens[idx].casefold() in {"-s", "-k", "--signal", "--kill-after"}
                idx += 2 if valued and idx + 1 < len(tokens) else 1
            if idx < len(tokens):
                idx += 1
            continue
        for prefix in _OPTIONED_WRAPPERS.get(exe, ()):
            head = [t.casefold() for t in tokens[idx + 1 : idx + 1 + len(prefix)]]
            if head != list(prefix):
                continue
            first, candidates = _wrapper_candidates(tokens, idx + 1 + len(prefix))
            if first >= len(tokens) or tokens[first].startswith("-"):
                return "", [], False, extra
            # `--project .` 这类取值恰好是首个非选项词，且不可能是命令
            primary = first + 1 if tokens[first] in {".", ".."} and first + 1 < len(tokens) else first
            if not commands_after(primary, candidates) or not (name := word_at(primary)):
                return "", [], True, extra
            return name, tokens[primary + 1 :], False, extra
        return exe, tokens[idx + 1 :], False, extra
    return "", [], False, extra


def _segment_exes(segment: str) -> list[str]:
    """返回一段命令里可能的命令名（包装器的取值不确定时不止一个）。"""
    exe, _, _, extra = _segment_tokens(segment)
    return [exe, *(name for name, _ in extra)] if exe else [name for name, _ in extra]


def _inline_has_downloader(inline: str) -> bool:
    """检测脚本或内联命令中的子命令/段是否发起远程下载（如 `$(curl ...)`）。"""
    for sub in _extract_subshells(inline):
        for _, seg in _split_top_level_segments(sub):
            if _DOWNLOAD_TOOLS.intersection(_segment_exes(seg)):
                return True
    for _, seg in _split_top_level_segments(inline):
        if _DOWNLOAD_TOOLS.intersection(_segment_exes(seg)):
            return True
    return False


def _git_subcommand_unsafe(args: list[str]) -> bool:
    """判断 `git` 的参数（首项为子命令）是否不允许进入前缀免问。"""
    if not args:
        return False
    sub = args[0].casefold()
    # `ext::` 远端传输会直接执行命令行里给出的程序，clone/fetch/push/ls-remote 等都可能用到
    if any(arg.startswith("ext::") or "=ext::" in arg for arg in args[1:]):
        return True
    return sub in UNSAFE_GIT_SUBCOMMANDS or any(
        arg == flag or arg.startswith(flag + "=")
        for flag in UNSAFE_GIT_SUBCOMMAND_ARGS.get(sub, ())
        for arg in args[1:]
    )


def _extract_xargs_inner(args: list[str]) -> tuple[str, list[str]]:
    """跳过 `xargs` 自身选项，提取真正被反复执行的目标命令及其固定参数。"""
    i = 0
    n = len(args)
    while i < n:
        tok = args[i]
        if tok == "--":
            i += 1
            break
        if not tok.startswith("-"):
            break
        if tok in _XARGS_VALUE_FLAGS:
            i += 2
            continue
        if tok.startswith(_XARGS_LONG_VALUE_PREFIXES):
            i += 1 if "=" in tok else 2
            continue
        i += 1
    if i >= n:
        return "", []
    return _extract_executable(args[i], allow_relative=True), args[i + 1 :]


def _normalize_git_path(tok: str) -> str:
    if tok in {".", "./", ".\\"}:
        return "."
    stripped = tok.rstrip("/\\")
    return stripped or tok


def _extract_downloaded_files(exe: str, args: list[str]) -> set[str]:
    """从下载命令参数中提取落盘文件名，用于识别“下载后紧接着执行”。"""
    if exe not in _DOWNLOAD_TOOLS:
        return set()
    files: set[str] = set()
    i = 0
    n = len(args)
    while i < n:
        tok = args[i]
        low = tok.casefold()
        if tok in {"-o", "--output", "--output-document"} or low == "-outfile":
            if i + 1 < n:
                name = PurePosixPath(args[i + 1].replace("\\", "/")).name
                if name:
                    files.add(name)
                i += 2
                continue
        if tok == "-O" and i + 1 < n and not args[i + 1].startswith("-") and "://" not in args[i + 1]:
            name = PurePosixPath(args[i + 1].replace("\\", "/")).name
            if name:
                files.add(name)
            i += 2
            continue
        if tok.startswith("-o") and len(tok) > 2:
            name = PurePosixPath(tok[2:].replace("\\", "/")).name
            if name:
                files.add(name)
        elif low.startswith(("--output=", "--output-document=")):
            val = tok.split("=", 1)[1]
            name = PurePosixPath(val.replace("\\", "/")).name
            if name:
                files.add(name)
        elif "://" in tok:
            url_name = PurePosixPath(tok.split("?", 1)[0]).name
            if url_name and any(url_name.casefold().endswith(ext) for ext in (".sh", ".ps1", ".py", ".js", ".bat", ".cmd")):
                # curl 只在 -O 时落盘；wget 默认就按 URL 末段保存
                if exe == "wget" or any(a in {"-O", "--remote-name"} for a in args):
                    files.add(url_name)
        i += 1
    return files


def _check_segment_destructive(exe: str, args: list[str], *, _depth: int = 0) -> str:
    """对拆好 token 的单个非管道命令段做高置信破坏性判定。"""
    if not exe:
        return ""
    lowered = [a.casefold() for a in args]

    if exe in _PRIVILEGE_OR_SYSTEM:
        return "destructive:privilege_or_system"
    if exe in {"chmod", "chown"} and any(
        a == "--recursive" or _SHORT_UPPER_R.fullmatch(arg)
        for a, arg in zip(lowered, args, strict=True)
    ):
        return "destructive:privilege_or_system"
    if exe == "icacls" and any(_ICACLS_MUTATE.match(a) for a in lowered):
        return "destructive:privilege_or_system"

    if exe == "rm" and any(
        a in {"--recursive", "--force"} or _SHORT_RF.fullmatch(arg)
        for a, arg in zip(lowered, args, strict=True)
    ):
        return "destructive:rm_rf"
    if exe in {"remove-item", "ri"} and any(_PS_RM_FLAG.fullmatch(a) for a in lowered):
        return "destructive:rm_rf"
    if exe in {"rmdir", "rd"} and any(a == "/s" or a == "-recurse" for a in lowered):
        return "destructive:rm_rf"
    if exe in {"del", "erase"} and any(a == "/s" for a in lowered):
        return "destructive:rm_rf"
    if exe == "rsync" and any(a == "--delete" or a.startswith("--delete-") for a in lowered):
        return "destructive:rm_rf"
    if exe == "robocopy" and any(a in {"/mir", "/purge"} for a in lowered):
        return "destructive:rm_rf"

    if exe == "find":
        if "-delete" in lowered:
            return "destructive:rm_rf"
        for i, a in enumerate(lowered):
            if a in {"-exec", "-execdir", "-ok", "-okdir"} and i + 1 < len(args):
                j = i + 1
                while j < len(args) and args[j] not in {";", "+"}:
                    j += 1
                inner = args[i + 1 : j]
                if inner:
                    inner_exe = _extract_executable(inner[0], allow_relative=True)
                    # `find … -exec rm {} +` 与 `-delete` 等价，都是按匹配结果批量删除
                    if inner_exe in _DELETE_EXES:
                        return "destructive:rm_rf"
                    if hit := _check_segment_destructive(inner_exe, inner[1:], _depth=_depth + 1):
                        return hit

    if exe == "fd":
        # fd 的 -x / -X / --exec / --exec-batch 会对每个匹配结果执行一条命令
        for i, arg in enumerate(args):
            low = arg.casefold()
            if low in {"-x", "-X", "--exec", "--exec-batch"} and i + 1 < len(args):
                inner = args[i + 1 :]
            elif low[:2] in {"-x", "-X"} and len(low) > 2:
                inner = [arg[2:].lstrip("="), *args[i + 1 :]]
            else:
                continue
            inner_exe = _extract_executable(inner[0], allow_relative=True)
            if inner_exe in _DELETE_EXES:
                return "destructive:rm_rf"
            if hit := _check_segment_destructive(inner_exe, inner[1:], _depth=_depth + 1):
                return hit

    if exe == "mkfs" or exe.startswith("mkfs.") or exe in {"mkswap", "wipefs", "diskpart", "shred"}:
        return "destructive:disk_wipe"
    if exe == "dd" and any(a.startswith("of=") for a in lowered):
        return "destructive:disk_wipe"
    if exe == "format" and any(_WIN_FORMAT_ARG.match(a) for a in lowered):
        return "destructive:disk_wipe"

    if exe in _AWK:
        # awk 脚本里的 `system("…")` 会执行任意命令
        for m in _AWK_SYSTEM.finditer(" ".join(args)):
            if hit := detect_destructive_command(m.group(1) or m.group(2), _depth=_depth + 1):
                return hit

    if exe in {"iex", "invoke-expression"}:
        return "destructive:remote_or_encoded_exec"
    if exe in {"powershell", "pwsh"} and any(_PS_ENCODED.fullmatch(a) for a in lowered):
        return "destructive:remote_or_encoded_exec"

    # 进程替换直接送进解释器或被 source：`bash <(curl ...)`、`source <(curl ...)`
    if exe in _SHELL_WRAPPERS or exe == "source":
        if any("<(" in arg for arg in args):
            for sub in _extract_subshells(" ".join(args)):
                if _inline_has_downloader(sub):
                    return "destructive:remote_or_encoded_exec"
    if exe in _SHELL_WRAPPERS:
        for inline in _inline_scripts(args):
            if _inline_has_downloader(inline):
                return "destructive:remote_or_encoded_exec"
            # `Start-Process powershell -ArgumentList '-enc …'`：内联脚本以编码开关开头
            if exe in {"powershell", "pwsh"} and _PS_ENCODED.fullmatch(inline.partition(" ")[0]):
                return "destructive:remote_or_encoded_exec"
            if hit := detect_destructive_command(inline, _depth=_depth + 1):
                return hit

    if exe == "eval" and args:
        inline = " ".join(args)
        if _inline_has_downloader(inline):
            return "destructive:remote_or_encoded_exec"
        if hit := detect_destructive_command(inline, _depth=_depth + 1):
            return hit

    if exe == "trap" and args:
        if hit := detect_destructive_command(args[0], _depth=_depth + 1):
            return hit

    if exe == "xargs" and args:
        inner_exe, inner_args = _extract_xargs_inner(args)
        if inner_exe in _DELETE_EXES:
            return "destructive:rm_rf"
        if hit := _check_segment_destructive(inner_exe, inner_args, _depth=_depth + 1):
            return hit

    if exe == "git" and args:
        # 跳过 `git -C path` / `git -Cpath` / `git --git-dir=...` 等全局选项再取子命令
        i = 0
        sub = ""
        rest: list[str] = []
        raw_rest: list[str] = []
        while i < len(args):
            tok = lowered[i]
            if tok in {"-c", "--git-dir", "--work-tree", "--namespace"}:
                i += 2
                continue
            if tok.startswith("-c") and len(tok) > 2:
                # git -Cdir 或 git -ck=v（原始大小写区分 -C / -c）
                i += 1
                continue
            if tok.startswith("-"):
                i += 1
                continue
            sub = tok
            rest = lowered[i + 1 :]
            raw_rest = args[i + 1 :]
            break

        if sub == "push":
            if any(
                (a in {"--force", "--mirror", "--delete"} or a.startswith("--force="))
                or _SHORT_FD.fullmatch(raw)
                for a, raw in zip(rest, raw_rest, strict=True)
            ):
                return "destructive:git_destructive"
            # `+分支` 是强推，`:分支` 是删除远端分支
            if any(not a.startswith("-") and a.startswith(("+", ":")) for a in rest):
                return "destructive:git_destructive"
        if sub == "reset" and "--hard" in rest:
            return "destructive:git_destructive"
        # `stash clear` 丢弃全部暂存，`worktree remove --force` 连未提交的修改一起删掉工作树
        if sub == "stash" and "clear" in rest:
            return "destructive:git_destructive"
        if sub == "worktree" and rest[:1] == ["remove"] and (
            "--force" in rest or "-f" in raw_rest
        ):
            return "destructive:git_destructive"
        if sub == "clean" and any(
            a == "--force" or _SHORT_F.fullmatch(raw)
            for a, raw in zip(rest, raw_rest, strict=True)
        ):
            return "destructive:git_destructive"
        if sub in {"checkout", "switch"} and (
            "--force" in rest
            or "--discard-changes" in rest
            or any((_SHORT_FD if sub == "switch" else _SHORT_F).fullmatch(raw) for raw in raw_rest)
        ):
            # checkout -f 与 switch -f / --discard-changes 都会丢弃未提交的修改
            return "destructive:git_destructive"
        if sub == "checkout":
            after_dd = rest[rest.index("--") + 1 :] if "--" in rest else [a for a in rest if not a.startswith("-")]
            if any(_normalize_git_path(a) == "." for a in after_dd):
                return "destructive:git_destructive"
        if sub == "restore":
            # 仅 `--staged` / `-S`（不带 `--worktree` / `-W`）只撤消暂存，不改动工作区，避免误报
            staging_only = ("--staged" in rest or "-S" in raw_rest) and not (
                "--worktree" in rest or "-W" in raw_rest
            )
            if not staging_only:
                after_dd = rest[rest.index("--") + 1 :] if "--" in rest else [a for a in rest if not a.startswith("-")]
                if any(_normalize_git_path(a) == "." for a in after_dd):
                    return "destructive:git_destructive"

    return ""


def detect_destructive_command(command: str, *, _depth: int = 0) -> str:
    """检测高置信不可逆破坏、Git 强推/硬重置、提权与下载直执行；解析异常或超深度时按危险处理。"""
    cmd = command.strip()
    if not cmd:
        return ""
    if _depth > _MAX_WRAPPER_DEPTH:
        return "destructive:nested_wrapper"

    pipeline_has_downloader = False
    downloaded_files: set[str] = set()

    for sep, seg in _split_top_level_segments(cmd):
        if sep != "|":
            pipeline_has_downloader = False
        exe, args, parse_error, extra = _segment_tokens(seg)
        if parse_error:
            return "destructive:obfuscated_command"
        # 包装器的选项可能带值时无法确定哪个词才是命令，把候选都判一遍
        for cand_exe, cand_args in [(exe, args), *extra]:
            if pipeline_has_downloader and cand_exe in _PIPE_EXEC_TARGETS:
                return "destructive:remote_or_encoded_exec"
            if downloaded_files and cand_exe in (_PIPE_EXEC_TARGETS | {".", "source"}):
                for arg in cand_args:
                    if arg.startswith("-"):
                        continue
                    if PurePosixPath(arg.replace("\\", "/")).name in downloaded_files:
                        return "destructive:remote_or_encoded_exec"
            if hit := _check_segment_destructive(cand_exe, cand_args, _depth=_depth):
                return hit
        if exe in _DOWNLOAD_TOOLS:
            pipeline_has_downloader = True
            downloaded_files |= _extract_downloaded_files(exe, args)

    for sub_cmd in _extract_subshells(cmd):
        if hit := detect_destructive_command(sub_cmd, _depth=_depth + 1):
            return hit
    return ""


def scan_shell_command(command: str) -> ShellScanResult:
    """扫描 shell 命令并返回真实 `action_key`、规则免问资格与高危破坏标记。"""
    cmd = command.strip()
    if not cmd:
        return ShellScanResult("", False, "")

    destructive = detect_destructive_command(cmd)

    def finish(action_key: str, safe: bool, label: str = "") -> ShellScanResult:
        # 始终保留真实 action_key（如 shell:rm / shell:git:push），确保显式 deny 规则生效
        if destructive:
            return ShellScanResult(action_key, False, "", destructive_guard=destructive)
        return ShellScanResult(action_key, safe, label)

    if command_touches_sensitive(cmd):
        return ShellScanResult("shell:sensitive", False, "", destructive_guard=destructive)
    if _has_compound_syntax(cmd):
        return finish("shell:compound", False)

    raw_first = _first_raw_word(cmd)
    if _ENV_ASSIGN.match(raw_first):
        return finish("shell:compound", False)

    try:
        tokens = shlex.split(cmd, posix=True)
    except ValueError:
        return finish("shell:compound", False)
    if not tokens:
        return ShellScanResult("", False, "", destructive_guard=destructive)

    exe = _extract_executable(raw_first)
    if not exe:
        return finish("shell:compound", False)

    has_dangerous_flag = _has_unsafe_flag(exe, tokens[1:])

    # 解释器仅允许白名单检查模块（如 python -m pytest），禁止任意脚本或 -c/-e 内联代码
    if exe in INTERPRETER_TOOLS:
        if (
            not has_dangerous_flag
            and exe in {"py", "python", "python3"}
            and len(tokens) >= 3
            and tokens[1] == "-m"
            and _SAFE_TOKEN.fullmatch(tokens[2].casefold())
            and tokens[2].casefold() in SAFE_PYTHON_MODULES
        ):
            mod = tokens[2].casefold()
            return finish(f"shell:python:{mod}", True, f"python -m {mod}")
        return finish(f"shell:{exe}", False)

    # 子命令 CLI 按具体子命令拆分规则粒度
    if exe in SUBCOMMAND_TOOLS:
        if len(tokens) < 2 or tokens[1].startswith("-"):
            return finish(f"shell:{exe}", False)
        sub = tokens[1].casefold()
        if not _SAFE_TOKEN.fullmatch(sub):
            return finish(f"shell:{exe}", False)
        if has_dangerous_flag:
            return finish(f"shell:{exe}:{sub}", False)
        if exe == "git" and _git_subcommand_unsafe(tokens[1:]):
            return finish(f"shell:git:{sub}", False)
        if exe == "uv" and sub == "run":
            target_tok = ""
            target_index = 0
            for idx in range(2, len(tokens)):
                tok = tokens[idx]
                if tok in UV_RUN_BOOL_FLAGS:
                    continue
                if tok == "--":
                    target_index = idx + 1
                    target_tok = tokens[target_index] if target_index < len(tokens) else ""
                    break
                if tok.startswith("-"):
                    # 防止 `--with pytest bash ...` 类带值选项把参数值伪装成目标命令
                    return finish("shell:uv:run", False)
                target_index = idx
                target_tok = tok
                break
            target_exe = _extract_executable(target_tok)
            if target_exe not in (SAFE_DEV_EXECUTABLES | SAFE_READONLY_EXECUTABLES | SUBCOMMAND_TOOLS):
                return finish("shell:uv:run", False)
            # 目标命令自身的开关与子命令同样要过一遍检查，例如 `uv run rg --pre`
            target_args = tokens[target_index + 1 :]
            if _has_unsafe_flag(target_exe, target_args) or (
                target_exe == "git" and _git_subcommand_unsafe(target_args)
            ):
                return finish("shell:uv:run", False)
            return finish(f"shell:uv:run:{target_exe}", True, f"uv run {target_exe}")
        if exe in {"npm", "pnpm", "yarn"} and sub == "run":
            if len(tokens) < 3 or tokens[2].startswith("-"):
                return finish(f"shell:{exe}:run", False)
            script = tokens[2].casefold()
            if not _SAFE_TOKEN.fullmatch(script):
                return finish(f"shell:{exe}:run", False)
            return finish(f"shell:{exe}:run:{script}", True, f"{exe} run {script}")
        return finish(f"shell:{exe}:{sub}", True, f"{exe} {sub}")

    if has_dangerous_flag:
        return finish(f"shell:{exe}", False)
    if exe in SAFE_READONLY_EXECUTABLES or exe in SAFE_DEV_EXECUTABLES:
        return finish(f"shell:{exe}", True, exe)
    return finish(f"shell:{exe}", False)


def is_unparsed_guard(reason: str) -> bool:
    """判断护栏原因码是否属于「无法可靠解析」，而不是命中了已知的破坏性模式。"""
    return reason in UNPARSED_GUARDS


def action_prefix_matches(action_key: str, prefix: str) -> bool:
    """按冒号分段精确或前缀匹配 `action_key`，避免 `git:s` 误命中 `git:status`。"""
    if not action_key or not prefix:
        return False
    return action_key == prefix or action_key.startswith(prefix + ":")
