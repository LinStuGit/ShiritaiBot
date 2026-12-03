import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ApiError } from "../api/client";
import type { ApiClient } from "../api/client";
import type { FeishuQrAdapter, FeishuQrRegistration } from "../api/types";
import i18n from "../i18n";

export interface RegistrationProps {
  client: ApiClient;
  initialId: string;
  canEnable: boolean;
  onSaved: (id: string, enabled: boolean) => Promise<void>;
}

export function useFeishuRegistration({
  client,
  initialId,
  canEnable,
  onSaved,
}: RegistrationProps) {
  const active = useRef(false);
  const sessionId = useRef<string | null>(null);
  const applying = useRef(false);
  const [domain, setDomain] =
    useState<FeishuQrRegistration["domain"]>("feishu");
  const [started, setStarted] = useState<FeishuQrRegistration | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [adapter, setAdapter] = useState<FeishuQrAdapter>({
    adapter_id: initialId,
    enabled: canEnable,
    memory_profile: "feishu",
  });
  const status = useQuery({
    queryKey: ["feishu-qr", started?.id],
    initialData: started ?? undefined,
    enabled: started !== null && !busy,
    refetchOnWindowFocus: false,
    gcTime: 0,
    retry: 1,
    refetchInterval: ({ state }) =>
      state.data?.status === "waiting" || state.data?.status === "authorized"
        ? 2000
        : false,
    queryFn: async () => {
      try {
        return await client.feishuQrStatus(started!.id);
      } catch (failure) {
        if (failure instanceof ApiError && failure.status === 404) {
          return { ...started!, status: "expired" as const, qr_url: undefined };
        }
        throw failure;
      }
    },
  });
  const registration = status.data;
  const stage = registration?.status;
  const waiting = stage === "waiting";
  const authorized = stage === "authorized";
  const terminal =
    stage && stage !== "waiting" && stage !== "authorized" ? stage : undefined;

  useEffect(() => {
    if (
      !busy &&
      sessionId.current &&
      registration?.status === "applied" &&
      registration.adapter_id
    ) {
      sessionId.current = null;
      void onSaved(registration.adapter_id, adapter.enabled && canEnable);
    }
  }, [registration, onSaved, adapter.enabled, canEnable, busy]);

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      if (sessionId.current && !applying.current) {
        void client.cancelFeishuQr(sessionId.current).catch(() => {});
      }
    };
  }, [client]);

  async function start() {
    setError("");
    setBusy(true);
    const previous = sessionId.current;
    try {
      if (previous) await client.cancelFeishuQr(previous);
      if (!active.current) return;
      sessionId.current = null;
      setStarted(null);
      const session = await client.startFeishuQr(domain);
      if (!active.current) {
        void client.cancelFeishuQr(session.id).catch(() => {});
        return;
      }
      sessionId.current = session.id;
      setStarted(session);
    } catch (failure) {
      if (active.current)
        setError(
          failure instanceof Error
            ? failure.message
            : i18n.t("feishu:qrFailed"),
        );
    } finally {
      if (active.current) setBusy(false);
    }
  }

  async function save() {
    if (!registration || !authorized) return;
    applying.current = true;
    setError("");
    setBusy(true);
    try {
      const enabled = adapter.enabled && canEnable;
      const result = await client.applyFeishuQr(registration.id, {
        ...adapter,
        adapter_id: adapter.adapter_id.trim(),
        enabled,
      });
      sessionId.current = null;
      await onSaved(result.adapter_id, enabled);
    } catch (failure) {
      if (active.current)
        setError(
          failure instanceof Error
            ? failure.message
            : i18n.t("feishu:saveFailed"),
        );
    } finally {
      applying.current = false;
      if (active.current) setBusy(false);
    }
  }

  return {
    domain,
    setDomain,
    started: registration,
    adapter,
    setAdapter,
    waiting,
    authorized,
    stage,
    terminal,
    busy,
    error,
    statusError: status.isError,
    start,
    save,
    applying,
  };
}
