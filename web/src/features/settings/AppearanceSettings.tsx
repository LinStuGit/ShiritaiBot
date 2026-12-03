import {
  Monitor,
  Moon,
  Sun,
  LayoutPanelLeft,
  PanelsTopLeft,
} from "lucide-react";
import { useTranslation } from "react-i18next";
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
    <div className="settings-stack">
      <section className="settings-group">
        <h2>{t("workspace.colorMode")}</h2>
        <div className="setting-options">
          {(
            [
              { value: "system", Icon: Monitor },
              { value: "light", Icon: Sun },
              { value: "dark", Icon: Moon },
            ] as const
          ).map(({ value, Icon }) => (
            <button
              type="button"
              key={value}
              aria-pressed={theme === value}
              onClick={() => onTheme(value)}
            >
              <span aria-hidden className={"theme-preview theme-" + value}>
                <i />
                <b />
              </span>
              <span>
                <Icon size={15} />
                {t(`workspace.${value}`)}
              </span>
            </button>
          ))}
        </div>
      </section>
      <section className="settings-group">
        <h2>{t("workspace.edition")}</h2>
        <div className="setting-options">
          {(
            [
              { value: "modern", Icon: LayoutPanelLeft },
              { value: "legacy", Icon: PanelsTopLeft },
            ] as const
          ).map(({ value, Icon }) => (
            <button
              type="button"
              key={value}
              aria-pressed={value === "modern"}
              onClick={() => onEdition(value)}
            >
              <Icon size={18} />
              {t(`workspace.${value}`)}
            </button>
          ))}
        </div>
        <small>{t("workspace.retirement")}</small>
      </section>
    </div>
  );
}
