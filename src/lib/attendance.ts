/** Office hours, lateness and what a day counts as. Times are Dhaka clock times; Dhaka has no summer time. */
import { BUSINESS_TIME_ZONE } from "./fiscal-year.ts";
import type { Lang } from "./i18n.ts";

export type OfficeHours = {
  /** "09:00" */
  startTime: string;
  endTime: string;
  graceMinutes: number;
  /** 0 is Sunday, 5 is Friday. */
  daysOff: number[];
};

/** Used until an Admin sets the company's own hours. */
export const DEFAULT_HOURS: OfficeHours = { startTime: "09:00", endTime: "18:00", graceMinutes: 15, daysOff: [5] };

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

const CLOCK = /^([01]\d|2[0-3]):([0-5]\d)$/;
export const isClockTime = (value: string): boolean => CLOCK.test(value);

/** "09:30" → 570. */
export function clockMinutes(clock: string): number {
  const match = CLOCK.exec(clock);
  if (!match) throw new TypeError(`Expected a time like 09:30, got "${clock}"`);
  return Number(match[1]) * 60 + Number(match[2]);
}

/** Minutes since midnight in Dhaka. */
export function minutesInDhaka(instant: Date): number {
  return clockMinutes(toClock(instant));
}

/** An instant as "09:04" in Dhaka, for time inputs. */
export function toClock(instant: Date): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: BUSINESS_TIME_ZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(instant);
}

/** "2027-01-02" and "09:30" in Dhaka → the instant. */
export function atDhaka(date: string, clock: string): Date {
  clockMinutes(clock);
  return new Date(`${date}T${clock}:00+06:00`);
}

/** "9:04 AM", with ordinary digits in both languages. */
export function formatClock(instant: Date, lang: Lang): string {
  return new Intl.DateTimeFormat(lang === "bn" ? "bn-BD-u-nu-latn" : "en-US", {
    timeZone: BUSINESS_TIME_ZONE,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(instant);
}

/** Minutes past the office start, or 0 when inside the grace time. */
export function lateBy(checkIn: Date, hours: OfficeHours): number {
  const late = minutesInDhaka(checkIn) - clockMinutes(hours.startTime);
  return late > hours.graceMinutes ? late : 0;
}

export const weekdayOf = (date: string): number => new Date(`${date}T00:00:00Z`).getUTCDay();

export type DayState = "present" | "late" | "absent" | "off" | "holiday" | "expected" | "none";

/**
 * What a person's day counts as. Nobody is absent before `since` (the day they were first expected),
 * on a day off, or today: today they are still expected.
 */
export function dayState(input: {
  date: string;
  today: string;
  since: string | null;
  record: { lateMinutes: number } | null | undefined;
  holiday: boolean;
  hours: OfficeHours;
}): DayState {
  const { date, today, since, record, holiday, hours } = input;
  if (record) return record.lateMinutes > 0 ? "late" : "present";
  if (holiday) return "holiday";
  if (hours.daysOff.includes(weekdayOf(date))) return "off";
  if (date > today || !since || date < since) return "none";
  return date === today ? "expected" : "absent";
}

/** All dates of a month given as "2027-01". */
export function datesOfMonth(month: string): string[] {
  const [year, number] = month.split("-").map(Number);
  const days = new Date(Date.UTC(year, number, 0)).getUTCDate();
  return Array.from({ length: days }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
}

export const isMonth = (value: string | undefined): value is string => /^20\d{2}-(0[1-9]|1[0-2])$/.test(value ?? "");

export function addMonths(month: string, by: number): string {
  const [year, number] = month.split("-").map(Number);
  return new Date(Date.UTC(year, number - 1 + by, 1)).toISOString().slice(0, 7);
}

/** Time between two instants in whole minutes, split for "{h} h {m} min". */
export function worked(from: Date, to: Date): { h: number; m: number } {
  const minutes = Math.max(0, Math.floor((to.getTime() - from.getTime()) / 60_000));
  return { h: Math.floor(minutes / 60), m: minutes % 60 };
}
