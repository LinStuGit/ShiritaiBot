import * as Tabs from "@radix-ui/react-tabs";
import type { ReactNode } from "react";

export function SegmentedControl<T extends string>({
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  disabled?: boolean;
  label: string;
  value: T;
  options: readonly { value: T; label: string; icon?: ReactNode }[];
  onChange: (v: T) => void;
}) {
  return (
    <Tabs.Root
      className="work-segmented"
      value={value}
      onValueChange={(v) => {
        const item = options.find((o) => o.value === v);
        if (item) onChange(item.value);
      }}
    >
      <Tabs.List aria-label={label}>
        {options.map((o) => (
          <Tabs.Trigger key={o.value} disabled={disabled} value={o.value}>
            {o.icon}
            {o.label}
          </Tabs.Trigger>
        ))}
      </Tabs.List>
    </Tabs.Root>
  );
}
