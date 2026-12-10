import * as Menu from "@radix-ui/react-dropdown-menu";
import { Check, ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import type { ComposerOption } from "../../lib/composer";

export function ComposerMenu({
  label,
  display,
  icon,
  disabled,
  warning,
  children,
}: {
  label: string;
  display: string;
  icon: ReactNode;
  disabled?: boolean;
  warning?: boolean;
  children: ReactNode;
}) {
  return (
    <Menu.Root>
      <Menu.Trigger
        className="thread-chip"
        data-warning={warning || undefined}
        aria-label={label}
        title={display}
        disabled={disabled}
      >
        {icon}
        <span>{display}</span>
        <ChevronDown size={12} aria-hidden="true" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content className="thread-menu" align="start" sideOffset={6}>
          {children}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

export function ComposerOptions<T extends string>({
  options,
  value,
  select,
  warningValue,
}: {
  options: readonly ComposerOption<T>[];
  value: string;
  select: (value: T) => void;
  warningValue?: T;
}) {
  return (
    <Menu.RadioGroup value={value}>
      {options.map((option) => (
        <Menu.RadioItem
          key={option.value}
          data-warning={option.value === warningValue || undefined}
          value={option.value}
          onSelect={() => select(option.value)}
        >
          <span>
            <strong>{option.label}</strong>
            <small>{option.hint}</small>
          </span>
          <Menu.ItemIndicator>
            <Check size={14} />
          </Menu.ItemIndicator>
        </Menu.RadioItem>
      ))}
    </Menu.RadioGroup>
  );
}
