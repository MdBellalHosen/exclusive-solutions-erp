/**
 * Registering a face and checking in or out with it. Everyone with a login does this for themselves:
 * the face is compared only with the one registered to the person who is signed in. The server picks
 * the moves, sets the time, compares the numbers and keeps count of failures; the phone only shows
 * the camera. Pictures never reach the server.
 */
import { randomInt } from "node:crypto";
import { fromDbDate, toDbDate } from "../../lib/dates.ts";
import { openFaces, sealFaces } from "../../lib/face-crypto.ts";
import {
  CONSENT_VERSION,
  FACE_MODEL,
  FACE_MOVES,
  MATCH_DISTANCE,
  MATCH_DISTANCE_MAX,
  SAME_FACE_DISTANCE,
  facesMatch,
  isCopy,
  isFace,
  isFaceMove,
  movesFollowed,
  nearest,
  type FaceMove,
  type PoseSample,
} from "../../lib/face-match.ts";
import { toBusinessDate } from "../../lib/fiscal-year.ts";
import { can } from "../../lib/permissions.ts";
import { writeAudit } from "../ledger/audit.ts";
import { LedgerError } from "../ledger/errors.ts";
import type { Actor, Db, Tx } from "../ledger/types.ts";
import { latenessOf } from "./days.ts";

export const FACE_PURPOSES = ["REGISTER", "CHECK_IN", "CHECK_OUT"] as const;
export type FacePurpose = (typeof FACE_PURPOSES)[number];

const CHECK_LASTS_MS = 90_000;
/** After this many misses in a row, each new try waits a little. */
const MISSES_BEFORE_WAIT = 5;
const WAIT_MS = 30_000;
/** After this many misses in a day, an Admin enters the time instead. */
const MISSES_PER_DAY = 20;
const KEEP_CHECKS_DAYS = 30;

/** "none": not registered. "ready": can check in. "removed": removed by the person; an Admin has to allow a new one. */
export type FaceStatus = "none" | "ready" | "removed";

export async function faceStatus(db: Db | Tx, companyId: string, userId: string): Promise<FaceStatus> {
  const profile = await db.faceProfile.findFirst({ where: { companyId, userId } });
  if (!profile) return "none";
  if (!profile.templates) return "removed";
  // Numbers that can no longer be read or compared are as good as none: the person registers again.
  return registeredFaces(profile) ? "ready" : "none";
}

function registeredFaces(profile: { userId: string; templates: Uint8Array | null; model: string }): Float32Array[] | null {
  if (!profile.templates || profile.model !== FACE_MODEL) return null;
  return openFaces(profile.templates, profile.userId);
}

/** A random order of moves: all three to register, two to check in or out. */
function pickMoves(purpose: FacePurpose): FaceMove[] {
  const left: FaceMove[] = [...FACE_MOVES];
  const picked: FaceMove[] = [];
  while (picked.length < (purpose === "REGISTER" ? 3 : 2)) picked.push(...left.splice(randomInt(left.length), 1));
  return picked;
}

async function checkAllowed(db: Db | Tx, companyId: string, userId: string, purpose: FacePurpose, now: Date) {
  const status = await faceStatus(db, companyId, userId);
  if (purpose === "REGISTER") {
    if (status === "ready") throw new LedgerError("INVALID_STATUS", "Your face is already registered. Ask an Admin if it has to be done again.");
    if (status === "removed") throw new LedgerError("INVALID_STATUS", "You removed your face. Ask an Admin to allow registering it again.");
    return;
  }
  if (status !== "ready") throw new LedgerError("INVALID_STATUS", "Register your face first.");
  const day = await db.attendanceDay.findUnique({ where: { companyId_userId_date: { companyId, userId, date: toDbDate(toBusinessDate(now)) } } });
  if (purpose === "CHECK_IN" && day) throw new LedgerError("INVALID_STATUS", "You have already checked in today.");
  if (purpose === "CHECK_OUT" && !day) throw new LedgerError("INVALID_STATUS", "Check in first.");
}

/** Begins a check: the moves to make, valid once and for a short time. */
export async function startFaceCheck(
  db: Db,
  input: { companyId: string; purpose: FacePurpose },
  actor: Actor,
  now = new Date(),
): Promise<{ checkId: string; moves: FaceMove[] }> {
  const { companyId, purpose } = input;
  await checkAllowed(db, companyId, actor.id, purpose, now);
  const misses = await db.faceCheck.findMany({
    where: { companyId, userId: actor.id, usedAt: { not: null }, createdAt: { gte: new Date(now.getTime() - 24 * 3_600_000) } },
    orderBy: { createdAt: "desc" },
    select: { passed: true, usedAt: true },
    take: 200,
  });
  if (misses.filter((c) => c.passed === false).length >= MISSES_PER_DAY) {
    throw new LedgerError("NOT_ALLOWED", "Too many tries today. Ask an Admin to enter your time.");
  }
  const inARow = misses.findIndex((c) => c.passed !== false);
  if ((inARow === -1 ? misses.length : inARow) >= MISSES_BEFORE_WAIT && now.getTime() - misses[0].usedAt!.getTime() < WAIT_MS) {
    throw new LedgerError("NOT_ALLOWED", "Several tries did not match. Wait half a minute, then try again.");
  }
  const moves = pickMoves(purpose);
  const check = await db.faceCheck.create({
    data: { companyId, userId: actor.id, purpose, steps: moves, createdAt: now, expiresAt: new Date(now.getTime() + CHECK_LASTS_MS) },
  });
  return { checkId: check.id, moves };
}

