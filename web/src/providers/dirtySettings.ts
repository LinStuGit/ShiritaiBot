import type { Settings } from "../api/types";

const owners: Partial<Record<keyof Settings, string>> = {
  providers: "models",
  models: "models",
  routes: "models",
  session_routes: "models",
  vision: "models",
  agent_split: "models",
  agent_chat_handoff: "models",
  adapters: "channels",
  subagents: "agents",
  plugins: "agents",
  skills: "capabilities",
  mcp_servers: "capabilities",
  web_search: "capabilities",
  memory: "storage",
  meme: "storage",
  knowledge: "storage",
  locale: "general",
  concurrency: "general",
};
export function dirtySettings(config: Settings | null, saved?: Settings) {
  const groups = new Set<string>();
  if (!config || !saved || config === saved) return groups;
  function changed(a: unknown, b: unknown) {
    return a !== b && JSON.stringify(a) !== JSON.stringify(b);
  }
  for (const key of Object.keys(config) as (keyof Settings)[]) {
    if (key === "policy") {
      for (const name of Object.keys(
        config.policy,
      ) as (keyof Settings["policy"])[]) {
        if (changed(config.policy[name], saved.policy[name]))
          groups.add(
            name.startsWith("debounce_") || name === "max_context_chars"
              ? "persona"
              : "capabilities",
          );
      }
    } else if (changed(config[key], saved[key]))
      groups.add(owners[key] ?? "persona");
  }
  return groups;
}
