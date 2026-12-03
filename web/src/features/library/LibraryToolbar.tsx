import type { InputHTMLAttributes, ReactNode } from "react";
import { Search } from "lucide-react";

export function LibraryToolbar({
  selector,
  action,
  search,
  onSearch,
}: {
  selector: ReactNode;
  action?: ReactNode;
  search: Pick<
    InputHTMLAttributes<HTMLInputElement>,
    "value" | "onChange" | "placeholder" | "maxLength" | "aria-label"
  >;
  onSearch: () => void;
}) {
  return (
    <div className="library-toolbar">
      {selector}
      <form
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          onSearch();
        }}
      >
        <Search size={16} aria-hidden="true" />
        <input type="search" enterKeyHint="search" {...search} />
      </form>
      {action}
    </div>
  );
}

export function LibraryFilters({
  children,
  summary,
}: {
  children?: ReactNode;
  summary?: ReactNode;
}) {
  return (
    <div className="library-filter-row">
      {children}
      {summary && <small>{summary}</small>}
    </div>
  );
}
