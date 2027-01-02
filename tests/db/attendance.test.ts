import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { atDhaka } from "../../src/lib/attendance.ts";
import type { FaceMove, PoseSample } from "../../src/lib/face-match.ts";
import { addHoliday, correctDay, monthRegister, saveOfficeHours } from "../../src/modules/attendance/days.ts";
import { checkWithFace, faceStatus, forgetOldChecks, listFaces, registerFace, removeOwnFace, resetFace, startFaceCheck, type FacePurpose } from "../../src/modules/attendance/faces.ts";
import { LedgerError, type LedgerErrorCode } from "../../src/modules/ledger/errors.ts";
import type { Actor } from "../../src/modules/ledger/types.ts";
import { setUserActive } from "../../src/modules/users/service.ts";
import { createTestCompany, db } from "./helpers.ts";

before(() => {
  process.env.BETTER_AUTH_SECRET ??= "test-only-secret-0123456789abcdef";
});
after(async () => {
  await db.$disconnect();
});

async function rejectsWith(promise: Promise<unknown>, code: LedgerErrorCode, message?: RegExp) {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof LedgerError, `expected a LedgerError, got ${String(error)}`);
    assert.equal(error.code, code, error.message);
    if (message) assert.match(error.message, message);
    return true;
  });
}

/** A made-up face; `who` moves it far from the others, and every picture differs a little. */
let picture = 0;
const face = (who: number) => {
  picture += 1;
  return Array.from({ length: 128 }, (_, i) => 0.05 + (i === who ? 0.9 : 0) + (i === 127 ? (picture % 50) * 0.002 : 0));
};
const POSES: Record<FaceMove, [number, number]> = { LEFT: [0.4, 0.1], RIGHT: [-0.4, 0.1], MOUTH: [0, 0.5] };

function looksFor(moves: FaceMove[]): PoseSample[] {
  const poses: [number, number][] = [[0, 0], [0, 0], [0, 0], ...moves.flatMap((m): [number, number][] => [POSES[m], [0, 0]])];
  return poses.map(([turn, mouth], i) => ({ t: i * 250, turn, mouth }));
}

const later = (at: Date, seconds: number) => new Date(at.getTime() + seconds * 1000);

/** A whole check by `actor`, showing the face of `who`. */
async function show(companyId: string, actor: Actor, purpose: FacePurpose, who: number, at: Date) {
  const { checkId, moves } = await startFaceCheck(db, { companyId, purpose }, actor, at);
  const evidence = { checkId, faces: Array.from({ length: moves.length + 1 }, () => face(who)), looks: looksFor(moves) };
  return purpose === "REGISTER"
    ? registerFace(db, { companyId, consent: true, evidence }, actor, later(at, 5))
    : checkWithFace(db, { companyId, evidence }, actor, later(at, 5));
}

// 2027-01-04 is a Monday.
const MONDAY = "2027-01-04";
const at = (clock: string, date = MONDAY) => atDhaka(date, clock);

