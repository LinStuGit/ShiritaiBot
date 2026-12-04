# ShiritaiBot workspace instructions

- Codex / ChatGPT should verify the requested changes, commit the task-related changes, and push directly to `origin/main`. The user has authorized this workflow for future tasks in this workspace. Keep unrelated changes out of the commit.
- Antigravity / Gemini should make the requested changes and leave them uncommitted.
- Follow any task-specific instructions from the user about committing or pushing.

## 测试文件仅用于本地验证

- 可以在本地编写和运行自动化测试。提交、推送和 PR 均不得包含测试文件的新增、修改或删除。此规则涵盖 pytest、unittest 和端到端测试，包括 `tests/`、`web/tests/` 以及放在源码旁的测试文件。
- 测试产物也留在本地，包括 `.pytest_cache/`、覆盖率报告和浏览器测试生成的截图、录像及跟踪文件。验证结果可以写入 PR 描述。
- 提交前用 `git diff --cached --name-status` 核对暂存内容。推送前用 `git log --name-status <目标分支>..HEAD` 逐个检查待发布的提交。发现测试文件或产物时，先将其排除，保留本地副本。
