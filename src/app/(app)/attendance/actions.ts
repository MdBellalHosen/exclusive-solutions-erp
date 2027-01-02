"use server";

import { revalidatePath } from "next/cache";
import { DEFAULT_COMPANY_ID } from "@/lib/company";
import { prisma } from "@/lib/db";
import type { FaceMove } from "@/lib/face-match";
import { requireUser } from "@/lib/session";
import { addHoliday, correctDay, deleteHoliday, saveOfficeHours } from "@/modules/attendance/days";
import {
  checkWithFace,
  FACE_PURPOSES,
  registerFace,
  removeOwnFace,
  resetFace,
  startFaceCheck,
  type FaceEvidence,
  type FacePurpose,
} from "@/modules/attendance/faces";
import { isLedgerError } from "@/modules/ledger/errors";

export type AttendanceActionState = { error?: string; saved?: boolean } | undefined;

function refresh() {
  for (const path of ["/", "/attendance", "/attendance/manage"]) revalidatePath(path);
}

async function run(work: () => Promise<unknown>): Promise<AttendanceActionState> {
  try {
    await work();
  } catch (error) {
    if (isLedgerError(error)) return { error: error.message };
    throw error;
  }
  refresh();
  return { saved: true };
}

const reader = (formData: FormData) => (name: string) => String(formData.get(name) ?? "");

export async function startFaceCheckAction(purpose: FacePurpose): Promise<{ checkId: string; moves: FaceMove[] } | { error: string }> {
  const user = await requireUser();
  if (!FACE_PURPOSES.includes(purpose)) return { error: "Start again from the attendance page." };
  try {
    return await startFaceCheck(prisma, { companyId: DEFAULT_COMPANY_ID, purpose }, user);
  } catch (error) {
    if (isLedgerError(error)) return { error: error.message };
    throw error;
  }
}

export type FaceResult = { ok: true; at: string; lateMinutes: number } | { ok: false; message: string };

export async function finishFaceCheckAction(purpose: FacePurpose, evidence: FaceEvidence, consent: boolean): Promise<FaceResult> {
  const user = await requireUser();
  if (typeof evidence?.checkId !== "string") return { ok: false, message: "Start again from the attendance page." };
  try {
    const input = { companyId: DEFAULT_COMPANY_ID, evidence };
    const outcome = purpose === "REGISTER" ? await registerFace(prisma, { ...input, consent: consent === true }, user) : await checkWithFace(prisma, input, user);
    if (!outcome.ok) return outcome;
    refresh();
    return { ...outcome, at: outcome.at.toISOString() };
  } catch (error) {
    if (isLedgerError(error)) return { ok: false, message: error.message };
    throw error;
  }
}

export async function removeOwnFaceAction(): Promise<AttendanceActionState> {
  const user = await requireUser();
  return run(() => removeOwnFace(prisma, DEFAULT_COMPANY_ID, user));
}

export async function resetFaceAction(_prev: AttendanceActionState, formData: FormData): Promise<AttendanceActionState> {
  const user = await requireUser();
  return run(() => resetFace(prisma, DEFAULT_COMPANY_ID, reader(formData)("userId"), user));
}

export async function correctDayAction(_prev: AttendanceActionState, formData: FormData): Promise<AttendanceActionState> {
  const user = await requireUser();
  const text = reader(formData);
  return run(() =>
    correctDay(
      prisma,
      { companyId: DEFAULT_COMPANY_ID, userId: text("userId"), date: text("date"), checkIn: text("checkIn"), checkOut: text("checkOut"), note: text("note") },
      user,
    ),
  );
}

export async function saveOfficeHoursAction(_prev: AttendanceActionState, formData: FormData): Promise<AttendanceActionState> {
  const user = await requireUser();
  const text = reader(formData);
  return run(() =>
    saveOfficeHours(
      prisma,
      DEFAULT_COMPANY_ID,
      {
        startTime: text("startTime"),
        endTime: text("endTime"),
        graceMinutes: text("graceMinutes").trim() === "" ? NaN : Number(text("graceMinutes")),
        daysOff: formData.getAll("daysOff").map(Number),
      },
      user,
    ),
  );
}

export async function addHolidayAction(_prev: AttendanceActionState, formData: FormData): Promise<AttendanceActionState> {
  const user = await requireUser();
  const text = reader(formData);
  return run(() => addHoliday(prisma, DEFAULT_COMPANY_ID, { date: text("date"), name: text("name") }, user));
}

export async function deleteHolidayAction(_prev: AttendanceActionState, formData: FormData): Promise<AttendanceActionState> {
  const user = await requireUser();
  return run(() => deleteHoliday(prisma, DEFAULT_COMPANY_ID, reader(formData)("id"), user));
}
