import type { AdapterConfig, Health } from "../../../api/types";
import i18n from "../../../i18n";
import type { InstanceStatus } from "../../../ui/SettingsCollection";

export function sameApp(a: AdapterConfig, b?: AdapterConfig) {
  return (
    (a.type === "qq_official" || a.type === "feishu") &&
    a.type === b?.type &&
    a.app_id === b.app_id &&
    (a.domain ?? "feishu") === (b.domain ?? "feishu")
  );
}
export function sameConnection(item: AdapterConfig, saved?: AdapterConfig) {
  const app = item.type === "feishu" || item.type === "qq_official";
  return (
    saved &&
    item.enabled === saved.enabled &&
    (app
      ? sameApp(item, saved) &&
        !item.app_secret &&
        Boolean(item.qq_sandbox) === Boolean(saved.qq_sandbox) &&
        (item.qq_transport ?? "websocket") ===
          (saved.qq_transport ?? "websocket") &&
        Boolean(item.qq_group_management) === Boolean(saved.qq_group_management)
      : (saved.type ?? "onebot11") === "onebot11" &&
        item.token === saved.token &&
        item.url === saved.url)
  );
}
export function channelStatus(
  item: AdapterConfig,
  saved: AdapterConfig | undefined,
  health: Health | undefined,
  failed: boolean,
): InstanceStatus {
  if (!sameConnection(item, saved))
    return { tone: "warning", label: i18n.t("adapters:pending") };
  if (!item.enabled)
    return { tone: "neutral", label: i18n.t("adapters:disabled") };
  if (failed || !health)
    return {
      tone: "neutral",
      label: i18n.t(
        failed ? "adapters:statusUnavailable" : "adapters:loadingStatus",
      ),
    };
  const state = health.adapters[item.id] ?? "disconnected";
  const tone =
    state === "connected"
      ? "online"
      : state === "error" || state === "disconnected"
        ? "error"
        : "warning";
  const label =
    state === "connected" &&
    item.type === "qq_official" &&
    item.qq_transport === "webhook"
      ? i18n.t("adapters:credentialsOk")
      : i18n.t(`adapters:status.${state}` as "adapters:status.connected", {
          defaultValue: state,
        });
  return { tone, label };
}
