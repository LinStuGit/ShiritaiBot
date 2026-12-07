"""Pure expression interpreter. A disposable stdlib-only worker provides a hard deadline
even inside a native operation such as a regular expression search."""

import ast
import asyncio
import builtins
import json
import operator
import re
import sys
from pathlib import Path

WORKER = str(Path(__file__).resolve())
LIMIT = 262144
FUNCTIONS = {
    name: getattr(builtins, name)
    for name in "len int float str bool list dict set tuple min max sum abs round any all sorted enumerate zip range".split()
}
METHODS = {
    str: {
        "lower",
        "upper",
        "strip",
        "startswith",
        "endswith",
        "split",
        "splitlines",
        "count",
        "find",
    },
    re.Match: {"group", "start", "end"},
    dict: {"get", "keys", "values", "items"},
    list: {"count", "index"},
    set: {"issubset", "issuperset"},
}
OPS = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.FloorDiv: operator.floordiv,
    ast.Mod: operator.mod,
    ast.Pow: operator.pow,
    ast.Eq: operator.eq,
    ast.NotEq: operator.ne,
    ast.Lt: operator.lt,
    ast.Gt: operator.gt,
    ast.LtE: operator.le,
    ast.GtE: operator.ge,
    ast.In: lambda a, b: a in b,
    ast.NotIn: lambda a, b: a not in b,
    ast.Is: operator.is_,
    ast.IsNot: operator.is_not,
}
NODES = (
    ast.Module,
    ast.FunctionDef,
    ast.arguments,
    ast.arg,
    ast.Return,
    ast.If,
    ast.For,
    ast.Assign,
    ast.Name,
    ast.Load,
    ast.Store,
    ast.Constant,
    ast.List,
    ast.Tuple,
    ast.Dict,
    ast.Set,
    ast.Subscript,
    ast.Slice,
    ast.BinOp,
    ast.UnaryOp,
    ast.BoolOp,
    ast.Not,
    ast.USub,
    ast.UAdd,
    ast.And,
    ast.Or,
    ast.Compare,
    ast.IfExp,
    ast.Call,
    ast.Attribute,
    ast.ListComp,
    ast.SetComp,
    ast.DictComp,
    ast.comprehension,
    ast.JoinedStr,
    ast.FormattedValue,
    *OPS,
)


def parse(source):
    if not source.strip():
        return None
    if len(source) > 4000:
        raise ValueError("script exceeds 4000 characters")
    if not source.lstrip().startswith("def "):
        source = "def check(data, state):\n    return (" + source.strip() + "), state, data"
    tree = ast.parse(source)
    fn = tree.body[0]
    if (
        len(tree.body) != 1
        or not isinstance(fn, ast.FunctionDef)
        or fn.name != "check"
        or [p.arg for p in fn.args.args] != ["data", "state"]
        or fn.args.defaults
        or fn.args.vararg
        or fn.args.kwarg
        or fn.args.kwonlyargs
        or fn.args.posonlyargs
        or fn.decorator_list
        or fn.returns
        or any(p.annotation for p in fn.args.args)
    ):
        raise ValueError("expected def check(data, state)")
    if ast.get_docstring(fn, clean=False) is not None:
        fn.body.pop(0)
    for node in ast.walk(tree):
        if not isinstance(node, NODES) or isinstance(node, ast.FunctionDef) and node is not fn:
            raise ValueError(f"unsupported syntax: {type(node).__name__}")
        if isinstance(node, ast.Call):
            f = node.func
            if isinstance(f, ast.Name) and f.id not in FUNCTIONS:
                raise ValueError(f"unsupported function: {f.id}")
            if not isinstance(f, (ast.Name, ast.Attribute)):
                raise ValueError("call requires a whitelisted function or method")
        if isinstance(node, ast.Attribute) and node.attr.startswith("_"):
            raise ValueError("private attributes are forbidden")
    return fn


def weight(value, remaining=LIMIT):
    """Count expanded values, including aliases, before permitting another allocation."""
    if isinstance(value, (dict, list, tuple, set)):
        size = 1
        for item in value.items() if isinstance(value, dict) else value:
            size += weight(item, remaining - size)
            if size > remaining:
                raise ValueError("value too large")
        return size
    if isinstance(value, int) and value.bit_length() > 2048:
        raise ValueError("integer too large")
    size = len(value) if isinstance(value, (str, range)) else 1
    if size > remaining:
        raise ValueError("value too large")
    return max(1, size)


