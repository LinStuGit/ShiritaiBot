import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ActionDialog, SettingRow } from "../../../ui/workspace";
import { SegmentedControl } from "../../../ui/SegmentedControl";
import type { ApiClient } from "../../../api/client";
import type { PluginInfo } from "../../../api/types";

export function PluginInstallDialog({
  client,
  open,
  busy,
  close,
  install,
}: {
  client: ApiClient;
  open: boolean;
  busy: boolean;
  close: () => void;
  install: (work: () => Promise<PluginInfo[]>, id: string) => void;
}) {
  const { t } = useTranslation("plugins");
  const [source, setSource] = useState<"zip" | "github">("zip"),
    [file, setFile] = useState<File | null>(null),
    [id, setId] = useState(""),
    [url, setUrl] = useState("");
  return (
    <ActionDialog
      open={open}
      title={t("install.title")}
      closeLabel={t("cancel")}
      onOpenChange={(value) => {
        if (!value && !busy) close();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (source === "github")
            install(() => client.installPluginGithub(id, url), id);
          else if (file) install(() => client.installPluginZip(id, file), id);
        }}
      >
        <SettingRow label={t("install.id")}>
          <input
            aria-label={t("install.idLabel")}
            required
            pattern="[a-z0-9_]{1,64}"
            value={id}
            placeholder={t("install.idPlaceholder")}
            onChange={(e) => setId(e.target.value)}
          />
        </SettingRow>
        <SettingRow label={t("install.source")}>
          <SegmentedControl
            label={t("install.source")}
            value={source}
            onChange={setSource}
            options={[
              { value: "zip", label: t("install.zip") },
              { value: "github", label: t("install.github") },
            ]}
          />
        </SettingRow>
        {source === "github" ? (
          <SettingRow label={t("install.repo")} wide>
            <input
              aria-label={t("install.repo")}
              type="url"
              required
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://github.com/owner/repo"
            />
          </SettingRow>
        ) : (
          <SettingRow label={t("install.zipFile")} wide>
            <input
              type="file"
              aria-label={t("install.zipLabel")}
              accept=".zip"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
          </SettingRow>
        )}
        <p>{t("install.hint")}</p>
        <div className="flex justify-end gap-2">
          <button disabled={busy} type="button" onClick={close}>
            {t("cancel")}
          </button>
          <button
            className="primary"
            disabled={busy || !id || (source === "zip" ? !file : !url)}
          >
            {t("install.submit")}
          </button>
        </div>
      </form>
    </ActionDialog>
  );
}
