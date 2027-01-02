/** The attendance book: who came when, the month's register, and what an Admin sets or corrects. */
import { DEFAULT_HOURS, atDhaka, clockMinutes, datesOfMonth, dayState, isClockTime, lateBy, toClock, weekdayOf, type DayState, type OfficeHours } from "../../lib/attendance.ts";
import { fromDbDate, toDbDate } from "../../lib/dates.ts";
import { toBusinessDate } from "../../lib/fiscal-year.ts";
import { can } from "../../lib/permissions.ts";
import { writeAudit } from "../ledger/audit.ts";
import { LedgerError } from "../ledger/errors.ts";
import type { Actor, Db, Tx } from "../ledger/types.ts";
import { expectedSince } from "./faces.ts";

function requireManager(actor: Actor) {
  if (!can(actor.roles, "attendance.manage")) throw new LedgerError("NOT_ALLOWED", "Only an Admin can change attendance.");
}

export async function officeHours(db: Db | Tx, companyId: string): Promise<OfficeHours> {
  const row = await db.attendanceSettings.findUnique({ where: { companyId } });
  return row ? { startTime: row.startTime, endTime: row.endTime, graceMinutes: row.graceMinutes, daysOff: row.daysOff } : DEFAULT_HOURS;
}

/** Minutes late for an arrival. Coming in on a day off or a holiday is never late. */
export async function latenessOf(db: Db | Tx, companyId: string, date: string, checkIn: Date): Promise<number> {
  const hours = await officeHours(db, companyId);
  if (hours.daysOff.includes(weekdayOf(date))) return 0;
  const holiday = await db.holiday.findUnique({ where: { companyId_date: { companyId, date: toDbDate(date) } } });
  return holiday ? 0 : lateBy(checkIn, hours);
}

export async function saveOfficeHours(db: Db, companyId: string, input: OfficeHours, actor: Actor): Promise<void> {
  requireManager(actor);
  if (!isClockTime(input.startTime) || !isClockTime(input.endTime)) throw new LedgerError("INVALID_INPUT", "Enter the start and end times.");
  if (clockMinutes(input.endTime) <= clockMinutes(input.startTime)) throw new LedgerError("INVALID_INPUT", "The office has to end after it starts.");
  if (!Number.isInteger(input.graceMinutes) || input.graceMinutes < 0 || input.graceMinutes > 180) {
    throw new LedgerError("INVALID_INPUT", "Enter the grace time in minutes, from 0 to 180.");
  }
  const daysOff = [...new Set(input.daysOff)].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort();
  if (daysOff.length > 6) throw new LedgerError("INVALID_INPUT", "Leave at least one working day.");
  const data = { startTime: input.startTime, endTime: input.endTime, graceMinutes: input.graceMinutes, daysOff };
  await db.$transaction(async (tx) => {
    const before = await officeHours(tx, companyId);
    await tx.attendanceSettings.upsert({ where: { companyId }, create: { companyId, ...data }, update: data });
    await writeAudit(tx, { companyId, userId: actor.id, action: "UPDATE", entity: "office_hours", entityId: companyId, before, after: data });
  });
}

const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && fromDbDate(toDbDate(value)) === value;

export function listHolidays(db: Db, companyId: string, from: string) {
  return db.holiday.findMany({ where: { companyId, date: { gte: toDbDate(from) } }, orderBy: { date: "asc" } });
}

export async function addHoliday(db: Db, companyId: string, input: { date: string; name: string }, actor: Actor): Promise<void> {
  requireManager(actor);
  const name = input.name.trim();
  if (!isDate(input.date)) throw new LedgerError("INVALID_INPUT", "Choose the date.");
  if (!name || name.length > 80) throw new LedgerError("INVALID_INPUT", "Enter the holiday's name.");
  const date = toDbDate(input.date);
  await db.$transaction(async (tx) => {
    const holiday = await tx.holiday.upsert({ where: { companyId_date: { companyId, date } }, create: { companyId, date, name }, update: { name } });
    await writeAudit(tx, { companyId, userId: actor.id, action: "CREATE", entity: "holiday", entityId: holiday.id, after: { date: input.date, name } });
  });
}

export async function deleteHoliday(db: Db, companyId: string, id: string, actor: Actor): Promise<void> {
  requireManager(actor);
  await db.$transaction(async (tx) => {
    const holiday = await tx.holiday.findFirst({ where: { id, companyId } });
    if (!holiday) throw new LedgerError("NOT_FOUND", "Holiday not found.");
    await tx.holiday.delete({ where: { id } });
    await writeAudit(tx, { companyId, userId: actor.id, action: "DELETE", entity: "holiday", entityId: id, before: { date: fromDbDate(holiday.date), name: holiday.name } });
  });
}

/**
 * Admin: enters or corrects a day by hand, for a camera that failed, someone who does not use their
 * face, or a forgotten check-out. An empty arrival removes the day. The reason is kept.
 */
