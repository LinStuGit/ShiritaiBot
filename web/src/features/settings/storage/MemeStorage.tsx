import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { MEME_FIELDS } from "../../../config/schema";
import type { ConfigPageProps } from "../../../pages/common";
import type { MemeCategory } from "../../../api/types";
import { SettingsFields, SettingSection } from "../SettingsFields";
import { IconButton, SettingRow } from "../../../ui/workspace";
export function MemeStorage({ config, setConfig, client }: ConfigPageProps) {
  const { t } = useTranslation("memes");
  const { meme } = config,
    rows = meme.categories;
  const counts = useQuery({
    queryKey: ["memes", "", "", 1],
    queryFn: () => client.memes("", "", 1, 24),
  }).data?.counts;
  const update = (categories: MemeCategory[]) =>
    setConfig({ ...config, meme: { ...meme, categories } });
  function add() {
    let index = rows.length + 1;
    while (rows.some((row) => row.name === "category_" + index)) index++;
    update([...rows, { name: "category_" + index, description: "" }]);
  }
  return (
    <div className="settings-stack">
      <SettingSection title={t("title")}>
        <SettingsFields
          value={meme}
          fields={MEME_FIELDS}
          onChange={(next) => setConfig({ ...config, meme: next })}
        />
      </SettingSection>
      <SettingSection title={t("categories.title")}>
        <IconButton
          label={t("categories.add")}
          disabled={rows.length >= 30}
          onClick={add}
        >
          <Plus size={16} />
        </IconButton>
        {rows.map((item, i) => {
          const invalid = !/^[a-z][a-z0-9_]{0,31}$/.test(item.name),
            duplicate = rows.some(
              (row, j) => j !== i && row.name === item.name,
            );
          const edit = (patch: Partial<MemeCategory>) =>
            update(
              rows.map((row, j) => (j === i ? { ...row, ...patch } : row)),
            );
          return (
            <SettingRow
              key={i}
              wide
              label={t("categories.nameLabel", { n: i + 1 })}
              help={t("categories.hint")}
            >
              <div className="profile-toolbar">
                <input
                  aria-label={t("categories.nameLabel", { n: i + 1 })}
                  value={item.name}
                  aria-invalid={invalid || duplicate}
                  onChange={(e) => edit({ name: e.target.value.trim() })}
                />
                <small>{counts?.[item.name] ?? 0}</small>
                <IconButton
                  label={t("categories.delete", { name: item.name })}
                  disabled={rows.length <= 1}
                  onClick={() => update(rows.filter((_, j) => i !== j))}
                >
                  <Trash2 size={16} />
                </IconButton>
              </div>
              {(invalid || duplicate) && (
                <p role="alert">
                  {t(
                    invalid ? "categories.invalidName" : "categories.duplicate",
                  )}
                </p>
              )}
              <input
                aria-label={t("categories.descriptionLabel", { n: i + 1 })}
                maxLength={200}
                placeholder={t("categories.descriptionPlaceholder")}
                value={item.description}
                onChange={(e) => edit({ description: e.target.value })}
              />
            </SettingRow>
          );
        })}
      </SettingSection>
    </div>
  );
}
