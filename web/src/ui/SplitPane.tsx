import { useCallback, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Trash2, type LucideIcon } from "lucide-react";
import { EmptyState } from "./EmptyState";
import { IconButton } from "./workspace";
import "./split-pane.css";

export type InstanceStatus = {
  tone: "neutral" | "online" | "warning" | "error";
  label: string;
};
export function useInstanceDraft<T extends { id: string }>(
  items: T[],
  change: (next: T[]) => void,
) {
  const [selection, setSelection] = useState({ id: "", index: 0 });
  const select = useCallback(
    (id: string, position = -1) => setSelection({ id, index: position }),
    [],
  );
  const found =
    items[selection.index]?.id === selection.id
      ? selection.index
      : items.findIndex((row) => row.id === selection.id);
  const index =
    found < 0
      ? Math.max(0, Math.min(selection.index, items.length - 1))
      : found;
  return {
    index,
    item: items[index],
    select,
    selectIndex: (i: number) => select(items[i].id, i),
    add(next: T) {
      change([...items, next]);
      select(next.id, items.length);
    },
    edit(next: T) {
      change(items.map((item, i) => (i === index ? next : item)));
      select(next.id, index);
    },
    remove() {
      const next = items.filter((_, i) => i !== index);
      const position = Math.max(0, Math.min(index, next.length - 1));
      change(next);
      select(next[position]?.id ?? "", position);
    },
  };
}

export function SplitPane({
  title,
  items,
  index,
  onSelect,
  add,
  actions,
  onRemove,
  empty,
  icon,
  children,
}: {
  title: string;
  items: {
    id: string;
    name?: string;
    subtitle?: string;
    status: InstanceStatus;
  }[];
  index: number;
  onSelect: (index: number) => void;
  add: ReactNode;
  actions?: ReactNode;
  onRemove?: () => void;
  empty: string;
  icon: LucideIcon;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const row = items[index];
  return (
    <section className="settings-split">
      <header>
        <h2>{title}</h2>
        {add}
      </header>
      {row ? (
        <div className="settings-split-body">
          <nav aria-label={t("collection.list", { title })}>
            {items.map((item, i) => (
              <button
                type="button"
                key={i}
                aria-current={i === index ? "true" : undefined}
                onClick={() => onSelect(i)}
                title={[item.id, item.subtitle, item.status.label]
                  .filter(Boolean)
                  .join(" · ")}
              >
                <i className="instance-dot" data-tone={item.status.tone} />
                <span>
                  <strong>
                    {item.name || item.id || t("collection.unnamed")}
                  </strong>
                  {item.subtitle && <small>{item.subtitle}</small>}
                </span>
              </button>
            ))}
          </nav>
          <section className="settings-split-detail">
            <header>
              <div className="instance-heading">
                <h3>{row.name || row.id || t("collection.new")}</h3>
                <small>
                  <i className="instance-dot" data-tone={row.status.tone} />
                  {row.status.label}
                </small>
              </div>
              <div className="instance-tools">
                {actions}
                {onRemove && (
                  <IconButton
                    className="work-danger"
                    label={t("collection.remove")}
                    onClick={onRemove}
                  >
                    <Trash2 size={15} />
                  </IconButton>
                )}
              </div>
            </header>
            <div key={index}>{children}</div>
          </section>
        </div>
      ) : (
        <EmptyState icon={icon} text={empty} />
      )}
    </section>
  );
}