export type FaceEvidence = {
  checkId: string;
  /** The face's numbers while looking straight ahead: before the first move and after each one. */
  faces: unknown;
  /** Registering only: the numbers while the head is turned, so later checks match from an angle too. */
  turned?: unknown;
  looks: unknown;
};

/** An outcome the person can act on; a miss is recorded, so it is returned rather than thrown. */
export type FaceOutcome = { ok: true; at: Date; lateMinutes: number } | { ok: false; message: string };

const isLook = (value: unknown): value is PoseSample => {
  const look = value as PoseSample | null;
  return typeof look === "object" && look !== null && [look.t, look.turn, look.mouth].every((n) => typeof n === "number" && Number.isFinite(n));
};

/** Uses the check up, whatever comes of it, so it cannot be tried twice. */
async function takeCheck(db: Db, companyId: string, checkId: string, purposes: readonly FacePurpose[], actor: Actor, now: Date) {
  const { count } = await db.faceCheck.updateMany({
    where: { id: checkId, companyId, userId: actor.id, purpose: { in: [...purposes] }, usedAt: null, expiresAt: { gte: now } },
    data: { usedAt: now, passed: false },
  });
  if (count !== 1) throw new LedgerError("INVALID_STATUS", "That took too long. Start again.");
  return db.faceCheck.findUniqueOrThrow({ where: { id: checkId } });
}

function readEvidence(evidence: FaceEvidence, check: { steps: string[]; createdAt: Date }, now: Date): number[][] | null {
  const { faces, looks } = evidence;
  const moves = check.steps.filter(isFaceMove);
  if (!Array.isArray(faces) || faces.length !== moves.length + 1 || !faces.every(isFace) || isCopy(faces)) return null;
  if (!Array.isArray(looks) || !looks.every(isLook)) return null;
  return movesFollowed(looks, moves, now.getTime() - check.createdAt.getTime()) ? faces : null;
}

/** Keeps the person's face, with what they agreed to. */
export async function registerFace(db: Db, input: { companyId: string; consent: boolean; evidence: FaceEvidence }, actor: Actor, now = new Date()): Promise<FaceOutcome> {
  const { companyId, evidence } = input;
  if (!input.consent) throw new LedgerError("INVALID_INPUT", "Agree to the use of your face first.");
  await checkAllowed(db, companyId, actor.id, "REGISTER", now);
  const check = await takeCheck(db, companyId, evidence.checkId, ["REGISTER"], actor, now);
  const faces = readEvidence(evidence, check, now);
  if (!faces) return { ok: false, message: "The moves could not be followed. Try again, one move at a time." };
  // All the pictures must be of one person.
  if (faces.some((face) => nearest(face, [faces[0]]) > MATCH_DISTANCE)) {
    return { ok: false, message: "The pictures do not look like one person. Try again alone, in good light." };
  }
  const turned = Array.isArray(evidence.turned) ? evidence.turned.filter(isFace).slice(0, 2) : [];
  const keep = [...faces, ...turned.filter((face) => nearest(face, faces) <= MATCH_DISTANCE_MAX)];

  const others = await db.faceProfile.findMany({ where: { companyId, userId: { not: actor.id }, templates: { not: null } } });
  const twin = others
    .map((other) => ({ id: other.userId, distance: Math.min(...faces.map((face) => nearest(face, registeredFaces(other) ?? []))) }))
    .sort((a, b) => a.distance - b.distance)[0];
  const sameFaceAsId = twin && twin.distance < SAME_FACE_DISTANCE ? twin.id : null;

  const data = { companyId, templates: sealFaces(keep, actor.id), model: FACE_MODEL, consentVersion: CONSENT_VERSION, consentAt: now, sameFaceAsId, registeredAt: now };
  await db.$transaction(async (tx) => {
    await tx.faceProfile.upsert({ where: { userId: actor.id }, create: { userId: actor.id, ...data }, update: data });
    await tx.faceCheck.update({ where: { id: check.id }, data: { passed: true } });
    await writeAudit(tx, {
      companyId,
      userId: actor.id,
      action: "CREATE",
      entity: "face",
      entityId: actor.id,
      after: { consentVersion: CONSENT_VERSION, ...(sameFaceAsId ? { sameFaceAs: sameFaceAsId } : {}) },
    });
  });
  return { ok: true, at: now, lateMinutes: 0 };
}

