"use client";

import { useState, useTransition } from "react";
import { useT } from "@/components/lang";
import { removeOwnFaceAction } from "./actions";

/** Taking the face back, as promised when it was registered. */
export function RemoveFace() {
  const { t } = useT();
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();

  if (!asking) {
    return (
      <button type="button" onClick={() => setAsking(true)} className="text-sm font-medium text-slate-600 underline underline-offset-4 hover:text-red-700">
        {t("Remove my registered face")}
      </button>
    );
  }
  return (
    <div className="max-w-xl space-y-3 rounded-2xl border border-slate-200/80 bg-white p-5 text-sm">
      <p>{t("Your face is deleted for good and you can no longer check in with it. An Admin then enters your times, and has to allow it if you want to register again.")}</p>
      {error && <p role="alert" className="text-red-700">{t(error)}</p>}
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          disabled={pending}
          onClick={() => start(async () => setError((await removeOwnFaceAction())?.error))}
          className="rounded-full bg-red-600 px-5 py-2.5 font-medium text-white hover:bg-red-700 disabled:opacity-60"
        >
          {t("Remove my face")}
        </button>
        <button type="button" onClick={() => setAsking(false)} className="rounded-full border border-slate-200 px-5 py-2.5 font-medium text-slate-700 hover:border-brand-300">
          {t("Keep it")}
        </button>
      </div>
    </div>
  );
}
