"""Refresh the sandbox reference in both bundled watch skills; --check detects drift."""

import argparse
import runpy
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / "src" / "shiritaibot"
START = "<!-- watch-sandbox:begin -->"
END = "<!-- watch-sandbox:end -->"


def reference(sandbox, labels):
    def names(values):
        return ", ".join(f"`{v}`" for v in sorted(values))

    methods = {t.__name__: m for t, m in sandbox["METHODS"].items()}
    methods.update(sandbox["MODULE_METHODS"])
    return "\n".join(
        [
            f"- {labels[0]} — {names(sandbox['FUNCTIONS'])}",
            *(f"- `{t}` — {names(m)}" for t, m in methods.items()),
            f"- {labels[1]} — {names(n.__name__ for n in sandbox['NODES'])}",
            f"- f-string — {names(sandbox['FORMAT_SPECS'] - {''})}",
        ]
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    sandbox = runpy.run_path(str(ROOT / "watch/sandbox.py"))
    for filename, labels in [
        ("SKILL.md", ("内置函数", "AST 节点")),
        ("SKILL.en.md", ("Built-in functions", "AST nodes")),
    ]:
        path = ROOT / "skill/builtin/watch" / filename
        content = path.read_text(encoding="utf-8")
        before, rest = content.split(START)
        _, after = rest.split(END)
        updated = f"{before}{START}\n\n{reference(sandbox, labels)}\n\n{END}{after}"
        if updated != content:
            if args.check:
                raise SystemExit(f"Run scripts/generate_watch_docs.py to refresh {filename}")
            path.write_text(updated, encoding="utf-8")
