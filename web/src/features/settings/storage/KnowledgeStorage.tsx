import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Plus, Trash2 } from "lucide-react";
import type { SessionConfigPageProps } from "../../../pages/common";
import { ActionDialog, IconButton, SettingRow } from "../../../ui/workspace";
import { SettingSection, SettingsFields } from "../SettingsFields";
import { SessionPicker } from "../../../components/SessionPicker";
import { KNOWLEDGE_FIELDS } from "../../../config/schema";
import { isMainSession, sessionTitle } from "../../../lib/sessions";

export function KnowledgeStorage({
  client,
  config,
  setConfig,
  currentSession,
  draftSessions,
}: SessionConfigPageProps) {
  const { t } = useTranslation(["knowledge", "common"]);
  const [id, setId] = useState(""),
    [name, setName] = useState(""),
    [open, setOpen] = useState(false);
  const [session, setSession] = useState(() =>
    isMainSession(currentSession) ? currentSession : "web:owner",
  );
  const knowledge = config.knowledge,
    libraries = knowledge.libraries ?? {},
    bindings = knowledge.sessions ?? {};
  const validId =
    /^[a-z][a-z0-9_-]{0,63}$/.test(id) &&
    id !== "default" &&
    id !== "disabled" &&
    !Object.hasOwn(libraries, id);
  const update = (next: Partial<typeof knowledge>) =>
    setConfig({ ...config, knowledge: { ...knowledge, ...next } });
  const names: Record<string, string> = {
    ...Object.fromEntries(
      Object.entries(libraries).map(([key, row]) => [key, row.name]),
    ),
    disabled: t("libraries.disable"),
    default: t("defaultLibrary"),
  };
  const bound = bindings[session] ?? "";
  return (
    <div className="settings-stack">
      <SettingSection title={t("libraries.settings")}>
        <ActionDialog
          open={open}
          onOpenChange={setOpen}
          title={t("libraries.add")}
          closeLabel={t("common:close")}
          trigger={
            <button
              className="work-icon"
              title={t("libraries.add")}
              aria-label={t("libraries.add")}
            >
              <Plus size={16} />
            </button>
          }
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!validId || !name.trim()) return;
              update({
                libraries: { ...libraries, [id]: { name: name.trim() } },
              });
              setId("");
              setName("");
              setOpen(false);
            }}
          >
            <label>
              {t("libraries.idLabel")}
              <input
                value={id}
                maxLength={64}
                required
                onChange={(e) => setId(e.target.value)}
                placeholder={t("libraries.idPlaceholder")}
              />
            </label>
            {id && !validId && <small>{t("libraries.idHint")}</small>}
            <label>
              {t("libraries.nameLabel")}
              <input
                value={name}
                maxLength={80}
                required
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <button className="primary" disabled={!validId || !name.trim()}>
              {t("libraries.add")}
            </button>
          </form>
        </ActionDialog>
        {Object.entries(libraries).map(([key, row]) => (
          <SettingRow key={key} label={key} help={t("libraries.removeHint")}>
            <div className="profile-toolbar">
              <input
                value={row.name}
                aria-label={t("libraries.displayNameOf", { key })}
                maxLength={80}
                onChange={(e) =>
                  update({
                    libraries: {
                      ...libraries,
                      [key]: { ...row, name: e.target.value },
                    },
                  })
                }
              />
              <IconButton
                label={t("libraries.remove")}
                disabled={Object.values(bindings).includes(key)}
                onClick={() => {
                  const next = { ...libraries };
                  delete next[key];
                  update({ libraries: next });
                }}
              >
                <Trash2 size={16} />
              </IconButton>
            </div>
          </SettingRow>
        ))}
      </SettingSection>
      <SettingSection title={t("bindings.title")}>
        <SessionPicker
          client={client}
          adapters={config.adapters}
          suggestions={[
            currentSession,
            ...draftSessions,
            ...Object.keys(bindings),
          ]}
          session={session}
          onChange={setSession}
        />
        <SettingRow label={t("bindings.library")} help={t("bindings.hint")}>
          <select
            value={bound}
            disabled={!isMainSession(session)}
            aria-label={t("bindings.library")}
            onChange={(e) => {
              const sessions = { ...bindings };
              if (e.target.value) sessions[session] = e.target.value;
              else delete sessions[session];
              update({ sessions });
            }}
          >
            <option value="">{t("bindings.default")}</option>
            {bound && !Object.hasOwn(names, bound) && (
              <option value={bound} disabled>
                {bound}
              </option>
            )}
            {Object.entries(names).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </SettingRow>
        {Object.entries(bindings).map(([key, value]) => (
          <button
            key={key}
            aria-pressed={session === key}
            onClick={() => setSession(key)}
          >
            {sessionTitle(key)} · {names[value] ?? value}
          </button>
        ))}
      </SettingSection>
      <SettingSection title={t("settings.title")}>
        <SettingsFields
          fields={KNOWLEDGE_FIELDS}
          value={knowledge}
          onChange={(next) => setConfig({ ...config, knowledge: next })}
        />
      </SettingSection>
    </div>
  );
}
