import { useTranslation } from "react-i18next";

export function SaveBar({
  busy,
  onDiscard,
  onSave,
}: {
  busy: boolean;
  onDiscard: () => void;
  onSave: () => void;
}) {
  const { t } = useTranslation("common");
  return (
    <div className="studio-save" role="region" aria-label={t("saveBar.region")}>
      <span>{t("saveBar.message")}</span>
      <button disabled={busy} onClick={onDiscard}>
        {t("saveBar.discard")}
      </button>
      <button className="primary" disabled={busy} onClick={onSave}>
        {t("saveBar.save")}
      </button>
    </div>
  );
}
