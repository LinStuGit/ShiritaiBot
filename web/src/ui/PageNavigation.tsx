import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { IconButton } from "./workspace";

export const PAGE_SIZE = 20;

export function PageNavigation({
  label,
  page,
  total,
  pageSize = PAGE_SIZE,
  loading,
  onChange,
}: {
  label: string;
  page: number;
  total: number;
  pageSize?: number;
  loading?: boolean;
  onChange: (page: number) => void;
}) {
  const { t } = useTranslation();
  const pages = Math.ceil(total / pageSize);
  if (pages <= 1) return null;
  const current = Math.min(page, pages);
  return (
    <nav
      className="flex items-center justify-end gap-2 tabular-nums"
      aria-label={t("pagination.region", { label })}
    >
      <small aria-live="polite">
        {t("pagination.summary", { count: total, current, pages })}
      </small>
      <IconButton
        label={t("pagination.previousLabel", { label })}
        disabled={loading || current === 1}
        onClick={() => onChange(current - 1)}
      >
        <ChevronLeft size={16} />
      </IconButton>
      <IconButton
        label={t("pagination.nextLabel", { label })}
        disabled={loading || current === pages}
        onClick={() => onChange(current + 1)}
      >
        <ChevronRight size={16} />
      </IconButton>
    </nav>
  );
}
