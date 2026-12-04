import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ApiClient } from "../../api/client";
import type { WebChat } from "../../api/types";
import {
  sessionActivity,
  sessionGroups,
  runningSessions,
} from "../../lib/sessions";
import { draftKey, modelKey, writeValue } from "../../lib/composer";
import { discardQueueDraft } from "../../hooks/useChatQueue";

export function useThreadDirectory(
  client: ApiClient,
  drafts: string[],
  selected: string,
) {
  const cache = useQueryClient();
  const chats = useQuery({
    queryKey: ["web-chats"],
    queryFn: () => client.webChats(),
    refetchInterval: 10000,
  });
  const sessions = useQuery({
    queryKey: ["records", "session"],
    queryFn: () => client.records("session"),
    refetchInterval: 10000,
  });
  const turns = useQuery({
    queryKey: ["records", "turn"],
    queryFn: () => client.records("turn"),
    refetchInterval: 2500,
  });
  const approvals = useQuery({
    queryKey: ["records", "approval"],
    queryFn: () => client.records("approval"),
    refetchInterval: 4000,
  });
  const pending = (approvals.data ?? []).filter(
    (row) => row.status === "pending" && row.reviewer !== "model",
  );
  const titles = new Map(chats.data?.map((row) => [row.id, row]));
  const ids = new Set([
    ...(selected ? [selected] : []),
    ...drafts,
    ...titles.keys(),
    ...(sessions.data ?? [])
      .map((row) => row.id)
      .filter((id) => !id.startsWith("web:")),
  ]);
  async function update(
    id: string,
    patch: Partial<Pick<WebChat, "pinned" | "title">>,
  ) {
    await client.updateWebChat(id, patch);
    await cache.invalidateQueries({ queryKey: ["web-chats"] });
  }
  async function remove(id: string) {
    await client.deleteWebChat(id);
    writeValue(draftKey(id), "");
    writeValue(modelKey(id), "");
    discardQueueDraft(id);
    for (const prefix of ["chat-outbox", "chat-queue", "history"])
      cache.removeQueries({ queryKey: [prefix, id], exact: true });
    cache.setQueryData<WebChat[]>(["web-chats"], (rows) =>
      rows?.filter((row) => row.id !== id),
    );
    await cache.invalidateQueries({ queryKey: ["records", "session"] });
  }
  return {
    chats,
    titles,
    groups: sessionGroups([...ids], sessionActivity(turns.data ?? []), titles),
    running: runningSessions(turns.data ?? []),
    pending,
    update,
    remove,
  };
}
