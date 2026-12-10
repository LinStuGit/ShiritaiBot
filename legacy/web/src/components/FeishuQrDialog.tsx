import { LoadingBar } from "./LoadingBar";
import { useEffect, useId, useRef } from "react";
import { QRCodeSVG } from "qrcode.react";
import {
  useFeishuRegistration,
  type RegistrationProps,
} from "../hooks/useFeishuRegistration";
import i18n, { tx } from "../i18n";
const PLATFORM_NAMES = {
  get feishu() {
    return i18n.t("feishu:platform.feishu");
  },
  lark: "Lark",
};
const TERMINAL_LABELS = {
  applied: "feishu:terminal.applied",
  denied: "feishu:terminal.denied",
  expired: "feishu:terminal.expired",
  error: "feishu:terminal.error",
};

export function FeishuQrDialog({
  client,
  initialId,
  canEnable,
  onClose,
  onSaved,
}: RegistrationProps & { onClose: () => void }) {
  const title = useId();
  const dialog = useRef<HTMLDialogElement>(null);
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
  } = useFeishuRegistration({ client, initialId, canEnable, onSaved });
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return (
    <dialog
      className="adapter-dialog"
      ref={dialog}
      aria-labelledby={title}
      onCancel={(event) => {
        event.preventDefault();
        if (!applying.current) onClose();
      }}
    >
      <h2 id={title}>{i18n.t("feishu:title")}</h2>
      <p className="muted">{i18n.t("feishu:hint")}</p>
      {!authorized && (
        <label className="field">
          <span className="field-name">{i18n.t("feishu:platformLabel")}</span>
          <select
            value={domain}
            disabled={busy || waiting}
            onChange={(event) =>
              setDomain(event.target.value === "lark" ? "lark" : "feishu")
            }
          >
            <option value="feishu">{i18n.t("feishu:platform.feishu")}</option>
            <option value="lark">Lark</option>
          </select>
        </label>
      )}
      {waiting && registration?.qr_url && (
        <div className="feishu-qr-code">
          <QRCodeSVG
            value={registration.qr_url}
            size={196}
            marginSize={4}
            title={i18n.t("feishu:qrLabel")}
          />
          <p role="status">{i18n.t("feishu:waiting")}</p>
          <a
            href={registration.qr_url}
            target="_blank"
            rel="noreferrer noopener"
          >
            {i18n.t("feishu:openAuth")}
          </a>
        </div>
      )}
      {registration?.status === "authorized" && (
        <>
          <p role="status">
            {i18n.t("feishu:created", {
              platform: PLATFORM_NAMES[registration.domain],
            })}{" "}
            <code>{registration.app_id}</code>
          </p>
          <div className="field-grid">
            <label className="field">
              <span className="field-name">{i18n.t("feishu:instanceId")}</span>
              <input
                value={adapter.adapter_id}
                maxLength={64}
                disabled={busy}
                onChange={(event) =>
                  setAdapter({ ...adapter, adapter_id: event.target.value })
                }
              />
            </label>
            <label className="field">
              <span className="field-name">
                {i18n.t("feishu:memoryProfile")}
              </span>
              <select
                value={adapter.memory_profile}
                disabled={busy}
                onChange={(event) =>
                  setAdapter({
                    ...adapter,
                    memory_profile:
                      event.target.value === "default" ? "default" : "feishu",
                  })
                }
              >
                <option value="feishu">{i18n.t("feishu:memory.feishu")}</option>
                <option value="default">
                  {i18n.t("feishu:memory.default")}
                </option>
              </select>
            </label>
            <label className="field feishu-qr-enable full">
              <input
                type="checkbox"
                checked={adapter.enabled && canEnable}
                disabled={busy || !canEnable}
                onChange={(event) =>
                  setAdapter({ ...adapter, enabled: event.target.checked })
                }
              />
              {i18n.t("feishu:enableAfterSave")}
            </label>
          </div>
          {!canEnable && (
            <p className="muted">{i18n.t("feishu:alreadyEnabled")}</p>
          )}
          {adapter.enabled && canEnable && (
            <p className="muted">{i18n.t("feishu:bindOwner")}</p>
          )}
        </>
      )}
      {terminal && (
        <p role="status">
          {registration?.message || tx(TERMINAL_LABELS[terminal])}
        </p>
      )}
      {statusError && !terminal && (
        <p role="alert">{i18n.t("feishu:statusRetry")}</p>
      )}
      {error && (
        <p className="feishu-qr-error" role="alert">
          {error}
        </p>
      )}
      <div className="actions adapter-dialog-actions">
        <button type="button" onClick={onClose} disabled={busy && authorized}>
          {i18n.t("feishu:cancel")}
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
              <LoadingBar compact label={i18n.t("feishu:saving")} />
            ) : adapter.enabled && canEnable ? (
              i18n.t("feishu:saveConnect")
            ) : (
              i18n.t("feishu:saveDisabled")
            )}
          </button>
        ) : !waiting && stage !== "applied" ? (
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => void start()}
          >
            {busy ? (
              <LoadingBar compact label={i18n.t("feishu:generating")} />
            ) : terminal ? (
              i18n.t("feishu:regenerate")
            ) : (
              i18n.t("feishu:generate")
            )}
          </button>
        ) : null}
      </div>
    </dialog>
  );
}
