import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { DEFAULT_COMPANY_ID } from "@/lib/company";
import { toDbDate } from "@/lib/dates";
import { prisma } from "@/lib/db";
import { toBusinessDate } from "@/lib/fiscal-year";
import { getT } from "@/lib/i18n-server";
import { requireUser } from "@/lib/session";
import { faceStatus, type FacePurpose } from "@/modules/attendance/faces";
import { FaceScanner } from "./face-scanner";

export const metadata: Metadata = { title: "Attendance" };

const PURPOSES: Record<string, FacePurpose> = { register: "REGISTER", in: "CHECK_IN", out: "CHECK_OUT" };
const TITLES: Record<FacePurpose, string> = { REGISTER: "Register your face", CHECK_IN: "Check in with your face", CHECK_OUT: "Check out with your face" };

export default async function ScanPage({ searchParams }: { searchParams: Promise<{ do?: string }> }) {
  const user = await requireUser();
  const purpose = PURPOSES[(await searchParams).do ?? ""];
  if (!purpose) redirect("/attendance");
  // The page renders again after the check itself, so only send away people who cannot begin at all.
  const status = await faceStatus(prisma, DEFAULT_COMPANY_ID, user.id);
  if (purpose !== "REGISTER" && status === "none") redirect("/attendance/scan?do=register");
  if (status === "removed") redirect("/attendance");
  const checkedIn = (await prisma.attendanceDay.count({ where: { companyId: DEFAULT_COMPANY_ID, userId: user.id, date: toDbDate(toBusinessDate()) } })) > 0;
  const { t } = await getT();

  return (
    <div className="mx-auto max-w-xl space-y-5">
      <Link href="/attendance" className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-500 hover:underline">
        <ArrowLeft aria-hidden="true" className="size-4" />
        {t("Back to attendance")}
      </Link>
      <h1 className="text-2xl font-bold sm:text-3xl">{t(TITLES[purpose])}</h1>
      <FaceScanner key={purpose} purpose={purpose} registered={status === "ready"} checkedIn={checkedIn} />
    </div>
  );
}
