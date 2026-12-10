import { useMutation } from "@tanstack/react-query";
import { Trans, useTranslation } from "react-i18next";
import type { ApiClient } from "../../api/client";
import { LoadingBar } from "../../components/LoadingBar";

export type Target = { kind: "release" | "commit"; ref: string; label: string };
export function UpdateConfirmation({
  client,
  target,
  gitMode,
  current,
  blocked,
  apply,
}: {
  client: ApiClient;
  target: Target;
  gitMode: boolean;
  current: boolean;
  blocked: boolean;
  apply: () => void;
}) {
  const { t } = useTranslation(["update", "common"]);
  const check = useMutation({
    mutationFn: () => client.inspectUpdate(target.kind, target.ref),
  });
  const inspection = check.data;
  if (check.isPending) return <LoadingBar label={t("comparing")} />;
  if (check.isError)
    return (
      <div>
        <p role="alert">{check.error.message}</p>
        <p>{t("compareFailed")}</p>
        <button onClick={() => check.mutate()}>{t("retryCompare")}</button>
        <button onClick={() => check.reset()}>{t("common:cancel")}</button>
      </div>
    );
  if (!inspection)
    return (
      <button
        className="primary"
        disabled={current || blocked}
        onClick={() => check.mutate()}
      >
        {current
          ? t("alreadyCurrent")
          : t(gitMode ? "updateTo" : "switchTo", { target: target.label })}
      </button>
    );
  return (
    <>
      {inspection.files.length > 0 ? (
        <div className="update-local">
          <strong>
            {t("overwrites", {
              count: inspection.files.length,
            })}
          </strong>
          <ul className="update-local-files">
            {inspection.files.map((file) => (
              <li key={file.path}>
                <code>{file.path}</code>
                <span className="tag">
                  {file.kind === "modified" ? t("modified") : t("deleted")}
                </span>
              </li>
            ))}
          </ul>
          {inspection.patch ? (
            <small className="muted">
              {t("patchSaved")}
              <code>{inspection.patch}</code>
            </small>
          ) : (
            <small className="muted">{t("patchFailed")}</small>
          )}
        </div>
      ) : (
        <span>
          <Trans
            t={t}
            i18nKey={gitMode ? "applyFastForward" : "applyDownload"}
            values={{ target: target.label }}
            components={{ code: <code /> }}
          />
        </span>
      )}
      <div className="actions">
        <button
          type="button"
          className="primary"
          onClick={() => void apply()}
          disabled={blocked || current}
        >
          {inspection.files.length > 0
            ? t("updateAnyway")
            : gitMode
              ? t("confirmUpdate")
              : t("confirmSwitch")}
        </button>
        <button type="button" onClick={() => check.reset()}>
          {t("common:cancel")}
        </button>
      </div>
    </>
  );
}
