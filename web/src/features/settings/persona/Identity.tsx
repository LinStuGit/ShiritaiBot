import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Plus, Trash2 } from "lucide-react";
import {
  BASIC_SETTINGS_FIELDS,
  IDENTITY_FIELDS,
  PERSONA_FIELDS,
  createPersona,
} from "../../../config/schema";
import type { ConfigPageProps } from "../../../pages/common";
import { IconButton, SettingRow } from "../../../ui/workspace";
import { SettingSection, SettingsFields } from "../SettingsFields";

export function Identity({
  config,
  setConfig,
}: Pick<ConfigPageProps, "config" | "setConfig">) {
  const { t } = useTranslation(["settings", "common"]);
  const [selected, setSelected] = useState(0);
  const { personas, default_persona } = config;
  const index = Math.min(selected, Math.max(0, personas.length - 1));
  const item = personas[index];
  return (
    <>
      <SettingSection title={t("sections.identity")}>
        <SettingsFields
          fields={IDENTITY_FIELDS}
          value={config}
          onChange={setConfig}
        />
      </SettingSection>
      <SettingSection title={t("sections.basePersona")}>
        <SettingsFields
          fields={BASIC_SETTINGS_FIELDS.filter((f) => f.key === "persona")}
          value={config}
          onChange={setConfig}
        />
        <SettingRow
          label={t("persona.default")}
          help={t("persona.defaultHint")}
        >
          <select
            aria-label={t("persona.default")}
            value={default_persona}
            onChange={(e) =>
              setConfig({ ...config, default_persona: e.target.value })
            }
          >
            <option value="">{t("sections.basePersona")}</option>
            {personas
              .filter((row) => row.enabled)
              .map((row) => (
                <option key={row.id} value={row.id}>
                  {row.name} · {row.id}
                </option>
              ))}
          </select>
        </SettingRow>
      </SettingSection>
      <SettingSection title={t("persona.collection")}>
        <div className="profile-toolbar">
          {item && (
            <select
              aria-label={t("persona.collection")}
              value={index}
              onChange={(e) => setSelected(Number(e.target.value))}
            >
              {personas.map((row, i) => (
                <option value={i} key={i}>
                  {row.name} · {row.id}
                </option>
              ))}
            </select>
          )}
          <IconButton
            label={t("common:collection.add")}
            onClick={() => {
              setSelected(personas.length);
              setConfig({
                ...config,
                personas: [...personas, createPersona(personas)],
              });
            }}
          >
            <Plus size={16} />
          </IconButton>
          {item && (
            <IconButton
              label={t("common:collection.remove")}
              onClick={() => {
                setSelected(Math.max(0, index - 1));
                setConfig({
                  ...config,
                  personas: personas.filter((_, i) => i !== index),
                  default_persona:
                    item.id === default_persona ? "" : default_persona,
                });
              }}
            >
              <Trash2 size={16} />
            </IconButton>
          )}
        </div>
        {item ? (
          <SettingsFields
            fields={PERSONA_FIELDS}
            value={item}
            onChange={(next) =>
              setConfig({
                ...config,
                personas: personas.map((row, i) => (i === index ? next : row)),
                default_persona:
                  default_persona === item.id
                    ? next.enabled
                      ? next.id
                      : ""
                    : default_persona,
              })
            }
          />
        ) : (
          <p>{t("persona.collectionHint")}</p>
        )}
      </SettingSection>
    </>
  );
}
