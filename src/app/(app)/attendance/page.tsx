import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft, ChevronRight, LogIn, LogOut, ScanFace, Settings2 } from "lucide-react";
import { EmptyNote, PageHeader, SectionCard } from "@/components/figures";
import { LiveBadge } from "@/components/live";
import { SunRing } from "@/components/sun-ring";
import { addMonths, atDhaka, clockMinutes, formatClock, isMonth, minutesInDhaka, WEEKDAYS, weekdayOf, worked, type OfficeHours } from "@/lib/attendance";
import { DEFAULT_COMPANY_ID } from "@/lib/company";
import { monthName, shortDate } from "@/lib/date-labels";
import { formatDate } from "@/lib/dates";
import { prisma } from "@/lib/db";
import { toBusinessDate } from "@/lib/fiscal-year";
import type { Lang, Translate } from "@/lib/i18n";
import { getT } from "@/lib/i18n-server";
import { can } from "@/lib/permissions";
import { requireUser } from "@/lib/session";
import { monthRegister, type RegisterDay, type RegisterRow } from "@/modules/attendance/days";
import { faceStatus, type FaceStatus } from "@/modules/attendance/faces";
import { DayMark, MARKS } from "./day-mark";
import { RemoveFace } from "./remove-face";

export const metadata: Metadata = { title: "Attendance" };

/** Open to every role: the day's board and the month are shared; only an Admin can change them. */
export default async function AttendancePage({ searchParams }: { searchParams: Promise<{ month?: string; person?: string }> }) {
  const user = await requireUser();
  const { lang, t } = await getT();
  const query = await searchParams;
  const now = new Date();
  const today = toBusinessDate(now);
  const thisMonth = today.slice(0, 7);
  const month = isMonth(query.month) && query.month <= thisMonth ? query.month : thisMonth;

  const [current, status] = await Promise.all([monthRegister(prisma, DEFAULT_COMPANY_ID, thisMonth, today), faceStatus(prisma, DEFAULT_COMPANY_ID, user.id)]);
  const shown = month === thisMonth ? current : await monthRegister(prisma, DEFAULT_COMPANY_ID, month, today);
  const todayOf = (row: RegisterRow) => row.days.find((d) => d.date === today)!;
  const mine = current.rows.find((row) => row.id === user.id);
  const person = shown.rows.find((row) => row.id === query.person) ?? shown.rows.find((row) => row.id === user.id) ?? shown.rows[0];
  const holiday = current.holidayNames.get(today);
  const link = (to: { month?: string; person?: string }) => {
    const next = new URLSearchParams();
    const wantedMonth = to.month ?? month;
    if (wantedMonth !== thisMonth) next.set("month", wantedMonth);
    const wantedPerson = to.person ?? query.person;
    if (wantedPerson) next.set("person", wantedPerson);
    return `/attendance${next.size ? `?${next}` : ""}`;
  };

  return (
    <div className="space-y-6">
      <PageHeader title={t("Attendance")} intro={t("Show your face to check in and out. Everyone can see who is in today and how the month went.")}>
        <LiveBadge />
        {can(user.roles, "attendance.manage") && (
          <Link href="/attendance/manage" className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-brand-700 transition hover:border-brand-300">
            <Settings2 aria-hidden="true" className="size-4" />
            {t("Manage attendance")}
          </Link>
        )}
      </PageHeader>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <MyDay day={mine ? todayOf(mine) : null} status={status} hours={current.hours} now={now} today={today} lang={lang} t={t} />
        <TodayBoard
          people={current.rows.filter((r) => r.active).map((r) => ({ id: r.id, name: r.name, me: r.id === user.id, day: todayOf(r) }))}
          hours={current.hours}
          closed={holiday ?? (current.hours.daysOff.includes(weekdayOf(today)) ? t("Weekly day off") : null)}
          now={now}
          lang={lang}
          t={t}
        />
      </div>

      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-bold">{monthName(`${month}-01`, lang)}</h2>
          <nav aria-label={t("Month")} className="flex items-center gap-2">
            <Link href={link({ month: addMonths(month, -1) })} scroll={false} className="grid size-10 place-items-center rounded-full border border-slate-200 bg-white text-slate-700 transition hover:border-brand-300">
              <ChevronLeft aria-hidden="true" className="size-4.5" />
              <span className="sr-only">{t("Month before")}</span>
            </Link>
            {month < thisMonth && (
              <Link href={link({ month: addMonths(month, 1) })} scroll={false} className="grid size-10 place-items-center rounded-full border border-slate-200 bg-white text-slate-700 transition hover:border-brand-300">
                <ChevronRight aria-hidden="true" className="size-4.5" />
                <span className="sr-only">{t("Month after")}</span>
              </Link>
            )}
          </nav>
        </div>
        <Register rows={shown.rows} dates={shown.dates} today={today} chosen={person?.id} href={(id) => link({ person: id })} lang={lang} t={t} />
        <ul className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-slate-700">
          {(["present", "late", "absent", "off", "holiday"] as const).map((state) => (
            <li key={state} className="flex items-center gap-2">
              <DayMark state={state} />
              {t(MARKS[state].label)}
            </li>
          ))}
        </ul>
        {person && <PersonDays row={person} me={person.id === user.id} holidays={shown.holidayNames} lang={lang} t={t} />}
      </section>

      {status === "ready" && <RemoveFace />}
    </div>
  );
}