def regex_call(method, args):
    pattern = re.compile(args[0])
    text = args[-1][:16384]
    if method == "search":
        return pattern.search(text)
    result = []
    size = 0
    offset = 0

    def append(value):
        nonlocal size
        size += weight(value, LIMIT - size)
        result.append(value)

    for match in pattern.finditer(text):
        if method == "findall":
            groups = match.groups("")
            append(match.group() if not groups else groups[0] if len(groups) == 1 else groups)
        else:
            append(text[offset : match.start()])
            offset = match.end()
            if method == "split":
                for capture in match.groups():
                    append(capture)
            else:
                if len(args[1]) > 256:
                    raise ValueError("regex replacement too long")
                append(match.expand(args[1]))
    if method != "findall":
        append(text[offset:])
    return "".join(result) if method == "sub" else result


class Interpreter:
    def __init__(self, steps):
        self.steps = steps

    def step(self):
        self.steps -= 1
        if self.steps < 0:
            raise ValueError("script step limit")

    def bind(self, target, value, env):
        if isinstance(target, ast.Name):
            env[target.id] = value
        elif isinstance(target, (ast.List, ast.Tuple)):
            for name, item in zip(target.elts, value, strict=True):
                self.bind(name, item, env)
        elif isinstance(target, ast.Subscript):
            obj = self.expr(target.value, env)
            key = self.expr(target.slice, env)
            if not isinstance(obj, (list, dict)):
                raise ValueError("subscript assignment requires a list or dict")
            if isinstance(key, slice):
                raise ValueError("slice assignment is not supported")
            if isinstance(obj, list):
                if not isinstance(key, int):
                    raise ValueError("list index must be an integer")
                obj[key] = value
            else:
                try:
                    obj[key] = value
                except TypeError as exc:
                    raise ValueError("dict key must be hashable") from exc
        else:
            raise ValueError("assignment requires local variable names")

    def block(self, nodes, env):
        for n in nodes:
            self.step()
            if isinstance(n, ast.Return):
                return (self.expr(n.value, env),)
            if isinstance(n, ast.Assign):
                value = self.expr(n.value, env)
                for target in n.targets:
                    self.bind(target, value, env)
            elif isinstance(n, ast.If):
                if result := self.block(n.body if self.expr(n.test, env) else n.orelse, env):
                    return result
            elif isinstance(n, ast.For):
                for value in self.expr(n.iter, env):
                    self.bind(n.target, value, env)
                    if result := self.block(n.body, env):
                        return result
                if result := self.block(n.orelse, env):
                    return result
            else:
                raise ValueError("unsupported statement")

    def expr(self, node, env):
        self.step()
        value = self.value(node, env)
        if not isinstance(node, ast.Name):
            weight(value)
        return value

    def value(self, n, env):
        def ev(node):
            return self.expr(node, env)

        if isinstance(n, ast.Name):
            return env[n.id]
        if isinstance(n, ast.Constant) and type(n.value) in (str, int, float, bool, type(None)):
            return n.value
        if isinstance(n, (ast.List, ast.Tuple, ast.Set)):
            return {ast.List: list, ast.Set: set, ast.Tuple: tuple}[type(n)](ev(x) for x in n.elts)
        if isinstance(n, ast.Dict):
            return {ev(k): ev(v) for k, v in zip(n.keys, n.values)}
        if isinstance(n, ast.Subscript):
            return ev(n.value)[ev(n.slice)]
        if isinstance(n, ast.Slice):
            return slice(*(ev(x) if x else None for x in (n.lower, n.upper, n.step)))
        if isinstance(n, ast.UnaryOp):
            return {ast.Not: operator.not_, ast.USub: operator.neg, ast.UAdd: operator.pos}[
                type(n.op)
            ](ev(n.operand))
        if isinstance(n, ast.BinOp):
            a, b = ev(n.left), ev(n.right)
            if isinstance(n.op, ast.Pow) and (type(b) is not int or abs(b) > 128):
                raise ValueError("exponent out of bounds")
            if isinstance(n.op, ast.Mult):
                for seq, count in ((a, b), (b, a)):
                    if isinstance(seq, (str, tuple, list)) and weight(seq) * max(count, 0) > LIMIT:
                        raise ValueError("repetition too large")
            if isinstance(n.op, ast.Mod) and isinstance(a, str):
                raise ValueError("format strings are unsupported")
            return OPS[type(n.op)](a, b)
        if isinstance(n, ast.Compare):
            a = ev(n.left)
            for op, x in zip(n.ops, n.comparators):
                b = ev(x)
                if not OPS[type(op)](a, b):
                    return False
                a = b
            return True
        if isinstance(n, ast.BoolOp):
            for x in n.values:
                value = ev(x)
                if bool(value) == isinstance(n.op, ast.Or):
                    break
            return value
        if isinstance(n, ast.IfExp):
            return ev(n.body if ev(n.test) else n.orelse)
        if isinstance(n, ast.JoinedStr):
            return "".join(ev(x) for x in n.values)
        if isinstance(n, ast.FormattedValue) and not n.format_spec:
            return str(ev(n.value))
        if isinstance(n, (ast.ListComp, ast.DictComp, ast.SetComp)):
            values = []
            size = 0

            def collect(i, scope):
                nonlocal size
                if i == len(n.generators):
                    item = (
                        (self.expr(n.key, scope), self.expr(n.value, scope))
                        if isinstance(n, ast.DictComp)
                        else self.expr(n.elt, scope)
                    )
                    size += weight(item, LIMIT - size)
                    values.append(item)
                    return
                gen = n.generators[i]
                for item in self.expr(gen.iter, scope):
                    self.step()
                    self.bind(gen.target, item, scope)
                    if all(self.expr(x, scope) for x in gen.ifs):
                        collect(i + 1, scope.copy())

            collect(0, env.copy())
            return {ast.DictComp: dict, ast.SetComp: set, ast.ListComp: list}[type(n)](values)
        if isinstance(n, ast.Call):
            args = [ev(x) for x in n.args]
            f = n.func
            if isinstance(f, ast.Name) and f.id in FUNCTIONS:
                if f.id in {"list", "tuple", "set", "dict"} and args and isinstance(args[0], int):
                    raise ValueError("expected collection")
                if f.id == "int" and args and isinstance(args[0], str) and len(args[0]) > 1024:
                    raise ValueError("integer too large")
                result = FUNCTIONS[f.id](*args)
                return list(result) if f.id in {"enumerate", "zip"} else result
            if isinstance(f, ast.Attribute):
                if isinstance(f.value, ast.Name) and f.value.id == "re":
                    if f.attr not in {"search", "findall", "sub", "split"} or len(args[0]) > 256:
                        raise ValueError("unsupported regex")
                    count = 3 if f.attr == "sub" else 2
                    if len(args) != count or not all(isinstance(x, str) for x in args):
                        raise ValueError("expected regex string arguments")
                    return regex_call(f.attr, args)
                if (
                    isinstance(f.value, ast.Name)
                    and f.value.id == "json"
                    and f.attr in {"loads", "dumps"}
                ):
                    return getattr(json, f.attr)(*args)
                obj = ev(f.value)
                if f.attr in METHODS.get(type(obj), set()):
                    result = getattr(obj, f.attr)(*args)
                    return list(result) if f.attr in {"keys", "items", "values"} else result
        raise ValueError(f"unsupported expression: {type(n).__name__}")


