"use client";

import { useActionState } from "react";
import { useT } from "@/components/lang";
import { WEEKDAYS, type OfficeHours } from "@/lib/attendance";
import { addHolidayAction, correctDayAction, deleteHolidayAction, resetFaceAction, saveOfficeHoursAction, type AttendanceActionState } from "../actions";

const card = "space-y-4 rounded-2xl border border-slate-200/80 bg-white p-5";
const field = "mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm";
const label = "block text-sm font-medium text-slate-700";
const primary = "rounded-full bg-brand-600 px-5 py-2.5 text-sm font-medium text-white transition hover:bg-brand-700 disabled:opacity-60";
const quiet = "text-sm font-medium text-red-700 hover:underline disabled:opacity-60";

function Result({ state }: { state: AttendanceActionState }) {
  const { t } = useT();
  if (state?.error) return <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{t(state.error)}</p>;
  if (state?.saved) return <p role="status" className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800">{t("Saved.")}</p>;
  return null;
}

export function CorrectDayForm({ people, today }: { people: { id: string; name: string }[]; today: string }) {
  const { t } = useT();
  const [state, action, pending] = useActionState(correctDayAction, undefined);
  return (
    <form action={action} className={card}>
      <div>
        <h2 className="text-base font-semibold">{t("Enter or correct a day")}</h2>
        <p className="mt-1 text-sm text-slate-600">{t("For a camera that failed, someone who does not use their face, or a forgotten check-out. Leave both times empty to remove the day.")}</p>
      </div>
      <label className={label}>
        {t("Person")}
        <select name="userId" required defaultValue="" className={field}>
          <option value="" disabled>{t("Choose…")}</option>
          {people.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
      </label>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className={label}>
          {t("Date")}
          <input name="date" type="date" required max={today} defaultValue={today} className={field} />
        </label>
        <label className={label}>
          {t("Came at")}
          <input name="checkIn" type="time" className={field} />
        </label>
        <label className={label}>
          {t("Left at")}
          <input name="checkOut" type="time" className={field} />
        </label>
      </div>
      <label className={label}>
        {t("Reason")}
        <input name="note" required maxLength={200} className={field} />
      </label>
      <Result state={state} />
      <button type="submit" disabled={pending} className={primary}>{t("Save the day")}</button>
    </form>
  );
}

export function OfficeHoursForm({ hours }: { hours: OfficeHours }) {
  const { t } = useT();
  const [state, action, pending] = useActionState(saveOfficeHoursAction, undefined);
  // The form is drawn again from what was saved, so a later refresh never shows old values.
  const key = JSON.stringify(hours);
  return (
    <form key={key} action={action} className={card}>
      <div>
        <h2 className="text-base font-semibold">{t("Office hours")}</h2>
        <p className="mt-1 text-sm text-slate-600">{t("New hours count from now on. Days already judged late or on time stay as they are.")}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className={label}>
          {t("Starts")}
          <input name="startTime" type="time" required defaultValue={hours.startTime} className={field} />
        </label>
        <label className={label}>
          {t("Ends")}
          <input name="endTime" type="time" required defaultValue={hours.endTime} className={field} />
        </label>
        <label className={label}>
          {t("Grace (minutes)")}
          <input name="graceMinutes" type="number" min={0} max={180} required defaultValue={hours.graceMinutes} className={field} />
        </label>
      </div>
      <fieldset>
        <legend className={label}>{t("Weekly days off")}</legend>
        <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2">
          {WEEKDAYS.map((name, day) => (
            <label key={name} className="flex items-center gap-2 text-sm text-slate-800">
              <input type="checkbox" name="daysOff" value={day} defaultChecked={hours.daysOff.includes(day)} className="size-4" />
              {t(name)}
            </label>
          ))}
        </div>
      </fieldset>
      <Result state={state} />
      <button type="submit" disabled={pending} className={primary}>{t("Save office hours")}</button>
    </form>
  );
}

export function HolidayForm() {
  const { t } = useT();
  const [state, action, pending] = useActionState(addHolidayAction, undefined);
  return (
    <form action={action} className="mt-5 space-y-3 border-t border-slate-100 pt-5">
      <div className="flex flex-wrap items-end gap-3">
        <label className={label}>
          {t("Date")}
          <input name="date" type="date" required className={field} />
        </label>
        <label className={`${label} min-w-52 flex-1`}>
          {t("Holiday")}
          <input name="name" required maxLength={80} className={field} />
        </label>
        <button type="submit" disabled={pending} className={primary}>{t("Add holiday")}</button>
      </div>
      <Result state={state} />
    </form>
  );
}

export function RemoveHoliday({ id, name }: { id: string; name: string }) {
  const { t } = useT();
  const [state, action, pending] = useActionState(deleteHolidayAction, undefined);
  return (
    <form action={action}>
      <input type="hidden" name="id" value={id} />
      {state?.error && <span role="alert" className="mr-3 text-red-700">{t(state.error)}</span>}
      <button type="submit" disabled={pending} className={quiet}>
        {t("Remove")} <span className="sr-only">{name}</span>
      </button>
    </form>
  );
}

export function ResetFace({ userId, name, removed }: { userId: string; name: string; removed: boolean }) {
  const { t } = useT();
  const [state, action, pending] = useActionState(resetFaceAction, undefined);
  const ask = t(removed ? "Allow {name} to register their face again?" : "Delete the registered face of {name}? They have to register again before they can check in.", { name });
  return (
    <form action={action} onSubmit={(event) => !window.confirm(ask) && event.preventDefault()}>
      <input type="hidden" name="userId" value={userId} />
      {state?.error && <span role="alert" className="mr-3 text-red-700">{t(state.error)}</span>}
      <button type="submit" disabled={pending} className={removed ? "text-sm font-medium text-brand-500 hover:underline disabled:opacity-60" : quiet}>
        {t(removed ? "Allow again" : "Reset")} <span className="sr-only">{name}</span>
      </button>
    </form>
  );
}
