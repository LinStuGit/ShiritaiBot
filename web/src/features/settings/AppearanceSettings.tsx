import { Monitor, Moon, Sun } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Theme } from "../../hooks/useAppearance";
export function AppearanceSettings({
  theme,
  onTheme,
}: {
  theme: Theme;
  onTheme: (v: Theme) => void;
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
    </div>
  );
}
