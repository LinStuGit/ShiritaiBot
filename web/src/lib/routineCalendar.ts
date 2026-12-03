import type { RoutineRecord } from "../api/types";
import { currentLocale } from "../i18n";
import { dateFormat } from "./utils";

/** Monday-first weekday names in the interface language. */
export function weekdayNames(width: "narrow" | "short") {
  const format = new Intl.DateTimeFormat(currentLocale(), {
    weekday: width,
    timeZone: "UTC",
  });
  // 1 January 2024 was a Monday.
  return Array.from({ length: 7 }, (_, i) =>
    format.format(Date.UTC(2024, 0, 1 + i)),
  );
}
export const DEFAULT_SESSION = "web:owner";
export const LEGACY_SCOPE = "owner";
/** Guard against runaway multi-day events. */
const MAX_SPAN_DAYS = 62;

const dayKeyFormat = () =>
  dateFormat({ year: "numeric", month: "2-digit", day: "2-digit" }, "en-CA");
const clockFormat = () =>
  dateFormat({ hour: "2-digit", minute: "2-digit", hour12: false });

/** "YYYY-MM-DD" of the instant in the dashboard time zone. */
export function dayKey(value: string | Date): string | null {
  const date = typeof value === "string" ? new Date(value) : value;
  return Number.isNaN(date.getTime()) ? null : dayKeyFormat().format(date);
}

export function clock(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : clockFormat().format(date);
}

/** Calendar arithmetic on date-only keys, done in UTC so DST never bites. */
export function keyToUtc(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function utcToKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function addDays(key: string, days: number): string {
  const date = keyToUtc(key);
  date.setUTCDate(date.getUTCDate() + days);
  return utcToKey(date);
}

export function isDone(row: RoutineRecord): boolean {
  return row.status === "completed" || row.status === "cancelled";
}

/** Every day key a routine occupies (events with an end span several days). */
export function routineDays(row: RoutineRecord): string[] {
  if (!row.due) return [];
  const start = dayKey(row.due);
  if (!start) return [];
  const end = row.end ? dayKey(row.end) : null;
  const days = [start];
  if (end && end > start) {
    let cursor = start;
    while (cursor < end && days.length < MAX_SPAN_DAYS) {
      cursor = addDays(cursor, 1);
      days.push(cursor);
    }
  }
  return days;
}

/** 6×7 grid of day keys covering the month, weeks starting on Monday. */
export function monthGrid(year: number, month: number): string[] {
  const first = new Date(Date.UTC(year, month, 1));
  const offset = (first.getUTCDay() + 6) % 7;
  const start = addDays(utcToKey(first), -offset);
  return Array.from({ length: 42 }, (_, index) => addDays(start, index));
}

export function sortByDue(a: RoutineRecord, b: RoutineRecord): number {
  return (a.due ?? "").localeCompare(b.due ?? "");
}