/** Checks the person in or out when the face is theirs. The time is the server's. */
export async function checkWithFace(db: Db, input: { companyId: string; evidence: FaceEvidence }, actor: Actor, now = new Date()): Promise<FaceOutcome> {
  const { companyId, evidence } = input;
  const check = await takeCheck(db, companyId, evidence.checkId, ["CHECK_IN", "CHECK_OUT"], actor, now);
  await checkAllowed(db, companyId, actor.id, check.purpose, now);
  const faces = readEvidence(evidence, check, now);
  if (!faces) return { ok: false, message: "The moves could not be followed. Try again, one move at a time." };
  const profile = await db.faceProfile.findFirstOrThrow({ where: { companyId, userId: actor.id } });
  const registered = registeredFaces(profile) ?? [];
  if (isCopy(faces, registered) || !facesMatch(faces, registered)) {
    return { ok: false, message: "This does not look like the face registered to your login. Face the light and try again." };
  }

  const today = toBusinessDate(now);
  const date = toDbDate(today);
  const key = { companyId_userId_date: { companyId, userId: actor.id, date } };
  const lateMinutes = check.purpose === "CHECK_IN" ? await latenessOf(db, companyId, today, now) : 0;
  await db.$transaction(async (tx) => {
    if (check.purpose === "CHECK_IN") {
      // The unique key stops a second check-in that arrives at the same moment.
      await tx.attendanceDay.create({ data: { companyId, userId: actor.id, date, checkInAt: now, checkInBy: "FACE", lateMinutes } });
    } else {
      await tx.attendanceDay.update({ where: key, data: { checkOutAt: now, checkOutBy: "FACE" } });
    }
    await tx.faceCheck.update({ where: { id: check.id }, data: { passed: true } });
  });
  return { ok: true, at: now, lateMinutes };
}

/** People may take their face back at any time. Registering again then needs an Admin, so nobody else's face slips in. */
export async function removeOwnFace(db: Db, companyId: string, actor: Actor): Promise<void> {
  await db.$transaction(async (tx) => {
    const { count } = await tx.faceProfile.updateMany({ where: { companyId, userId: actor.id, templates: { not: null } }, data: { templates: null, sameFaceAsId: null } });
    if (count === 0) throw new LedgerError("NOT_FOUND", "You have no registered face.");
    await writeAudit(tx, { companyId, userId: actor.id, action: "DELETE", entity: "face", entityId: actor.id, reason: "Removed by the person" });
  });
}

/** Admin: deletes someone's registered face, so they can register a new one. */
export async function resetFace(db: Db, companyId: string, userId: string, actor: Actor): Promise<void> {
  if (!can(actor.roles, "attendance.manage")) throw new LedgerError("NOT_ALLOWED", "Only an Admin can reset a face.");
  await db.$transaction(async (tx) => {
    const { count } = await tx.faceProfile.deleteMany({ where: { companyId, userId } });
    if (count === 0) throw new LedgerError("NOT_FOUND", "This person has no registered face.");
    await writeAudit(tx, { companyId, userId: actor.id, action: "DELETE", entity: "face", entityId: userId, reason: "Reset by Admin" });
  });
}

/** Admin: who has registered, never the numbers themselves. */
export async function listFaces(db: Db, companyId: string) {
  const users = await db.user.findMany({
    where: { active: true, roles: { some: { companyId } } },
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      email: true,
      faceProfile: { select: { userId: true, templates: true, model: true, registeredAt: true, sameFaceAs: { select: { name: true } } } },
    },
  });
  return users.map(({ faceProfile: p, ...user }) => ({
    ...user,
    status: (!p ? "none" : !p.templates ? "removed" : registeredFaces(p) ? "ready" : "none") as FaceStatus,
    registeredOn: p?.templates ? toBusinessDate(p.registeredAt) : null,
    sameFaceAs: p?.sameFaceAs?.name ?? null,
  }));
}

/** Nightly: old checks are of no use after a month. */
export async function forgetOldChecks(db: Db, now = new Date()): Promise<number> {
  const { count } = await db.faceCheck.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - KEEP_CHECKS_DAYS * 24 * 3_600_000) } } });
  return count;
}

/** When each person was first expected at work: their first day on record, or the day they registered. */
export async function expectedSince(db: Db, companyId: string): Promise<Map<string, string>> {
  const [first, faces] = await Promise.all([
    db.attendanceDay.groupBy({ by: ["userId"], where: { companyId }, _min: { date: true } }),
    db.faceProfile.findMany({ where: { companyId }, select: { userId: true, registeredAt: true } }),
  ]);
  const since = new Map(faces.map((f) => [f.userId, toBusinessDate(f.registeredAt)]));
  for (const { userId, _min } of first) {
    const date = _min.date ? fromDbDate(_min.date) : null;
    if (date && date < (since.get(userId) ?? "9999")) since.set(userId, date);
  }
  return since;
}
