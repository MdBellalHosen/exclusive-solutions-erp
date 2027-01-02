import Link from "next/link";
import { ArrowRight, ScanFace } from "lucide-react";
import { weekdayOf } from "@/lib/attendance";
import { DEFAULT_COMPANY_ID } from "@/lib/company";
import { toDbDate } from "@/lib/dates";
import { prisma } from "@/lib/db";
import type { Translate } from "@/lib/i18n";
import { officeHours } from "@/modules/attendance/days";
import { faceStatus } from "@/modules/attendance/faces";

/** On the dashboard until the person has checked in, on working days: one tap to the camera. */
export async function AttendancePrompt({ userId, today, t }: { userId: string; today: string; t: Translate }) {
  const where = { companyId: DEFAULT_COMPANY_ID, date: toDbDate(today) };
  const [day, holiday, hours, status] = await Promise.all([
    prisma.attendanceDay.count({ where: { ...where, userId } }),
    prisma.holiday.count({ where }),
    officeHours(prisma, DEFAULT_COMPANY_ID),
    faceStatus(prisma, DEFAULT_COMPANY_ID, userId),
  ]);
  if (day > 0 || holiday > 0 || hours.daysOff.includes(weekdayOf(today)) || status === "removed") return null;
  const first = status === "none";
  return (
    <Link
      href={first ? "/attendance/scan?do=register" : "/attendance/scan?do=in"}
      className="group flex items-center gap-4 rounded-2xl bg-amber-400 px-5 py-4 text-[#001838] shadow-card transition hover:bg-[#ffc23d] print:hidden"
    >
      <ScanFace aria-hidden="true" className="size-7 shrink-0" strokeWidth={1.8} />
      <span className="min-w-0">
        <span className="block font-semibold">{t(first ? "Register your face for attendance" : "You have not checked in yet")}</span>
        <span className="block text-sm">{t(first ? "Once only, in about a minute." : "Show your face to check in.")}</span>
      </span>
      <ArrowRight aria-hidden="true" className="ml-auto size-5 shrink-0 transition-transform group-hover:translate-x-1" />
    </Link>
  );
}
