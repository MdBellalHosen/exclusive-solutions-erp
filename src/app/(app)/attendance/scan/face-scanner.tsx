"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, Check, RotateCcw } from "lucide-react";
import { useT } from "@/components/lang";
import { SunRing, type RingSide } from "@/components/sun-ring";
import { formatClock } from "@/lib/attendance";
import { MoveFollower, type FaceMove, type PoseSample } from "@/lib/face-match";
import { FaceReader, type FaceProblem } from "@/lib/face-reader";
import type { FacePurpose } from "@/modules/attendance/faces";
import { finishFaceCheckAction, startFaceCheckAction } from "../actions";

type Stage =
  | { name: "consent" }
  | { name: "loading" }
  | { name: "looking" }
  | { name: "sending" }
  | { name: "done"; at: Date; lateMinutes: number }
  | { name: "stopped"; message: string };

const PROBLEMS: Record<FaceProblem, string> = {
  nobody: "Put your face inside the ring",
  several: "Only one person at a time",
  far: "Come closer",
  near: "Move back a little",
  aside: "Move to the middle of the ring",
  dark: "It is too dark. Face a light",
};
const MOVES: Record<FaceMove, { text: string; side: RingSide }> = {
  LEFT: { text: "Turn your head to the left", side: "left" },
  RIGHT: { text: "Turn your head to the right", side: "right" },
  MOUTH: { text: "Open your mouth wide", side: "bottom" },
};
const DONE: Record<FacePurpose, string> = { REGISTER: "Your face is registered", CHECK_IN: "You are checked in", CHECK_OUT: "You are checked out" };
/** Stop a little before the server's 90 seconds run out. */
const GIVE_UP_MS = 70_000;

const sunButton =
  "inline-flex items-center justify-center gap-2 rounded-full bg-amber-400 px-6 py-3 text-sm font-semibold text-[#001838] transition hover:bg-[#ffc23d] disabled:opacity-50";

function cameraMessage(error: unknown): string {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError") return "The camera is blocked. Allow it for this site in the browser's settings, then try again.";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "No camera was found on this device.";
  if (name === "NotReadableError") return "Another app is using the camera. Close it, then try again.";
  return "The camera could not start. Check your internet, then try again.";
}

/**
 * Like a phone's face lock: look at the ring, make the moves it asks for, done. The ring is the sun of
 * the logo; its rays light up as the check goes on and lean towards the side to turn to.
 */
