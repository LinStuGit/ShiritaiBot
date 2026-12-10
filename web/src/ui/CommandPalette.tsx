import * as Dialog from "@radix-ui/react-dialog";
import { ScrollArea } from "./ScrollArea";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

export interface Command {
  path: string;
  label: string;
  keywords?: string;
}
function rank(text: string, term: string) {
  const normalized = text.toLocaleLowerCase();
  if (normalized.startsWith(term)) return 0;
  if (normalized.includes(term)) return 1;
  let offset = 0;
  for (const char of term) {
    offset = normalized.indexOf(char, offset) + 1;
    if (!offset) return Infinity;
  }
  return 2;
}
type CommandsProps = { commands: Command[]; go: (path: string) => void };

export function CommandPalette({
  open,
  onOpenChange,
  ...props
}: CommandsProps & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="work-overlay" />
        <Dialog.Content
          className="work-dialog studio-palette"
          aria-describedby={undefined}
        >
          <CommandSearch {...props} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
function CommandSearch({ commands, go }: CommandsProps) {
  const { t } = useTranslation("shell");
  const [query, setQuery] = useState(""),
    [active, setActive] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const matches = commands
    .map((command) => ({
      command,
      rank: rank(
        command.label + " " + (command.keywords ?? command.path),
        query.trim().toLocaleLowerCase(),
      ),
    }))
    .filter((row) => Number.isFinite(row.rank))
    .sort((a, b) => a.rank - b.rank);
  const index = Math.min(active, matches.length - 1);
  useEffect(() => {
    list.current?.children[index]?.scrollIntoView({ block: "nearest" });
  }, [index, query]);
  return (
    <>
      <Dialog.Title className="sr-only">{t("workspace.find")}</Dialog.Title>
      <input
        type="search"
        role="combobox"
        aria-expanded
        aria-controls="studio-commands"
        aria-autocomplete="list"
        aria-activedescendant={
          index < 0 ? undefined : "studio-command-" + index
        }
        aria-label={t("workspace.find")}
        placeholder={t("workspace.find")}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || !matches.length) return;
          if (e.key === "Enter") {
            e.preventDefault();
            go(matches[index].command.path);
          }
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setActive(
              (index + (e.key === "ArrowUp" ? -1 : 1) + matches.length) %
                matches.length,
            );
          }
        }}
      />
      <ScrollArea
        role="listbox"
        id="studio-commands"
        ref={list}
        aria-label={t("workspace.find")}
      >
        {matches.map(({ command }, i) => (
          <button
            type="button"
            key={command.path}
            id={"studio-command-" + i}
            role="option"
            aria-selected={index === i}
            onClick={() => go(command.path)}
          >
            {command.label}
          </button>
        ))}
      </ScrollArea>
      {!matches.length && <p>{t("workspace.noResults")}</p>}
    </>
  );
}
