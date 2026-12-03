import { useEffect, useRef, useState } from "react";
import { splitLines } from "../lib/utils";
import i18n from "../i18n";

/** Multiline editor for string arrays (list of group numbers, tool names, ...). */
export function TextFieldList({
  value,
  onChange,
  label,
  placeholder = i18n.t("onePerLine"),
}: {
  value: string[];
  onChange: (value: string[]) => void;
  label?: string;
  placeholder?: string;
}) {
  const [text, setText] = useState(value.join("\n"));
  const lastValue = useRef(JSON.stringify(value));

  const serialized = JSON.stringify(value);
  useEffect(() => {
    if (serialized !== lastValue.current) {
      lastValue.current = serialized;
      setText((JSON.parse(serialized) as string[]).join("\n"));
    }
  }, [serialized]);

  return (
    <textarea
      aria-label={label}
      rows={Math.max(2, Math.min(value.length || 1, 6))}
      value={text}
      placeholder={placeholder}
      onChange={(event) => {
        setText(event.target.value);
        const next = splitLines(event.target.value);
        // Keep trailing newlines while typing; only external values reset text.
        lastValue.current = JSON.stringify(next);
        onChange(next);
      }}
    />
  );
}
