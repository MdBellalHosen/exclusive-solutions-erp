import { Check, Clock, Minus, PartyPopper, X, type LucideIcon } from "lucide-react";
import type { DayState } from "@/lib/attendance";

/** A shape for each kind of day, so the colour is never the only sign. */
export const MARKS: Record<Exclude<DayState, "none" | "expected">, { icon: LucideIcon; look: string; label: string }> = {
  present: { icon: Check, look: "bg-green-100 text-green-800", label: "Present" },
  late: { icon: Clock, look: "bg-amber-100 text-amber-800", label: "Late" },
  absent: { icon: X, look: "bg-red-50 text-red-700", label: "Absent" },
  off: { icon: Minus, look: "text-slate-400", label: "Day off" },
  holiday: { icon: PartyPopper, look: "bg-brand-50 text-brand-500", label: "Holiday" },
};

export function DayMark({ state, label, time }: { state: DayState; label?: string; time?: string }) {
  if (state === "none" || state === "expected") return null;
  const { icon: Icon, look } = MARKS[state];
  const text = [label, time].filter(Boolean).join(", ");
  return (
    <span title={text || undefined} className={`inline-grid size-6 place-items-center rounded-full ${look}`}>
      <Icon aria-hidden="true" className="size-3.5" strokeWidth={2.4} />
      {text && <span className="sr-only">{text}</span>}
    </span>
  );
}