export async function correctDay(
  db: Db,
  input: { companyId: string; userId: string; date: string; checkIn: string; checkOut: string; note: string },
  actor: Actor,
  now = new Date(),
): Promise<void> {
  requireManager(actor);
  const { companyId, userId } = input;
  const note = input.note.trim();
  if (!isDate(input.date)) throw new LedgerError("INVALID_INPUT", "Choose the date.");
  if (input.date > toBusinessDate(now)) throw new LedgerError("INVALID_INPUT", "That day has not come yet.");
  if (!note || note.length > 200) throw new LedgerError("INVALID_INPUT", "Write a short reason.");
  if ((input.checkIn && !isClockTime(input.checkIn)) || (input.checkOut && !isClockTime(input.checkOut))) {
    throw new LedgerError("INVALID_INPUT", "Enter the time as hours and minutes.");
  }
  if (input.checkOut && !input.checkIn) throw new LedgerError("INVALID_INPUT", "Enter the arrival time as well.");
  const date = toDbDate(input.date);
  const key = { companyId_userId_date: { companyId, userId, date } };
  await db.$transaction(async (tx) => {
    const person = await tx.user.findFirst({ where: { id: userId, roles: { some: { companyId } } } });
    if (!person) throw new LedgerError("NOT_FOUND", "Choose the person.");
    const old = await tx.attendanceDay.findUnique({ where: key });
    const before = old ? { checkIn: toClock(old.checkInAt), checkOut: old.checkOutAt ? toClock(old.checkOutAt) : null } : undefined;
    const audit = { companyId, userId: actor.id, entity: "attendance", entityId: userId, reason: note, before } as const;
    if (!input.checkIn) {
      if (!old) throw new LedgerError("INVALID_INPUT", "Enter the arrival time.");
      await tx.attendanceDay.delete({ where: key });
      await writeAudit(tx, { ...audit, action: "DELETE", after: { date: input.date } });
      return;
    }
    // A time left as it was keeps its seconds and how it was taken.
    const keepIn = old && toClock(old.checkInAt) === input.checkIn;
    const keepOut = old?.checkOutAt && toClock(old.checkOutAt) === input.checkOut;
    const checkInAt = keepIn ? old.checkInAt : atDhaka(input.date, input.checkIn);
    const checkOutAt = !input.checkOut ? null : keepOut ? old.checkOutAt : atDhaka(input.date, input.checkOut);
    if (checkOutAt && checkOutAt < checkInAt) throw new LedgerError("INVALID_INPUT", "The leaving time is before the arrival.");
    if (checkInAt > now || (checkOutAt && checkOutAt > now)) throw new LedgerError("INVALID_INPUT", "That time has not come yet.");
    const data = {
      checkInAt,
      checkInBy: keepIn ? old.checkInBy : ("ADMIN" as const),
      checkOutAt,
      checkOutBy: !checkOutAt ? null : keepOut ? old.checkOutBy : ("ADMIN" as const),
      lateMinutes: keepIn ? old.lateMinutes : await latenessOf(tx, companyId, input.date, checkInAt),
      note,
    };
    await tx.attendanceDay.upsert({ where: key, create: { companyId, userId, date, ...data }, update: data });
    await writeAudit(tx, { ...audit, action: old ? "UPDATE" : "CREATE", after: { date: input.date, checkIn: input.checkIn, checkOut: input.checkOut || null } });
  });
}

export type RegisterDay = { date: string; state: DayState; checkInAt: Date | null; checkOutAt: Date | null; lateMinutes: number; byAdmin: boolean; note: string | null };
export type RegisterRow = { id: string; name: string; active: boolean; days: RegisterDay[]; present: number; late: number; absent: number };

/** Everyone's month, day by day. People who left stay in the months they worked. */
export async function monthRegister(db: Db, companyId: string, month: string, today: string) {
  const dates = datesOfMonth(month);
  const range = { gte: toDbDate(dates[0]), lte: toDbDate(dates[dates.length - 1]) };
  const [hours, holidays, records, since] = await Promise.all([
    officeHours(db, companyId),
    db.holiday.findMany({ where: { companyId, date: range } }),
    db.attendanceDay.findMany({ where: { companyId, date: range } }),
    expectedSince(db, companyId),
  ]);
  const people = await db.user.findMany({
    where: { OR: [{ active: true, roles: { some: { companyId } } }, { id: { in: records.map((r) => r.userId) } }] },
    orderBy: { name: "asc" },
    select: { id: true, name: true, active: true },
  });
  const holidayNames = new Map(holidays.map((h) => [fromDbDate(h.date), h.name]));
  const byKey = new Map(records.map((r) => [`${r.userId} ${fromDbDate(r.date)}`, r]));
  const rows: RegisterRow[] = people.map((person) => {
    const days = dates.map((date): RegisterDay => {
      const record = byKey.get(`${person.id} ${date}`);
      return {
        date,
        state: dayState({ date, today, since: person.active ? (since.get(person.id) ?? null) : null, record, holiday: holidayNames.has(date), hours }),
        checkInAt: record?.checkInAt ?? null,
        checkOutAt: record?.checkOutAt ?? null,
        lateMinutes: record?.lateMinutes ?? 0,
        byAdmin: record?.checkInBy === "ADMIN" || record?.checkOutBy === "ADMIN",
        note: record?.note ?? null,
      };
    });
    const count = (...states: DayState[]) => days.filter((d) => states.includes(d.state)).length;
    return { ...person, days, present: count("present", "late"), late: count("late"), absent: count("absent") };
  });
  return { dates, hours, holidayNames, rows };
}
