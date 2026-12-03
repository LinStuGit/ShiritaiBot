import { useTranslation } from "react-i18next";
import {
  WEB_SEARCH_FIELDS,
  WEB_SEARCH_PROVIDER_FIELDS,
} from "../../config/schema";
import type { ConfigPageProps } from "../../pages/common";
import { SettingsFields, SettingSection } from "./SettingsFields";

export function SearchSettings({ config, setConfig }: ConfigPageProps) {
  const { t } = useTranslation("settings");
  const search = config.web_search;
  return (
    <div className="settings-stack">
      <SettingSection title={t("sections.webSearch")}>
        <SettingsFields
          fields={WEB_SEARCH_FIELDS}
          value={search}
          onChange={(web_search) => setConfig({ ...config, web_search })}
        />
      </SettingSection>
      <SettingSection
        title={t("webSearch.providerSettings", {
          provider: {
            tavily: "Tavily",
            serpapi: "SerpAPI",
            deepseek: "DeepSeek",
          }[search.provider],
        })}
      >
        <SettingsFields
          key={search.provider}
          fields={WEB_SEARCH_PROVIDER_FIELDS[search.provider]}
          value={search[search.provider]}
          onChange={(provider) =>
            setConfig({
              ...config,
              web_search: { ...search, [search.provider]: provider },
            })
          }
        />
      </SettingSection>
    </div>
  );
}
