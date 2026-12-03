import {
  Activity,
  BookOpen,
  Bot,
  CalendarDays,
  Cable,
  Database,
  MessagesSquare,
  Puzzle,
  Settings,
  ShieldCheck,
} from "lucide-react";
import { pageFromHash, type PageId } from "../navigation";
import type { LucideIcon } from "lucide-react";

export function chatPath(session: string) {
  return "chat/" + encodeURIComponent(session);
}

type Destination = [path: string, page: PageId, label?: string];
export interface WorkspaceGroup {
  id: string;
  icon: LucideIcon;
  entries: Destination[];
}
export const features: WorkspaceGroup[] = [
  { id: "routines", icon: CalendarDays, entries: [["routines", "routine"]] },
  {
    id: "library",
    icon: BookOpen,
    entries: [
      ["library/memory", "memory"],
      ["library/knowledge", "knowledge"],
      ["library/memes", "memes"],
    ],
  },
  {
    id: "monitor",
    icon: Activity,
    entries: [
      ["monitor/overview", "overview"],
      ["monitor/approvals", "approvals", "reviews"],
      ["monitor/events", "events", "events"],
      ["monitor/logs", "logs", "logs"],
      ["monitor/subagents", "subagents"],
    ],
  },
];
export const settingsGroups: WorkspaceGroup[] = [
  {
    id: "general",
    icon: Settings,
    entries: [["settings/general", "settings"]],
  },
  { id: "models", icon: Bot, entries: [["settings/models", "models"]] },
  { id: "channels", icon: Cable, entries: [["settings/channels", "adapters"]] },
  {
    id: "persona",
    icon: MessagesSquare,
    entries: [["settings/persona", "settings"]],
  },
  {
    id: "capabilities",
    icon: ShieldCheck,
    entries: [
      ["settings/capabilities", "approvals"],
      ["settings/mcp", "mcp"],
      ["settings/skills", "skills"],
      ["settings/search", "settings", "search"],
    ],
  },
  {
    id: "agents",
    icon: Puzzle,
    entries: [
      ["settings/agents", "subagents"],
      ["settings/plugins", "plugins"],
    ],
  },
  {
    id: "storage",
    icon: Database,
    entries: [
      ["settings/storage", "memory"],
      ["settings/knowledge", "knowledge"],
      ["settings/memes", "memes"],
    ],
  },
];
const groups = [...features, ...settingsGroups];
export function pathForPage(page: PageId) {
  return (
    groups
      .flatMap((group) => group.entries)
      .find((entry) => entry[1] === page)?.[0] ?? "chat"
  );
}
export function workspaceRoute(hash: string) {
  const [pathname, query] = hash.replace(/^#\/?/, "").split("?", 2);
  const tab = new URLSearchParams(query).get("tab");
  const path =
    ["subagents", "settings", "settings/agents"].includes(pathname) &&
    tab === "plugins"
      ? "settings/plugins"
      : ["approvals", "settings", "settings/capabilities"].includes(pathname) &&
          (tab === "skills" || tab === "mcp")
        ? "settings/" + tab
        : pathname;
  const sessionPart = /^chat\/([^/]+)$/.exec(path)?.[1];
  let session: string | undefined;
  if (sessionPart) {
    try {
      session = decodeURIComponent(sessionPart);
    } catch {
      /* Invalid link encoding. */
    }
  }
  const canonical =
    !path || path.startsWith("token=") || path.startsWith("chat/")
      ? "chat"
      : groups.some((g) => g.entries.some((e) => e[0] === path))
        ? path
        : pathForPage(pageFromHash(hash));
  const group = groups.find((g) => g.entries.some((e) => e[0] === canonical));
  const entry = group?.entries.find((e) => e[0] === canonical);
  return {
    path: canonical,
    session,
    page: entry?.[1] ?? ("chat" as PageId),
    group,
    settings: canonical.startsWith("settings/"),
  };
}
