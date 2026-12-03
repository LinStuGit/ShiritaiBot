import { Monitor, Moon, Sun } from "lucide-react";
import { useTranslation } from "react-i18next";
import { SettingRow } from "../../ui/workspace";
import { SegmentedControl } from "../../ui/SegmentedControl";
import type { Edition, Theme } from "../../hooks/useAppearance";

export function AppearanceSettings({
  theme,
  onTheme,
  onEdition,
}: {
  theme: Theme;
  onTheme: (v: Theme) => void;
  onEdition: (v: Edition) => void;
}) {
  const { t } = useTranslation("shell");
  return (
    <section className="appearance-settings">
      <h2>{t("workspace.theme")}</h2>
      <SettingRow label={t("workspace.theme")}>
        <SegmentedControl
          label={t("workspace.theme")}
          value={theme}
          onChange={onTheme}
          options={(
            [
              { value: "light", icon: Sun },
              { value: "dark", icon: Moon },
              { value: "system", icon: Monitor },
            ] as const
          ).map(({ value, icon: Icon }) => ({
            value,
            icon: <Icon size={14} />,
            label: t(`workspace.${value}`),
          }))}
        />
      </SettingRow>
      <SettingRow label={t("workspace.edition")}>
        <SegmentedControl
          label={t("workspace.edition")}
          value="modern"
          onChange={onEdition}
          options={[
            { value: "modern", label: t("workspace.modern") },
            { value: "legacy", label: t("workspace.legacy") },
          ]}
        />
      </SettingRow>
      <small>{t("workspace.retirement")}</small>
    </section>
  );
}
