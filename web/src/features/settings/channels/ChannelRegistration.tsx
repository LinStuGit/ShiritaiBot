import { useTranslation } from "react-i18next";
import { QRCodeSVG } from "qrcode.react";
import { ActionDialog, SettingRow, Switch } from "../../../ui/workspace";
import { SegmentedControl } from "../../../ui/SegmentedControl";
import { LoadingBar } from "../../../components/LoadingBar";
import {
  useFeishuRegistration,
  type RegistrationProps,
} from "../../../hooks/useFeishuRegistration";

export function ChannelRegistration(
  props: RegistrationProps & { onClose: () => void },
) {
  const { t } = useTranslation(["feishu", "common"]);
  const {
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
    statusError,
    start,
    save,
    applying,
  } = useFeishuRegistration(props);
  return (
    <ActionDialog
      title={t("title")}
      closeLabel={t("common:close")}
      open
      onOpenChange={(open) => {
        if (!open && !applying.current) props.onClose();
      }}
    >
      <div className="settings-stack">
        {!authorized && (
          <SettingRow label={t("platformLabel")} help={t("hint")}>
            {waiting || busy ? (
              <strong>
                {domain === "lark" ? "Lark" : t("platform.feishu")}
              </strong>
            ) : (
              <SegmentedControl
                value={domain}
                label={t("platformLabel")}
                onChange={setDomain}
                options={[
                  { value: "feishu", label: t("platform.feishu") },
                  { value: "lark", label: "Lark" },
                ]}
              />
            )}
          </SettingRow>
        )}
        {waiting && registration?.qr_url && (
          <div className="channel-registration-code">
            <QRCodeSVG
              value={registration.qr_url}
              size={192}
              marginSize={4}
              title={t("qrLabel")}
            />
            <p role="status">{t("waiting")}</p>
            <a
              href={registration.qr_url}
              target="_blank"
              rel="noreferrer noopener"
            >
              {t("openAuth")}
            </a>
          </div>
        )}
        {authorized && registration && (
          <>
            <p role="status">
              {t("created", {
                platform:
                  registration.domain === "lark"
                    ? "Lark"
                    : t("platform.feishu"),
              })}{" "}
              <code>{registration.app_id}</code>
            </p>
            <div className="settings-rows">
              <SettingRow label={t("instanceId")}>
                <input
                  aria-label={t("instanceId")}
                  value={adapter.adapter_id}
                  disabled={busy}
                  maxLength={64}
                  onChange={(e) =>
                    setAdapter({ ...adapter, adapter_id: e.target.value })
                  }
                />
              </SettingRow>
              <SettingRow label={t("memoryProfile")}>
                <SegmentedControl
                  label={t("memoryProfile")}
                  disabled={busy}
                  value={adapter.memory_profile}
                  options={[
                    { value: "feishu", label: t("memory.feishu") },
                    { value: "default", label: t("memory.default") },
                  ]}
                  onChange={(memory_profile) =>
                    setAdapter({ ...adapter, memory_profile })
                  }
                />
              </SettingRow>
              <SettingRow
                label={t("enableAfterSave")}
                help={t(props.canEnable ? "bindOwner" : "alreadyEnabled")}
              >
                <Switch
                  label={t("enableAfterSave")}
                  disabled={busy || !props.canEnable}
                  value={adapter.enabled && props.canEnable}
                  onChange={(enabled) => setAdapter({ ...adapter, enabled })}
                />
              </SettingRow>
            </div>
          </>
        )}
        {terminal && (
          <p role="status">
            {registration?.message || t(`terminal.${terminal}`)}
          </p>
        )}
        {statusError && !terminal && <p role="alert">{t("statusRetry")}</p>}
        {error && <p role="alert">{error}</p>}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            disabled={busy && authorized}
            onClick={props.onClose}
          >
            {t("cancel")}
          </button>
          {authorized ? (
            <button
              type="button"
              className="primary"
              disabled={
                busy || !/^[A-Za-z0-9_-]{1,64}$/.test(adapter.adapter_id.trim())
              }
              onClick={() => void save()}
            >
              {busy ? (
                <LoadingBar label={t("saving")} compact />
              ) : (
                t(
                  adapter.enabled && props.canEnable
                    ? "saveConnect"
                    : "saveDisabled",
                )
              )}
            </button>
          ) : (
            !waiting &&
            stage !== "applied" && (
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={() => void start()}
              >
                {busy ? (
                  <LoadingBar label={t("generating")} compact />
                ) : (
                  t(terminal ? "regenerate" : "generate")
                )}
              </button>
            )
          )}
        </div>
      </div>
    </ActionDialog>
  );
}
