import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { ConfigSnapshot, ProviderConfig, Settings } from "../../api/types";
import { createProvider } from "../../config/schema";
import { PROVIDER_PRESETS } from "../../config/provider-presets";
import { CONFIG_SNAPSHOT_KEY } from "../../hooks/useConfigDraft";
import { routeAccepts } from "../../lib/modelConfig";
import { useAuth } from "../../providers/AuthProvider";

export const steps = [
  "welcome",
  "identity",
  "provider",
  "models",
  "firstChat",
  "explore",
] as const;
export const roles = ["chat", "agent_chat", "agent", "light"] as const;
export const firstPreset = PROVIDER_PRESETS.find((p) => p.id === "deepseek")!;
export function eligible(config: Settings, role: string) {
  return config.models.filter(
    (m) =>
      m.enabled &&
      config.providers.some((p) => p.enabled && p.id === m.provider) &&
      routeAccepts(config, role, m),
  );
}
export function useOnboardingController(initial: ConfigSnapshot) {
  const { t } = useTranslation("onboarding");
  const { client } = useAuth();
  const cache = useQueryClient();
  const [base, setBase] = useState(initial);
  const existing = initial.forceOnboarding
    ? -1
    : initial.settings.providers.findIndex(
        (p) => p.enabled && p.protocol !== "systemone",
      );
  const [config, setConfig] = useState<Settings>(() =>
    existing >= 0
      ? initial.settings
      : {
          ...initial.settings,
          providers: [
            ...initial.settings.providers,
            createProvider(initial.settings.providers, firstPreset),
          ],
        },
  );
  const [providerIndex, selectProvider] = useState(
    existing >= 0 ? existing : initial.settings.providers.length,
  );
  const provider = config.providers[providerIndex];
  const [step, setStep] = useState(0);
  const [direction, setDirection] = useState("forward");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [split, setSplit] = useState(false);
  const [assigned, setAssigned] = useState(false);
  function go(next: number) {
    setError("");
    setDirection(
      (next === 2 && step === 1) || (next === 4 && step === 5)
        ? "expand"
        : next === 5 || (next === 1 && step === 2)
          ? "collapse"
          : next > step
            ? "forward"
            : "backward",
    );
    setStep(next);
  }
  function updateProvider(next: ProviderConfig, resetModels = false) {
    setConfig((current) => ({
      ...current,
      providers: current.providers.map((p, i) =>
        i === providerIndex ? next : p,
      ),
      models: current.models
        .filter((m) => !resetModels || m.provider !== provider.id)
        .map((m) =>
          m.provider === provider.id ? { ...m, provider: next.id } : m,
        ),
    }));
  }
  function assign() {
    const candidates = eligible(config, "chat");
    const primary =
      candidates.find((m) => m.provider === provider.id) ?? candidates[0];
    if (!primary) return;
    const routes = { ...config.routes };
    for (const role of roles) {
      const current = routes[role] ?? [];
      const keep =
        (assigned || !initial.forceOnboarding) &&
        eligible(config, role).some((m) => m.id === current[0]);
      routes[role] = keep
        ? current.filter((id) => config.models.some((m) => m.id === id))
        : [
            primary.id,
            ...current.filter(
              (id) =>
                id !== primary.id && config.models.some((m) => m.id === id),
            ),
          ];
    }
    setSplit(new Set(roles.map((role) => routes[role][0])).size > 1);
    setAssigned(true);
    setConfig({ ...config, routes });
    go(3);
  }
  async function save() {
    setBusy(true);
    setError("");
    try {
      const settings = {
        ...config,
        assistant_name:
          config.assistant_name.trim() ||
          base.settings.assistant_name ||
          "Shiritai",
        owner_name:
          config.owner_name?.trim() || base.settings.owner_name || t("friend"),
        agent_split: config.routes.agent_chat[0] !== config.routes.agent[0],
      };
      await client.saveConfig(settings, base.revision);
      const snapshot = await client.configSnapshot();
      setBase(snapshot);
      setConfig(snapshot.settings);
      cache.setQueryData(CONFIG_SNAPSHOT_KEY, snapshot);
      await cache.invalidateQueries();
      go(4);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return {
    config,
    setConfig,
    base,
    provider,
    providerIndex,
    selectProvider,
    updateProvider,
    step,
    direction,
    go,
    busy,
    error,
    split,
    setSplit,
    assign,
    save,
  };
}
export type Wizard = ReturnType<typeof useOnboardingController>;
