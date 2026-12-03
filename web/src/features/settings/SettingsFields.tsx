import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { FieldSpec } from "../../config/schema";
import { Control, localized } from "../../ui/FieldControl";
import { SettingRow, Switch } from "../../ui/workspace";
import { SegmentedControl } from "../../ui/SegmentedControl";

export function SettingSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="settings-group">
      <h2>{title}</h2>
      <div className="settings-rows">{children}</div>
    </section>
  );
}
export function SettingsFields<T extends object>({
  value,
  fields,
  onChange,
}: {
  value: T;
  fields: FieldSpec[];
  onChange: (next: T) => void;
}) {
  useTranslation("fields");
  return fields.map((raw) => {
    const spec = localized(raw);
    const current = value[spec.key as keyof T];
    const change = (next: unknown) => onChange({ ...value, [spec.key]: next });
    const options = spec.options ?? [];
    return (
      <SettingRow
        key={spec.key}
        label={spec.label}
        help={spec.help}
        wide={["list", "textarea", "json", "multiselect"].includes(spec.kind)}
      >
        {spec.kind === "boolean" ? (
          <Switch
            label={spec.label}
            value={Boolean(current)}
            onChange={change}
          />
        ) : spec.kind === "select" &&
          options.length >= 2 &&
          options.length <= 4 ? (
          <SegmentedControl
            label={spec.label}
            value={String(current ?? "")}
            options={options.map((item) => ({
              value: item,
              label: spec.optionLabels?.[item] ?? item,
            }))}
            onChange={change}
          />
        ) : (
          <Control spec={raw} value={current} onChange={change} />
        )}
      </SettingRow>
    );
  });
}
