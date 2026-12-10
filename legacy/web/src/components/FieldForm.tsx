import type { FieldSpec } from "../config/schema";
import { inferFieldSpec } from "../config/schema";
import { useModernWorkspace, SettingRow, Switch } from "../ui/workspace";
import { Control, localized } from "../ui/FieldControl";
export { Control, jsonObjectError } from "../ui/FieldControl";

export function Field({
  spec: rawSpec,
  value,
  onChange,
}: {
  spec: FieldSpec;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const spec = localized(rawSpec);
  const modern = useModernWorkspace();
  if (modern) {
    return (
      <SettingRow
        label={spec.label}
        help={spec.help}
        wide={["textarea", "json", "list", "multiselect"].includes(
          spec.kind ?? "",
        )}
      >
        {spec.kind === "boolean" ? (
          <Switch
            label={spec.label}
            value={Boolean(value)}
            onChange={onChange}
          />
        ) : (
          <Control spec={rawSpec} value={value} onChange={onChange} />
        )}
      </SettingRow>
    );
  }
  const help = spec.help ? (
    <small className="field-help">{spec.help}</small>
  ) : null;
  if (spec.kind === "boolean") {
    return (
      <div className="field field-toggle">
        <div>
          <span className="field-name">{spec.label}</span>
          {help}
        </div>
        <input
          aria-label={spec.label}
          type="checkbox"
          checked={Boolean(value)}
          onChange={(event) => onChange(event.target.checked)}
        />
      </div>
    );
  }
  return (
    <div className={"field" + (spec.full ? " full" : "")}>
      <span className="field-name">{spec.label}</span>
      {help}
      <Control spec={rawSpec} value={value} onChange={onChange} />
    </div>
  );
}

/**
 * Renders a typed form from declarative field specs. Unknown keys can be shown
 * as generic fields (used for plugin settings defined outside the frontend).
 */
export function FieldForm<T extends object>({
  value,
  fields,
  onChange,
  allowExtra = false,
}: {
  value: T;
  fields: FieldSpec[];
  onChange: (next: T) => void;
  allowExtra?: boolean;
}) {
  const record = value as Record<string, unknown>;
  const known = new Set(fields.map((field) => field.key));
  const specs = allowExtra
    ? [
        ...fields,
        ...Object.keys(record)
          .filter((key) => !known.has(key))
          .map((key) => inferFieldSpec(key, record[key])),
      ]
    : fields;
  return (
    <div className="field-grid">
      {specs.map((spec) => (
        <Field
          key={spec.key}
          spec={spec}
          value={record[spec.key]}
          onChange={(next) => onChange({ ...record, [spec.key]: next } as T)}
        />
      ))}
    </div>
  );
}
