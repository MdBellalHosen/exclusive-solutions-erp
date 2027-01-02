import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, TriangleAlert } from "lucide-react";
import { EmptyNote, PageHeader, SectionCard } from "@/components/figures";
import { DEFAULT_COMPANY_ID } from "@/lib/company";
import { formatDate, fromDbDate } from "@/lib/dates";
import { prisma } from "@/lib/db";
import { toBusinessDate } from "@/lib/fiscal-year";
import { getT } from "@/lib/i18n-server";
import { requirePermission } from "@/lib/session";
import { listHolidays, officeHours } from "@/modules/attendance/days";
import { listFaces } from "@/modules/attendance/faces";
import { CorrectDayForm, HolidayForm, OfficeHoursForm, RemoveHoliday, ResetFace } from "./manage-forms";

export const metadata: Metadata = { title: "Manage attendance" };

const STATUS = { ready: "Registered", none: "Not registered yet", removed: "Removed by the person" } as const;

export default async function ManageAttendancePage() {
  await requirePermission("attendance.manage");
  const { t } = await getT();
  const today = toBusinessDate();
  const [people, hours, holidays] = await Promise.all([
    listFaces(prisma, DEFAULT_COMPANY_ID),
    officeHours(prisma, DEFAULT_COMPANY_ID),
    listHolidays(prisma, DEFAULT_COMPANY_ID, `${today.slice(0, 4)}-01-01`),
  ]);

  return (
    <div className="space-y-6">
      <Link href="/attendance" className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-500 hover:underline">
        <ArrowLeft aria-hidden="true" className="size-4" />
        {t("Back to attendance")}
      </Link>
      <PageHeader title={t("Manage attendance")} intro={t("Registered faces, corrections, office hours and holidays. Every change is kept in the audit trail.")} />

      <SectionCard title={t("Registered faces")}>
        <ul className="divide-y divide-slate-100 text-sm">
          {people.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3">
              <div className="min-w-0">
                <p className="font-medium text-slate-900">{p.name}</p>
                <p className="truncate text-slate-600">{p.email}</p>
                {p.sameFaceAs && (
                  <p className="mt-1 flex items-start gap-1.5 font-medium text-amber-800">
                    <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-amber-600" />
                    {t("Looks like the same face as {name}. Check who registered it.", { name: p.sameFaceAs })}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-4">
                <span className={p.status === "ready" ? "text-green-800" : "text-slate-600"}>
                  {t(STATUS[p.status])}
                  {p.status === "ready" && p.registeredOn && <span className="tabular-nums"> {formatDate(p.registeredOn)}</span>}
                </span>
                {p.status !== "none" && <ResetFace userId={p.id} name={p.name} removed={p.status === "removed"} />}
              </div>
            </li>
          ))}
        </ul>
      </SectionCard>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <CorrectDayForm people={people.map(({ id, name }) => ({ id, name }))} today={today} />
        <OfficeHoursForm hours={hours} />
      </div>

      <SectionCard title={t("Holidays this year")}>
        {holidays.length === 0 ? (
          <EmptyNote>{t("No holidays yet. Add Eid, Puja and other days the office is closed, so nobody is marked absent.")}</EmptyNote>
        ) : (
          <ul className="divide-y divide-slate-100 text-sm">
            {holidays.map((h) => (
              <li key={h.id} className="flex items-center justify-between gap-4 py-2.5">
                <span>
                  <span className="tabular-nums">{formatDate(fromDbDate(h.date))}</span> <span className="font-medium">{h.name}</span>
                </span>
                <RemoveHoliday id={h.id} name={h.name} />
              </li>
            ))}
          </ul>
        )}
        <HolidayForm />
      </SectionCard>
    </div>
  );
}
