import { useState, type ReactNode } from "react";
import i18n from "../i18n";
export function JsonSetting({
  label,
  value,
  onChange,
  help,
}: {
  label: string;
  value: unknown;
  onChange: (value: unknown) => void;
  help?: ReactNode;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState(false);
  return (
    <div className="field full">
      <span className="field-name">{label}</span>
      {help}
      <textarea
        aria-label={label}
        aria-invalid={error}
        rows={6}
        spellCheck={false}
        value={draft ?? JSON.stringify(value ?? {}, null, 2)}
        onChange={(event) => {
          const text = event.target.value;
          setDraft(text);
          try {
            const parsed: unknown = JSON.parse(text);
            if (
              !parsed ||
              typeof parsed !== "object" ||
              Array.isArray(parsed) !== Array.isArray(value)
            )
              throw new Error();
            setError(false);
            onChange(parsed);
          } catch {
            setError(true);
          }
        }}
        onBlur={() => {
          if (!error) setDraft(null);
        }}
      />
      {error && (
        <small className="field-error" role="alert">
          {i18n.t(
            Array.isArray(value)
              ? "plugins:schema.invalidArray"
              : "plugins:schema.invalidObject",
          )}
        </small>
      )}
    </div>
  );
}
