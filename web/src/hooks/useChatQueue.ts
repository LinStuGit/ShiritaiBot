import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ApiClient } from "../api/client";
import type { ChatAttachment, QueuedChatMessage } from "../api/types";
import type { Action } from "../pages/common";
import type { SendMode } from "../lib/composer";

interface QueuedDraft {
  id: string;
  text: string;
  attachments: ChatAttachment[];
}

function readDraft(key: string): QueuedDraft | null {
  try {
    const draft = JSON.parse(sessionStorage.getItem(key) ?? "null");
    return draft &&
      typeof draft.id === "string" &&
      typeof draft.text === "string" &&
      Array.isArray(draft.attachments)
      ? draft
      : null;
  } catch {
    return null;
  }
}

function remember(key: string, draft: QueuedDraft | null) {
  try {
    if (draft) sessionStorage.setItem(key, JSON.stringify(draft));
    else sessionStorage.removeItem(key);
  } catch {
    // The in-memory draft still supports retry when browser storage is unavailable.
  }
}

const retryKey = (session: string) => "shiritaibot-queue-retry:" + session;
export function discardQueueDraft(session: string) {
  remember(retryKey(session), null);
}

export function useChatQueue(
  client: ApiClient,
  act: Action,
  session: string,
  enabled: boolean,
) {
  const storageKey = retryKey(session);
  const [initial] = useState(() => readDraft(storageKey));
  const retry = useRef(initial);
  const inFlight = useRef(false);
  const [sending, setSending] = useState(false);
  const cache = useQueryClient();
  const key = ["chat-queue", session];
  const query = useQuery({
    queryKey: key,
    queryFn: () => client.chatQueue(session),
    enabled,
    refetchInterval: (query) => (query.state.data?.length ? 2500 : 30000),
  });
  function matches(text: string, attachments: ChatAttachment[]) {
    const draft = retry.current;
    return (
      draft?.text === text &&
      draft.attachments.length === attachments.length &&
      draft.attachments.every((file, i) => file.id === attachments[i].id)
    );
  }
  function shouldQueue(
    mode: SendMode,
    text: string,
    attachments: ChatAttachment[],
  ) {
    if (/^\/(?:context|compact)$/i.test(text.trim())) return false;
    // Match whole-message cancellation aliases handled by SessionActor.submit.
    if (/^(?:\/?stop|\/?cancel|停|取消)$/i.test(text)) return false; // i18n: ok
    return mode === "queue" || matches(text, attachments);
  }
  async function enqueue(
    text: string,
    attachments: ChatAttachment[],
    accepted: () => void,
  ) {
    if (inFlight.current) return;
    inFlight.current = true;
    setSending(true);
    const draft = matches(text, attachments)
      ? retry.current!
      : {
          id: Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) =>
            n.toString(16).padStart(8, "0"),
          ).join(""),
          text,
          attachments,
        };
    retry.current = draft;
    remember(storageKey, draft);
    try {
      await act(async () => {
        const result = await client.sendMessage(
          text,
          session,
          draft.id,
          attachments.map((file) => file.id),
          undefined,
          true,
        );
        if (result.status === "queued" || result.status === "pending") {
          cache.setQueryData<QueuedChatMessage[]>(key, (rows = []) =>
            rows.some((row) => row.id === draft.id) ? rows : [...rows, draft],
          );
        }
        retry.current = null;
        if (readDraft(storageKey)?.id === draft.id) remember(storageKey, null);
        accepted();
      }, "");
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  }
  function remove(id: string) {
    return act(async () => {
      try {
        await client.cancelQueuedMessage(session, id);
        cache.setQueryData<QueuedChatMessage[]>(key, (rows) =>
          rows?.filter((row) => row.id !== id),
        );
      } catch (error) {
        await query.refetch();
        throw error;
      }
    }, "");
  }
  return {
    items: query.data ?? [],
    initial,
    shouldQueue,
    enqueue,
    remove,
    sending,
  };
}