async def evaluate(script, data, state, default, config):
    if not script.strip():
        if (
            len(json.dumps(state, ensure_ascii=False, allow_nan=False).encode())
            > config.max_state_bytes
        ):
            raise ValueError("state exceeds byte limit")
        return default, state, data if default else None
    payload = json.dumps(
        [script, data, state, default, config.script_max_steps, config.max_state_bytes],
        allow_nan=False,
    ).encode()
    if len(payload) > 4 * 1024 * 1024:
        raise ValueError("observation too large")
    proc = await asyncio.create_subprocess_exec(
        sys.executable,
        "-IS",
        WORKER,
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.DEVNULL,
    )
    try:
        async with asyncio.timeout(config.script_timeout_ms / 1000):
            output, _ = await proc.communicate(payload)
    finally:
        if proc.returncode is None:
            try:
                proc.kill()
            except ProcessLookupError:
                pass
            await proc.wait()
    result = json.loads(output)
    if "error" in result:
        raise ValueError(result["error"])
    return result["result"]


if __name__ == "__main__":
    try:
        script, data, state, default, steps, limit = json.load(sys.stdin.buffer)
        fn = parse(script)
        result = (default, state, data if default else None)
        if fn:
            returned = Interpreter(steps).block(fn.body, {"data": data, "state": state})
            if not returned:
                raise ValueError("check must return a result")
            result = returned[0]
        hit, state, evidence = result
        if (
            not isinstance(result, (list, tuple))
            or type(hit) is not bool
            or type(state) is not dict
        ):
            raise ValueError("check must return (bool, dict, evidence)")
        if len(json.dumps(state, ensure_ascii=False, allow_nan=False).encode()) > limit:
            raise ValueError("state exceeds byte limit")
        print(json.dumps({"result": result}, allow_nan=False))
    except Exception as exc:
        print(json.dumps({"error": str(exc)[:500] or type(exc).__name__}))
