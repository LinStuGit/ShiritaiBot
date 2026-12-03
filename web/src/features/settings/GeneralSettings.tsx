import { Trans, useTranslation } from "react-i18next";
import { ConfigTransfer } from "../../components/ConfigTransfer";
import { DesktopSettings } from "../../components/DesktopSettings";
import { SessionLocaleList } from "../../components/LanguageSettings";
import { BASIC_SETTINGS_FIELDS, LANGUAGE_FIELDS } from "../../config/schema";
import { currentLocale, setUiLocale, LOCALES, LOCALE_NAMES } from "../../i18n";
import type { ConfigPageProps } from "../../pages/common";
import { EnumControl } from "../../ui/SegmentedControl";
import { OpenOnboardingButton } from "../onboarding/OnboardingProvider";
import { SettingRow } from "../../ui/workspace";
import {
  AdvancedSettings,
  SettingSection,
  SettingsFields,
} from "./SettingsFields";

export function GeneralSettings({
  config,
  setConfig,
  client,
  act,
}: ConfigPageProps) {
  const { t } = useTranslation(["settings", "common", "shell", "onboarding"]);
  return (
    <div className="settings-stack">
      <SettingSection title={t("language.title")}>
        <SettingRow
          label={t("common:language.label")}
          help={t("language.uiHelp")}
        >
          <EnumControl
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
      <DesktopSettings act={act} />
      <AdvancedSettings>
        <SettingSection title={t("sections.runtime")}>
          <SettingsFields
            value={config}
            fields={BASIC_SETTINGS_FIELDS.filter((f) => f.key !== "persona")}
            onChange={setConfig}
          />
        </SettingSection>
      </AdvancedSettings>
      <SettingSection title={t("onboarding:name")}>
        <OpenOnboardingButton />
      </SettingSection>
    </div>
  );
}

export function SecuritySettings({
  client,
  act,
  dirty,
  revision,
}: Pick<ConfigPageProps, "client" | "act"> & {
  dirty: boolean;
  revision?: string;
}) {
  const { t } = useTranslation("settings");
  return (
    <div className="settings-stack">
      <SettingSection title={t("tokens.title")}>
        {(["admin", "adapter", "napcat"] as const).map((token) => (
          <div className="token-note" key={token}>
            <Trans
              t={t}
              i18nKey={`tokens.${token}`}
              components={{ strong: <strong />, code: <code /> }}
            />
          </div>
        ))}
      </SettingSection>
      <ConfigTransfer
        client={client}
        act={act}
        dirty={dirty}
        revision={revision}
      />
    </div>
  );
}