const hoursText = ({ h, m }: { h: number; m: number }, t: Translate) => t("{h} h {m} min", { h, m });
const lateText = (n: number, t: Translate) => (n < 60 ? t("{n} min late", { n }) : t("{h} h {m} min late", { h: Math.floor(n / 60), m: n % 60 }));

/** The signed-in person's day. The rays show how much of the office day has gone. */
function MyDay({ day, status, hours, now, today, lang, t }: { day: RegisterDay | null; status: FaceStatus; hours: OfficeHours; now: Date; today: string; lang: Lang; t: Translate }) {
  const [start, end] = [clockMinutes(hours.startTime), clockMinutes(hours.endTime)];
  const gone = Math.min(1, Math.max(0, (minutesInDhaka(now) - start) / (end - start)));
  const { checkInAt = null, checkOutAt = null } = day ?? {};
  const say = checkOutAt
    ? t("You left at {time}", { time: formatClock(checkOutAt, lang) })
    : checkInAt
      ? t("You have been in since {time}", { time: formatClock(checkInAt, lang) })
      : t("You have not checked in yet");
  const button = "inline-flex w-full items-center justify-center gap-2.5 rounded-full px-5 py-3.5 text-base font-semibold transition";
  const sun = `${button} bg-amber-400 text-[#001838] hover:bg-[#ffc23d]`;

  return (
    <section aria-label={t("My day")} className="flex flex-col rounded-3xl bg-[#001838] p-6 text-white shadow-lift">
      <div className="relative mx-auto aspect-square w-full max-w-52">
        <SunRing progress={gone} className="absolute inset-0 size-full" />
        <div className="absolute inset-0 grid place-content-center text-center">
          <p className="text-3xl font-bold tabular-nums">{formatClock(now, lang)}</p>
          <p className="mt-1 text-sm text-white/80">{t(WEEKDAYS[weekdayOf(today)])}</p>
          <p className="text-sm text-white/80 tabular-nums">{formatDate(today)}</p>
        </div>
      </div>
      <p className="mt-5 text-center font-display text-lg font-bold">{say}</p>
      <p className="mt-1 mb-5 text-center text-sm text-white/80">
        {checkInAt && checkOutAt
          ? t("{time} at work", { time: hoursText(worked(checkInAt, checkOutAt), t) })
          : t("Office hours {from} to {to}", { from: formatClock(atDhaka(today, hours.startTime), lang), to: formatClock(atDhaka(today, hours.endTime), lang) })}
      </p>
      <div className="mt-auto space-y-3">
        {status === "none" && (
          <Link href="/attendance/scan?do=register" className={sun}>
            <ScanFace aria-hidden="true" className="size-5" />
            {t("Register your face")}
          </Link>
        )}
        {status === "ready" && !checkInAt && (
          <Link href="/attendance/scan?do=in" className={sun}>
            <LogIn aria-hidden="true" className="size-5" />
            {t("Check in with your face")}
          </Link>
        )}
        {status === "ready" && checkInAt && (
          <Link href="/attendance/scan?do=out" className={checkOutAt ? `${button} text-white ring-1 ring-white/35 hover:bg-white/10` : sun}>
            <LogOut aria-hidden="true" className="size-5" />
            {t(checkOutAt ? "Check out again" : "Check out with your face")}
          </Link>
        )}
        <p className="text-center text-sm text-white/75">
          {t(
            status === "removed"
              ? "You removed your face. Ask an Admin to allow registering it again."
              : "Camera not working, or you would rather not use your face? Ask an Admin to enter your time.",
          )}
        </p>
      </div>
    </section>
  );
}