describe("attendance by face", () => {
  test("every role registers once, then checks in and out with the server's time", async () => {
    const c = await createTestCompany();
    for (const [who, actor] of [c.admin, c.accountant, c.assistant, c.auditor].entries()) {
      await rejectsWith(startFaceCheck(db, { companyId: c.companyId, purpose: "CHECK_IN" }, actor, at("08:50")), "INVALID_STATUS", /Register/);
      assert.equal((await show(c.companyId, actor, "REGISTER", who, at("08:50"))).ok, true);
      assert.equal(await faceStatus(db, c.companyId, actor.id), "ready");
      const arrived = await show(c.companyId, actor, "CHECK_IN", who, at("09:20"));
      assert.ok(arrived.ok && arrived.lateMinutes === 20);
      await rejectsWith(startFaceCheck(db, { companyId: c.companyId, purpose: "CHECK_IN" }, actor, at("09:30")), "INVALID_STATUS", /already/);
      assert.equal((await show(c.companyId, actor, "CHECK_OUT", who, at("18:05"))).ok, true);
    }
    const { rows } = await monthRegister(db, c.companyId, "2027-01", "2027-01-05");
    const row = rows.find((r) => r.id === c.auditor.id)!;
    assert.deepEqual([row.present, row.late, row.absent], [1, 1, 0]);
    assert.equal(row.days[3].checkOutAt?.toISOString(), later(at("18:05"), 5).toISOString());
  });

  test("another person's face does not check in, and misses slow down then stop", async () => {
    const c = await createTestCompany();
    await show(c.companyId, c.assistant, "REGISTER", 1, at("08:50"));
    for (let i = 0; i < 5; i++) {
      const outcome = await show(c.companyId, c.assistant, "CHECK_IN", 2, later(at("09:00"), i * 10));
      assert.ok(!outcome.ok && /does not look like/.test(outcome.message));
    }
    await rejectsWith(startFaceCheck(db, { companyId: c.companyId, purpose: "CHECK_IN" }, c.assistant, later(at("09:00"), 50)), "NOT_ALLOWED", /half a minute/);
    for (let i = 0; i < 15; i++) await show(c.companyId, c.assistant, "CHECK_IN", 2, later(at("09:05"), i * 40));
    await rejectsWith(startFaceCheck(db, { companyId: c.companyId, purpose: "CHECK_IN" }, c.assistant, at("10:00")), "NOT_ALLOWED", /Admin/);
    assert.equal(await db.attendanceDay.count({ where: { companyId: c.companyId } }), 0);
  });

  test("a check works once, for its owner, in time, and only with the moves it asked for", async () => {
    const c = await createTestCompany();
    await show(c.companyId, c.assistant, "REGISTER", 1, at("08:50"));
    const start = () => startFaceCheck(db, { companyId: c.companyId, purpose: "CHECK_IN" }, c.assistant, at("09:00"));
    const evidence = (check: { checkId: string; moves: FaceMove[] }) => ({ checkId: check.checkId, faces: [face(1), face(1), face(1)], looks: looksFor(check.moves) });
    const send = (e: ReturnType<typeof evidence>, seconds = 5, actor: Actor = c.assistant) => checkWithFace(db, { companyId: c.companyId, evidence: e }, actor, later(at("09:00"), seconds));

    await rejectsWith(send(evidence(await start()), 95), "INVALID_STATUS", /too long/);
    await rejectsWith(send(evidence(await start()), 5, c.accountant), "INVALID_STATUS");

    const still = evidence(await start());
    assert.equal((await send({ ...still, looks: looksFor([]).concat({ t: 5000, turn: 0, mouth: 0 }) })).ok, false);
    await rejectsWith(send(still), "INVALID_STATUS");

    const copied = face(1);
    assert.equal((await send({ ...evidence(await start()), faces: [copied, copied, copied] })).ok, false);
    assert.equal((await send(evidence(await start()))).ok, true);
  });

  test("faces are stored encrypted, need consent, and the same face on two logins is shown to the Admin", async () => {
    const c = await createTestCompany();
    const check = await startFaceCheck(db, { companyId: c.companyId, purpose: "REGISTER" }, c.assistant, at("08:50"));
    await rejectsWith(registerFace(db, { companyId: c.companyId, consent: false, evidence: { checkId: check.checkId, faces: [], looks: [] } }, c.assistant, at("08:50")), "INVALID_INPUT");
    await show(c.companyId, c.assistant, "REGISTER", 1, at("08:50"));
    await show(c.companyId, c.accountant, "REGISTER", 1, at("08:55"));
    await show(c.companyId, c.auditor, "REGISTER", 2, at("08:55"));
    const people = await listFaces(db, c.companyId);
    assert.equal(people.find((p) => p.id === c.accountant.id)?.sameFaceAs, "ACCOUNTS_ASSISTANT");
    assert.equal(people.find((p) => p.id === c.auditor.id)?.sameFaceAs, null);
    assert.ok(!JSON.stringify(people).includes("templates"));
    const row = await db.faceProfile.findUniqueOrThrow({ where: { userId: c.auditor.id } });
    assert.equal(row.consentVersion, "2027-01");
    // A row copied onto another login cannot be read there.
    await db.faceProfile.update({ where: { userId: c.accountant.id }, data: { templates: row.templates } });
    assert.equal(await faceStatus(db, c.companyId, c.accountant.id), "none");
  });

  test("a face can be taken back; registering again needs an Admin", async () => {
    const c = await createTestCompany();
    await show(c.companyId, c.assistant, "REGISTER", 1, at("08:50"));
    await rejectsWith(startFaceCheck(db, { companyId: c.companyId, purpose: "REGISTER" }, c.assistant, at("08:55")), "INVALID_STATUS", /already/);
    await removeOwnFace(db, c.companyId, c.assistant);
    assert.equal((await db.faceProfile.findUniqueOrThrow({ where: { userId: c.assistant.id } })).templates, null);
    await rejectsWith(startFaceCheck(db, { companyId: c.companyId, purpose: "REGISTER" }, c.assistant, at("09:00")), "INVALID_STATUS", /allow/);
    await rejectsWith(resetFace(db, c.companyId, c.assistant.id, c.accountant), "NOT_ALLOWED");
    await resetFace(db, c.companyId, c.assistant.id, c.admin);
    assert.equal((await show(c.companyId, c.assistant, "REGISTER", 1, at("09:10"))).ok, true);
    await setUserActive(db, c.assistant.id, c.companyId, false, c.admin);
    assert.equal(await db.faceProfile.count({ where: { userId: c.assistant.id } }), 0);
  });

  test("old checks are forgotten", async () => {
    const c = await createTestCompany();
    await startFaceCheck(db, { companyId: c.companyId, purpose: "REGISTER" }, c.assistant, new Date("2020-01-01T03:00:00Z"));
    assert.ok((await forgetOldChecks(db, new Date("2020-02-15T03:00:00Z"))) >= 1);
  });
});

