import type { SubagentConfig } from "../api/types";
const commands = {
  shiritaibot: "",
  codex: "codex",
  claude_code: "claude",
  deepseek_harness: "dsh",
  antigravity: "agy",
  generic: "",
};
export function updatedSubagent(
  previous: SubagentConfig,
  item: SubagentConfig,
) {
  if (previous.kind === item.kind) return item;
  const command = commands[item.kind];
  if (item.kind === "shiritaibot" || previous.kind === "shiritaibot")
    return { ...item, model: "", command: command ? [command] : [] };
  if (
    command &&
    (!item.command.length ||
      (item.command.length === 1 &&
        item.command[0] === commands[previous.kind]))
  )
    return { ...item, command: [command] };
  return item;
}