type Person = { id: string; name: string; me: boolean; day: RegisterDay };

/** Today as a row of bars against the office hours: when each person came and how long they have been in. */
function TodayBoard({ people, hours, closed, now, lang, t }: { people: Person[]; hours: OfficeHours; closed: string | null; now: Date; lang: Lang; t: Translate }) {
  const [start, end, minute] = [clockMinutes(hours.startTime), clockMinutes(hours.endTime), minutesInDhaka(now)];
  const came = people.filter((p) => p.day.checkInAt).sort((a, b) => a.day.checkInAt!.getTime() - b.day.checkInAt!.getTime());
  const notYet = people.filter((p) => !p.day.checkInAt);
  const ins = came.map((p) => minutesInDhaka(p.day.checkInAt!));
  const outs = came.map((p) => (p.day.checkOutAt ? minutesInDhaka(p.day.checkOutAt) : minute));
  // Whole hours, with a little room around the office day.
  const from = Math.floor((Math.min(start, ...ins) - 30) / 60) * 60;
  const to = Math.min(24 * 60, Math.ceil((Math.max(end, ...outs) + 30) / 60) * 60);
  const at = (minutes: number) => `${((minutes - from) / (to - from)) * 100}%`;
  const ticks = Array.from({ length: Math.floor((to - from) / 180) + 1 }, (_, i) => from + i * 180).filter((m) => m < to);
  const late = came.filter((p) => p.day.lateMinutes > 0).length;

  return (
    <SectionCard title={t("Today")} className="flex flex-col">
      <p className="-mt-2 mb-4 text-sm text-slate-600">
        {t("{n} of {total} have checked in, {late} late.", { n: came.length, total: people.length, late })} {closed && <span className="font-medium text-brand-700">{closed}</span>}
      </p>
      {came.length === 0 ? (
        <EmptyNote>{t("Nobody has checked in yet today.")}</EmptyNote>
      ) : (
        <div>
          <div aria-hidden="true" className="relative mb-1 hidden h-5 text-xs text-slate-600 tabular-nums sm:ml-36 sm:mr-40 sm:block">
            {ticks.map((m) => (
              <span key={m} className="absolute whitespace-nowrap" style={{ left: at(m) }}>
                {((m / 60 + 11) % 12) + 1} {m < 720 ? "AM" : "PM"}
              </span>
            ))}
          </div>
          <ul className="divide-y divide-slate-100">
            {came.map(({ id, name, me, day }, i) => (
              <li key={id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 py-3 text-sm sm:grid-cols-[8rem_minmax(0,1fr)_9rem]">
                <span className={`truncate ${me ? "font-semibold text-brand-800" : "text-slate-900"}`}>{name}</span>
                <span className="text-right tabular-nums sm:order-3">
                  <span className="whitespace-nowrap">
                    {formatClock(day.checkInAt!, lang)}
                    {day.checkOutAt ? ` – ${formatClock(day.checkOutAt, lang)}` : ""}
                  </span>
                  {day.lateMinutes > 0 && <span className="block text-xs font-medium text-amber-700">{lateText(day.lateMinutes, t)}</span>}
                </span>
                <span aria-hidden="true" className="relative col-span-2 block h-3.5 rounded-full bg-slate-100 sm:order-2 sm:col-span-1">
                  <span className="absolute inset-y-0 bg-brand-100" style={{ left: at(start), right: `calc(100% - ${at(end)})` }} />
                  <span
                    className={`absolute inset-y-0 min-w-1.5 rounded-full ${day.lateMinutes > 0 ? "bg-amber-400" : "bg-green-600"} ${day.checkOutAt ? "" : "rounded-r-none"}`}
                    style={{ left: at(ins[i]), right: `calc(100% - ${at(Math.max(outs[i], ins[i]))})` }}
                  />
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {notYet.length > 0 && (
        <p className="mt-4 border-t border-slate-100 pt-4 text-sm text-slate-700">
          <span className="font-medium text-slate-900">{t(closed ? "Not in today" : "Not in yet")}:</span> {notYet.map((p) => p.name).join(", ")}
        </p>
      )}
    </SectionCard>
  );
}

function Register({ rows, dates, today, chosen, href, lang, t }: { rows: RegisterRow[]; dates: string[]; today: string; chosen?: string; href: (id: string) => string; lang: Lang; t: Translate }) {
  return (
    <div className="relative overflow-x-auto rounded-2xl border border-slate-200/80 bg-white shadow-card">
      <table className="w-full text-sm">
        <thead className="text-xs">
          <tr>
            <th scope="col" className="sticky left-0 z-10 min-w-36 bg-brand-50 px-4 py-3 text-left">{t("Name")}</th>
            {/* The totals come first, so they show without scrolling sideways. */}
            <th scope="col" className="px-2 py-3 text-right">{t("Present")}</th>
            <th scope="col" className="px-2 py-3 text-right">{t("Late")}</th>
            <th scope="col" className="pr-4 pl-2 py-3 text-right">{t("Absent")}</th>
            {dates.map((date) => (
              <th key={date} scope="col" className={`min-w-7 px-0.5 py-3 text-center tabular-nums ${date === today ? "text-amber-700 underline decoration-2 underline-offset-4" : ""}`}>
                <span aria-hidden="true">{Number(date.slice(8))}</span>
                <span className="sr-only">{shortDate(date, "day", lang)}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((row) => (
            <tr key={row.id}>
              <th scope="row" className="sticky left-0 z-10 max-w-48 bg-white px-4 py-2.5 text-left font-medium">
                <Link href={href(row.id)} scroll={false} aria-current={row.id === chosen ? "true" : undefined} className={`block truncate hover:underline ${row.id === chosen ? "text-brand-700 underline decoration-amber-400 decoration-2 underline-offset-4" : "text-slate-900"}`}>
                  {row.name}
                </Link>
              </th>
              <td className="px-2 py-2.5 text-right font-semibold tabular-nums">{row.present}</td>
              <td className="px-2 py-2.5 text-right tabular-nums">{row.late}</td>
              <td className="pr-4 pl-2 py-2.5 text-right tabular-nums">{row.absent}</td>
              {row.days.map((day) => (
                <td key={day.date} className="px-0.5 py-2.5 text-center">
                  <DayMark state={day.state} label={day.state === "none" || day.state === "expected" ? undefined : t(MARKS[day.state].label)} time={day.checkInAt ? formatClock(day.checkInAt, lang) : undefined} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** One person's month in full: the times behind the marks. */
function PersonDays({ row, me, holidays, lang, t }: { row: RegisterRow; me: boolean; holidays: Map<string, string>; lang: Lang; t: Translate }) {
  const days = row.days.filter((d) => d.state !== "none" && d.state !== "off" && d.state !== "expected").reverse();
  return (
    <SectionCard title={me ? t("My days") : t("Days of {name}", { name: row.name })}>
      {days.length === 0 ? (
        <EmptyNote>{t("Nothing in this month yet.")}</EmptyNote>
      ) : (
        <ul className="divide-y divide-slate-100 text-sm">
          {days.map((day) => (
            <li key={day.date} className="grid grid-cols-[1.5rem_minmax(0,1fr)_auto] items-center gap-x-3 py-2.5">
              <DayMark state={day.state} />
              <span>
                <span className="font-medium text-slate-900">{shortDate(day.date, "day", lang)}</span> <span className="text-slate-600">{t(WEEKDAYS[weekdayOf(day.date)])}</span>
                {(day.byAdmin || day.note) && <span className="block text-xs text-slate-600">{[day.byAdmin ? t("Entered by Admin") : "", day.note].filter(Boolean).join(": ")}</span>}
              </span>
              <span className="text-right tabular-nums">
                {day.checkInAt ? (
                  <>
                    {formatClock(day.checkInAt, lang)} – {day.checkOutAt ? formatClock(day.checkOutAt, lang) : t("no check-out")}
                    <span className="block text-xs text-slate-600">
                      {[day.checkOutAt ? hoursText(worked(day.checkInAt, day.checkOutAt), t) : "", day.lateMinutes > 0 ? lateText(day.lateMinutes, t) : ""].filter(Boolean).join(", ")}
                    </span>
                  </>
                ) : (
                  <span className={day.state === "absent" ? "text-red-700" : "text-slate-600"}>{holidays.get(day.date) ?? t(MARKS.absent.label)}</span>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}