export function FaceScanner({ purpose, registered, checkedIn }: { purpose: FacePurpose; registered: boolean; checkedIn: boolean }) {
  const { t, lang } = useT();
  const video = useRef<HTMLVideoElement>(null);
  /** Goes up whenever a check starts or the page closes, which stops the one before. */
  const turnOf = useRef(0);
  const [stage, setStage] = useState<Stage>(purpose === "REGISTER" ? { name: "consent" } : { name: "loading" });
  const [agreed, setAgreed] = useState(false);
  const [hint, setHint] = useState("");
  const [side, setSide] = useState<RingSide | null>(null);
  const [progress, setProgress] = useState(0);

  const closeCamera = useCallback(() => {
    const stream = video.current?.srcObject as MediaStream | null | undefined;
    stream?.getTracks().forEach((track) => track.stop());
    if (video.current) video.current.srcObject = null;
  }, []);

  const scan = useCallback(async () => {
    const mine = ++turnOf.current;
    const current = () => turnOf.current === mine;
    const stop = (message: string) => {
      if (!current()) return;
      closeCamera();
      setSide(null);
      setStage({ name: "stopped", message });
    };
    setStage({ name: "loading" });
    setHint("");
    setSide(null);
    setProgress(0);

    let reader: FaceReader;
    try {
      if (!navigator.mediaDevices?.getUserMedia) return stop("This browser cannot open the camera. Use Chrome or Safari.");
      const loading = FaceReader.load();
      loading.catch(() => {}); // Reported below, once the camera has opened.
      const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } } });
      if (!current() || !video.current) return stream.getTracks().forEach((track) => track.stop());
      video.current.srcObject = stream;
      await video.current.play();
      reader = await loading;
    } catch (error) {
      return stop(cameraMessage(error));
    }
    if (!current()) return;

    try {
      const check = await startFaceCheckAction(purpose);
      if (!current()) return;
      if ("error" in check) return stop(check.error);
      setStage({ name: "looking" });
      const follower = new MoveFollower(check.moves);
      const looks: PoseSample[] = [];
      const faces: number[][] = [];
      const turned: number[][] = [];
      const began = performance.now();

      while (current() && follower.state !== "done") {
        if (performance.now() - began > GIVE_UP_MS) return stop("Time ran out. Try again in better light.");
        const look = await reader.look(video.current!);
        if (!current()) return;
        if (look.problem) {
          setHint(PROBLEMS[look.problem]);
          setSide(null);
        } else {
          const t = Math.max((looks.at(-1)?.t ?? -1) + 1, Math.round(performance.now() - began));
          const before = follower.state;
          const sample = { t, turn: look.turn, mouth: look.mouth };
          looks.push(sample);
          const after = follower.push(sample);
          if (after === "wrong") return stop("That was a different move. Try again and follow the ring.");
          if (after !== before) {
            // Facing ahead: before the first move, and back after each one.
            if (after === "move" || after === "done") faces.push(await look.read());
            else if (purpose === "REGISTER" && follower.move !== "MOUTH") turned.push(await look.read());
          }
          const wanted = follower.state === "move" ? MOVES[follower.move!] : null;
          setHint(wanted ? wanted.text : "Look straight ahead");
          setSide(wanted?.side ?? null);
          setProgress(follower.progress);
        }
        await new Promise((resolve) => setTimeout(resolve, 30));
      }
      if (!current()) return;
      setSide(null);
      setStage({ name: "sending" });
      const result = await finishFaceCheckAction(purpose, { checkId: check.checkId, faces, turned, looks }, purpose === "REGISTER");
      if (!current()) return;
      if (!result.ok) return stop(result.message);
      closeCamera();
      setStage({ name: "done", at: new Date(result.at), lateMinutes: result.lateMinutes });
    } catch {
      stop("Something went wrong. Check your internet, then try again.");
    }
  }, [closeCamera, purpose]);

  useEffect(() => {
    const running = turnOf;
    if (purpose !== "REGISTER") void scan();
    return () => {
      running.current += 1;
      closeCamera();
    };
  }, [closeCamera, purpose, scan]);

  if (stage.name === "consent" && registered) {
    return (
      <p className="rounded-2xl border border-slate-200/80 bg-white p-5 text-sm text-slate-700">
        {t("Your face is already registered. Ask an Admin if it has to be done again.")}
      </p>
    );
  }

  if (stage.name === "consent") {
    return (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void scan();
        }}
        className="space-y-5 rounded-2xl border border-slate-200/80 bg-white p-6"
      >
        <p className="text-base text-slate-800">{t("You do this once. After that, showing your face is enough to check in and out.")}</p>
        <div>
          <h2 className="text-sm font-semibold">{t("What happens with your face")}</h2>
          {/* When this wording changes, change CONSENT_VERSION in src/lib/face-match.ts. */}
          <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm text-slate-700 marker:text-amber-500">
            <li>{t("No photo is kept or sent. Your phone turns your face into numbers, and only those are saved, encrypted.")}</li>
            <li>{t("They are used only for attendance at Exclusive Solutions Ltd., and stored on servers in Singapore.")}</li>
            <li>{t("You can remove them at any time. They are deleted when your login is closed.")}</li>
            <li>{t("You may say no. An Admin then enters your times by hand.")}</li>
          </ul>
        </div>
        <label className="flex items-start gap-3 text-sm font-medium text-slate-800">
          <input type="checkbox" checked={agreed} onChange={(event) => setAgreed(event.target.checked)} className="mt-0.5 size-4.5 shrink-0" />
          {t("I agree to my face being used for attendance as written here.")}
        </label>
        <button type="submit" disabled={!agreed} className={sunButton}>
          <Camera aria-hidden="true" className="size-4.5" />
          {t("Open the camera")}
        </button>
      </form>
    );
  }

  const done = stage.name === "done";
  const live = stage.name === "looking" || stage.name === "sending";
  const line =
    stage.name === "loading"
      ? t("Getting the camera ready")
      : stage.name === "sending"
        ? t("Checking your face")
        : stage.name === "done"
          ? t(DONE[purpose])
          : stage.name === "stopped"
            ? t("Not done yet")
            : t(hint || "Put your face inside the ring");

  return (
    <section className="rounded-3xl bg-[#001838] px-5 py-8 text-center text-white shadow-lift sm:px-10 sm:py-10">
      <div className="relative mx-auto aspect-square w-full max-w-[21rem]">
        <SunRing progress={progress} side={side} done={done} className="absolute inset-0 size-full" />
        <div className="absolute inset-[11%] overflow-hidden rounded-full bg-white/5">
          {/* Mirrored, as people expect of their own picture. */}
          <video ref={video} playsInline muted className={`size-full -scale-x-100 object-cover transition-opacity duration-500 ${live ? "opacity-100" : "opacity-0"}`} />
          {done && (
            <div className="anim-fade absolute inset-0 grid place-content-center justify-items-center gap-2 bg-green-700">
              <Check aria-hidden="true" className="size-14" strokeWidth={2.5} />
              {purpose !== "REGISTER" && <p className="text-3xl font-bold tabular-nums">{formatClock(stage.at, lang)}</p>}
            </div>
          )}
          {(stage.name === "loading" || stage.name === "stopped") && (
            <Camera aria-hidden="true" strokeWidth={1.4} className={`absolute inset-0 m-auto size-16 text-white/45 ${stage.name === "loading" ? "animate-pulse" : ""}`} />
          )}
        </div>
      </div>

      <p role="status" aria-live="assertive" className="mt-7 min-h-8 font-display text-xl font-bold sm:text-2xl">
        {line}
      </p>
      <div className="mt-2 min-h-12 text-sm text-white/80">
        {stage.name === "loading" && t("The first time takes a little longer: about 8 MB is loaded once.")}
        {stage.name === "looking" && t("Follow the glowing rays. Hold the phone at eye level.")}
        {stage.name === "stopped" && <span role="alert">{t(stage.message)}</span>}
        {done &&
          purpose === "CHECK_IN" &&
          (stage.lateMinutes > 0
            ? t("The office opened {h} h {m} min ago.", { h: Math.floor(stage.lateMinutes / 60), m: stage.lateMinutes % 60 })
            : t("You are on time. Have a good day."))}
        {done && purpose === "CHECK_OUT" && t("See you next time.")}
        {done && purpose === "REGISTER" && t("From now on, just show your face.")}
      </div>

      {stage.name === "stopped" && (
        <button type="button" onClick={() => void scan()} className={`${sunButton} mt-4`}>
          <RotateCcw aria-hidden="true" className="size-4.5" />
          {t("Try again")}
        </button>
      )}
      {done && (
        <div className="mt-4 flex flex-wrap justify-center gap-3">
          {purpose === "REGISTER" && !checkedIn && (
            <Link href="/attendance/scan?do=in" className={sunButton}>
              {t("Check in now")}
            </Link>
          )}
          <Link href="/attendance" className="inline-flex items-center rounded-full px-6 py-3 text-sm font-semibold text-white ring-1 ring-white/35 transition hover:bg-white/10">
            {t("See attendance")}
          </Link>
        </div>
      )}
    </section>
  );
}