describe("the Admin's side", () => {
  const now = at("20:00", "2027-01-06");
  const day = (companyId: string, userId: string, more: Partial<Parameters<typeof correctDay>[1]> = {}) => ({ companyId, userId, date: MONDAY, checkIn: "09:40", checkOut: "18:00", note: "Camera broken", ...more });

  test("enters, corrects and removes a day, with a reason and an audit entry", async () => {
    const c = await createTestCompany();
    await rejectsWith(correctDay(db, day(c.companyId, c.auditor.id), c.accountant, now), "NOT_ALLOWED");
    await correctDay(db, day(c.companyId, c.auditor.id), c.admin, now);
    const read = () => db.attendanceDay.findFirst({ where: { companyId: c.companyId, userId: c.auditor.id } });
    assert.equal((await read())?.lateMinutes, 40);
    await correctDay(db, day(c.companyId, c.auditor.id, { checkIn: "09:00", checkOut: "" }), c.admin, now);
    assert.deepEqual([(await read())?.lateMinutes, (await read())?.checkOutAt], [0, null]);
    await correctDay(db, day(c.companyId, c.auditor.id, { checkIn: "", checkOut: "" }), c.admin, now);
    assert.equal(await read(), null);
    assert.equal(await db.auditLog.count({ where: { companyId: c.companyId, entity: "attendance" } }), 3);
    for (const bad of [{ note: " " }, { checkOut: "08:00" }, { date: "2027-01-07" }, { date: "2027-02-31" }, { checkIn: "" }, { date: "2027-01-06", checkOut: "21:00" }]) {
      await rejectsWith(correctDay(db, day(c.companyId, c.auditor.id, bad), c.admin, now), "INVALID_INPUT");
    }
  });

  test("office hours and holidays decide who is late or absent", async () => {
    const c = await createTestCompany();
    const hours = { startTime: "10:00", endTime: "19:00", graceMinutes: 0, daysOff: [5, 6] };
    await rejectsWith(saveOfficeHours(db, c.companyId, hours, c.accountant), "NOT_ALLOWED");
    await rejectsWith(saveOfficeHours(db, c.companyId, { ...hours, endTime: "09:00" }, c.admin), "INVALID_INPUT");
    await rejectsWith(saveOfficeHours(db, c.companyId, { ...hours, graceMinutes: NaN }, c.admin), "INVALID_INPUT");
    await saveOfficeHours(db, c.companyId, hours, c.admin);
    await addHoliday(db, c.companyId, { date: "2027-01-05", name: "Office picnic" }, c.admin);
    await correctDay(db, day(c.companyId, c.auditor.id, { checkIn: "10:00", checkOut: "19:00" }), c.admin, at("20:00", "2027-01-10"));
    // Coming in on a holiday or a day off is never late.
    for (const date of ["2027-01-05", "2027-01-08"]) await correctDay(db, day(c.companyId, c.accountant.id, { date, checkIn: "12:00", checkOut: "" }), c.admin, at("20:00", "2027-01-10"));
    assert.deepEqual((await db.attendanceDay.findMany({ where: { companyId: c.companyId, userId: c.accountant.id } })).map((d) => d.lateMinutes), [0, 0]);
    const { rows, holidayNames } = await monthRegister(db, c.companyId, "2027-01", "2027-01-10");
    const row = rows.find((r) => r.id === c.auditor.id)!;
    assert.deepEqual(row.days.slice(2, 10).map((d) => d.state), ["none", "present", "holiday", "absent", "absent", "off", "off", "expected"]);
    assert.equal(holidayNames.get("2027-01-05"), "Office picnic");
    assert.equal(rows.find((r) => r.id === c.admin.id)!.absent, 0);
  });
});
