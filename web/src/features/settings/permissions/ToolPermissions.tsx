import { useState } from "react";
import { useTranslation } from "react-i18next";
import { RotateCcw, Search, Wrench } from "lucide-react";
import {
  effectivePermission,
  type PolicyTarget,
} from "../../../hooks/usePolicyTarget";
import {
  PERMISSIONS,
  RISK_META,
  RISK_ORDER,
  inheritedPermission,
  toolRisk,
} from "../../../lib/permissions";
import type { ToolRisk, ToolPermission } from "../../../api/types";
import { EmptyState } from "../../../ui/EmptyState";
import { HelpPopover, IconButton, Switch } from "../../../ui/workspace";
import { PageNavigation, PAGE_SIZE } from "../../../ui/PageNavigation";
import { LoadingBar } from "../../../components/LoadingBar";

export function ToolPermissions({ state }: { state: PolicyTarget }) {
  const { t } = useTranslation(["approvals", "common"]);
  const [search, setSearch] = useState(""),
    [risk, setRisk] = useState<ToolRisk | "all">("all"),
    [custom, setCustom] = useState(false),
    [page, setPage] = useState(1);
  const { tools, profile, update, catalog, refreshingConfig } = state;
  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  const names = [
    ...new Set([...byName.keys(), ...Object.keys(profile.tools)]),
  ].sort();
  const query = search.trim().toLowerCase();
  const filtered = names.filter((name) => {
    const tool = byName.get(name);
    return (
      (!custom || Object.hasOwn(profile.tools, name)) &&
      (risk === "all" || toolRisk(tool) === risk) &&
      [name, tool?.plugin, tool?.description].some((s) =>
        s?.toLowerCase().includes(query),
      )
    );
  });
  const current = Math.max(
    1,
    Math.min(page, Math.ceil(filtered.length / PAGE_SIZE)),
  );
  function change(name: string, value: ToolPermission | "inherit") {
    const next = { ...profile.tools };
    if (value === "inherit") delete next[name];
    else next[name] = value;
    update({ ...profile, tools: next });
  }
  return (
    <section className="policy-tools">
      <h2>{t("toolTable")}</h2>
      <div className="policy-filter">
        <label className="policy-search">
          <Search size={15} />
          <input
            type="search"
            aria-label={t("search.label")}
            placeholder={t("search.placeholder")}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
        </label>
        <select
          aria-label={t("riskFilter")}
          value={risk}
          onChange={(e) => {
            setRisk(e.target.value as typeof risk);
            setPage(1);
          }}
        >
          <option value="all">{t("allRisks")}</option>
          {RISK_ORDER.map((r) => (
            <option value={r} key={r}>
              {RISK_META[r].label}
            </option>
          ))}
        </select>
        <label>
          <Switch
            value={custom}
            label={t("onlyCustom", {
              count: Object.keys(profile.tools).length,
            })}
            onChange={(v) => {
              setCustom(v);
              setPage(1);
            }}
          />
          {t("onlyCustom", { count: Object.keys(profile.tools).length })}
        </label>
      </div>
      {catalog.error && (
        <p role="alert">{t("toolsFailed", { error: catalog.error.message })}</p>
      )}
      {(catalog.isPending || refreshingConfig) && (
        <LoadingBar label={t("loadingTools")} />
      )}
      {filtered.length > 0 ? (
        <ul className="policy-tool-list">
          {filtered
            .slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE)
            .map((name) => {
              const tool = byName.get(name),
                level = toolRisk(tool),
                fallback = inheritedPermission(profile, tool);
              const effective =
                state.target === "session"
                  ? state.effective
                    ? effectivePermission(tool)
                    : "—"
                  : !tool || (state.mode === "chat" && !tool.chat)
                    ? t("unavailableInMode")
                    : PERMISSIONS[profile.tools[name] ?? fallback];
              return (
                <li key={name}>
                  <div>
                    <strong>{name}</strong>
                    <HelpPopover label={name}>
                      <p>
                        {tool?.description ||
                          t(tool ? "noDescription" : "pluginNotLoaded")}
                      </p>
                      <p>
                        {t("sourcePlugin", {
                          plugin: tool?.plugin ?? t("notLoaded"),
                        })}
                      </p>
                    </HelpPopover>
                    <small>
                      {tool ? RISK_META[level].label : t("unknown")} ·{" "}
                      {t("col.status")} · {effective}
                    </small>
                  </div>
                  <div className="policy-tool-choice">
                    <select
                      aria-label={t("toolPermission", { name })}
                      value={profile.tools[name] ?? "inherit"}
                      onChange={(e) =>
                        change(
                          name,
                          e.target.value as ToolPermission | "inherit",
                        )
                      }
                    >
                      <option value="inherit">
                        {t("followPreset", {
                          permission: PERMISSIONS[fallback],
                        })}
                      </option>
                      {Object.entries(PERMISSIONS).map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                    {Object.hasOwn(profile.tools, name) && (
                      <IconButton
                        label={t("resetTool", { name })}
                        onClick={() => change(name, "inherit")}
                      >
                        <RotateCcw size={14} />
                      </IconButton>
                    )}
                  </div>
                </li>
              );
            })}
        </ul>
      ) : (
        !catalog.isPending &&
        !refreshingConfig &&
        !catalog.error && (
          <EmptyState
            icon={Wrench}
            text={t(names.length ? "noMatch" : "noTools")}
          />
        )
      )}
      <PageNavigation
        label={t("toolList")}
        page={current}
        total={filtered.length}
        onChange={setPage}
      />
    </section>
  );
}
