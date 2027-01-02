import { test } from "node:test";
import assert from "node:assert/strict";
import { addMonths, atDhaka, datesOfMonth, dayState, DEFAULT_HOURS, formatClock, isClockTime, isMonth, lateBy, toClock, worked } from "./attendance.ts";

const hours = { ...DEFAULT_HOURS, startTime: "09:00", graceMinutes: 15, daysOff: [5] };

test("clock times are Dhaka's, wherever the server runs", () => {
  const nine = atDhaka("2027-01-02", "09:04");
  assert.equal(nine.toISOString(), "2027-01-02T03:04:00.000Z");
  assert.equal(toClock(nine), "09:04");
  assert.equal(formatClock(nine, "en").replace(/\s/g, " "), "9:04 AM");
  assert.equal(toClock(atDhaka("2027-01-02", "00:05")), "00:05");
  for (const bad of ["24:00", "9:00", "09:60", ""]) assert.equal(isClockTime(bad), false, bad);
});

test("late counts from the office start, once the grace time is over", () => {
  const at = (clock: string) => lateBy(atDhaka("2027-01-02", clock), hours);
  assert.equal(at("08:40"), 0);
  assert.equal(at("09:15"), 0);
  assert.equal(at("09:16"), 16);
  assert.equal(at("10:30"), 90);
});

test("a day is absent only when the person was expected and did not come", () => {
  // 2027-01-01 is a Friday.
  const state = (date: string, more: Partial<Parameters<typeof dayState>[0]> = {}) =>
    dayState({ date, today: "2027-01-06", since: "2027-01-03", record: null, holiday: false, hours, ...more });
  assert.equal(state("2027-01-04"), "absent");
  assert.equal(state("2027-01-01", { since: "2026-12-01" }), "off");
  assert.equal(state("2027-01-02"), "none");
  assert.equal(state("2027-01-04", { since: null }), "none");
  assert.equal(state("2027-01-04", { holiday: true }), "holiday");
  assert.equal(state("2027-01-06"), "expected");
  assert.equal(state("2027-01-07"), "none");
  assert.equal(state("2027-01-01", { record: { lateMinutes: 0 } }), "present");
  assert.equal(state("2027-01-04", { record: { lateMinutes: 20 } }), "late");
});

test("months and worked time", () => {
  assert.equal(datesOfMonth("2028-02").length, 29);
  assert.equal(addMonths("2027-01", -1), "2026-12");
  assert.equal(addMonths("2026-12", 1), "2027-01");
  assert.equal(isMonth("2027-13"), false);
  assert.deepEqual(worked(atDhaka("2027-01-02", "09:04"), atDhaka("2027-01-02", "18:10")), { h: 9, m: 6 });
});
