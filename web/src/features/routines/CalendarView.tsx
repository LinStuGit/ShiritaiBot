import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import * as Popover from "@radix-ui/react-popover";
import type { RoutineRecord } from "../../api/types";
import { currentLocale } from "../../i18n";
import {
  dayKey,
  keyToUtc,
  monthGrid,
  routineDays,
  sortByDue,
  weekdayNames,
} from "../../lib/routineCalendar";
import { IconButton } from "../../ui/workspace";
import { RoutineList, type RoutineListProps } from "./RoutineList";

export function CalendarView({ rows, ...rest }: RoutineListProps) {
  const { t } = useTranslation("routine");
  const today = dayKey(new Date())!;
  const [month, setMonth] = useState(() => keyToUtc(today.slice(0, 7) + "-01"));
  const year = month.getUTCFullYear(),
    index = month.getUTCMonth();
  const byDay = useMemo(() => {
    const grouped = new Map<string, RoutineRecord[]>();
    for (const row of [...rows].sort(sortByDue))
      for (const date of routineDays(row)) {
        const items = grouped.get(date);
        if (items) items.push(row);
        else grouped.set(date, [row]);
      }
    return grouped;
  }, [rows]);
  const unscheduled = rows.filter((row) => !row.due);
  return (
    <>
      <header className="schedule-month">
        <strong>
          {new Intl.DateTimeFormat(currentLocale(), {
            month: "long",
            year: "numeric",
            timeZone: "UTC",
          }).format(month)}
        </strong>
        <IconButton
          label={t("prevMonth")}
          onClick={() => setMonth(new Date(Date.UTC(year, index - 1, 1)))}
        >
          <ChevronLeft size={16} />
        </IconButton>
        <button onClick={() => setMonth(keyToUtc(today.slice(0, 7) + "-01"))}>
          {t("today")}
        </button>
        <IconButton
          label={t("nextMonth")}
          onClick={() => setMonth(new Date(Date.UTC(year, index + 1, 1)))}
        >
          <ChevronRight size={16} />
        </IconButton>
      </header>
      <div className="schedule-grid">
        {weekdayNames(currentLocale() === "zh-CN" ? "narrow" : "short").map(
          (day, i) => (
            <small key={i}>{day}</small>
          ),
        )}
        {monthGrid(year, index).map((date) => {
          const items = byDay.get(date) ?? [];
          const visible = items.filter((row) => row.kind !== "course");
          return (
            <Popover.Root key={date}>
              <Popover.Trigger asChild>
                <button
                  className="schedule-date"
                  data-outside={keyToUtc(date).getUTCMonth() !== index}
                  aria-current={date === today ? "date" : undefined}
                  aria-label={t("dayLabel", { day: date, count: items.length })}
                >
                  <b>{Number(date.slice(-2))}</b>
                  {visible.slice(0, 2).map((row) => (
                    <span key={row.id}>{row.title}</span>
                  ))}
                  {visible.length > 2 && <small>+{visible.length - 2}</small>}
                </button>
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Content
                  className="schedule-agenda"
                  collisionPadding={8}
                  sideOffset={4}
                  aria-label={date}
                >
                  <strong>{date}</strong>
                  {items.length ? (
                    <RoutineList rows={items} {...rest} />
                  ) : (
                    <p>{t("dayEmpty")}</p>
                  )}
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>
          );
        })}
      </div>
      {unscheduled.length > 0 && (
        <section>
          <h3>{t("unscheduled")}</h3>
          <RoutineList rows={unscheduled} {...rest} />
        </section>
      )}
    </>
  );
}
