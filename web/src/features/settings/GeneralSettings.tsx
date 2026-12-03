import { Trans, useTranslation } from "react-i18next";
import { ConfigTransfer } from "../../components/ConfigTransfer";
import { DesktopSettings } from "../../components/DesktopSettings";
import { SessionLocaleList } from "../../components/LanguageSettings";
import { BASIC_SETTINGS_FIELDS, LANGUAGE_FIELDS } from "../../config/schema";
import { currentLocale, setUiLocale, LOCALES, LOCALE_NAMES } from "../../i18n";
import type { ConfigPageProps } from "../../pages/common";
import { SegmentedControl } from "../../ui/SegmentedControl";
import { SettingRow } from "../../ui/workspace";
import { SettingSection, SettingsFields } from "./SettingsFields";

export function GeneralSettings({
  config,
  setConfig,
  client,
  act,
  dirty,
  revision,
}: ConfigPageProps & { dirty: boolean; revision?: string }) {
  const { t } = useTranslation(["settings", "common"]);
  return (
    <div className="settings-stack">
      <SettingSection title={t("language.title")}>
        <SettingRow
          label={t("common:language.label")}
          help={t("language.uiHelp")}
        >
          <SegmentedControl
            label={t("common:language.switch")}
            value={currentLocale()}
            options={LOCALES.map((value) => ({
              value,
              label: LOCALE_NAMES[value],
            }))}
            onChange={setUiLocale}
          />
        </SettingRow>
        <SettingsFields
          value={config}
          fields={LANGUAGE_FIELDS}
          onChange={setConfig}
        />
      </SettingSection>
      <SessionLocaleList client={client} act={act} />
      <SettingSection title={t("sections.runtime")}>
        <SettingsFields
          value={config}
          fields={BASIC_SETTINGS_FIELDS.filter((f) => f.key !== "persona")}
          onChange={setConfig}
        />
      </SettingSection>
      <DesktopSettings act={act} />
      <details>
        <summary>{t("tokens.title")}</summary>
        <ul>
          {(["admin", "adapter", "napcat"] as const).map((token) => (
            <li key={token}>
              <Trans
                t={t}
                i18nKey={`tokens.${token}`}
                components={{ strong: <strong />, code: <code /> }}
              />
            </li>
          ))}
        </ul>
      </details>
      <ConfigTransfer
        client={client}
        act={act}
        dirty={dirty}
        revision={revision}
      />
    </div>
  );
}
