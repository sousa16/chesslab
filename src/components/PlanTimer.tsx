"use client";

/**
 * Floating timer / counter for the plan item started from the planner.
 * Lives in AppShell so it follows the user into the trainers.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Check, Pause, Play, X } from "lucide-react";
import {
  PLAN_PROGRESS_EVENT,
  parsePlanTimer,
  readPlanTimer,
  readPlanTimerRaw,
  subscribePlanTimer,
  timerElapsedMs,
  writePlanTimer,
} from "@/lib/planProgress";

function clock(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function chime() {
  try {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.2, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 1.2);
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 1.2);
  } catch {
    /* no audio */
  }
}

export function PlanTimer() {
  const raw = useSyncExternalStore(subscribePlanTimer, readPlanTimerRaw, () => null);
  const timer = useMemo(() => parsePlanTimer(raw), [raw]);
  const [now, setNow] = useState(() => Date.now());
  const [error, setError] = useState<string | null>(null);
  const chimed = useRef<string | null>(null);

  // Each finished puzzle / position bumps the counter.
  useEffect(() => {
    const progress = () => {
      const t = readPlanTimer();
      if (t?.targetCount) writePlanTimer({ ...t, count: t.count + 1 });
    };
    window.addEventListener(PLAN_PROGRESS_EVENT, progress);
    return () => window.removeEventListener(PLAN_PROGRESS_EVENT, progress);
  }, []);

  const running = Boolean(timer?.startedAt);
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [running]);

  const elapsed = timer ? timerElapsedMs(timer, now) : 0;
  const timeUp = Boolean(timer?.totalMs && elapsed >= timer.totalMs);
  const targetHit = Boolean(timer?.targetCount && timer.count >= timer.targetCount);
  const finished = timeUp || targetHit;

  useEffect(() => {
    if (!timer || !finished || chimed.current === timer.itemId) return;
    chimed.current = timer.itemId;
    chime();
  }, [timer, finished]);

  if (!timer) return null;

  const pauseResume = () => {
    const t = Date.now();
    writePlanTimer(
      timer.startedAt
        ? { ...timer, elapsedMs: timerElapsedMs(timer, t), startedAt: null }
        : { ...timer, startedAt: t },
    );
    setNow(t);
  };

  const markDone = async () => {
    try {
      const res = await fetch(`/api/plan/items/${timer.itemId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "done" }),
      });
      if (!res.ok) throw new Error();
      setError(null);
      writePlanTimer(null);
    } catch {
      setError("Couldn't save");
    }
  };

  return (
    <div
      role="status"
      aria-label="Plan timer"
      className={`fixed z-50 bottom-3 right-3 max-w-[calc(100vw-1.5rem)] flex items-center gap-2 rounded-xl border px-3 py-2 shadow-lg bg-solid text-sm ${
        finished ? "border-emerald-500/60" : "border-border"
      }`}>
      <div className="min-w-0">
        <p className="text-xs text-muted-foreground truncate max-w-[11rem]">{timer.title}</p>
        <p className="font-semibold tabular-nums text-foreground">
          {timer.totalMs ? (timeUp ? "Time's up" : clock(timer.totalMs - elapsed)) : clock(elapsed)}
          {timer.targetCount ? (
            <span className={targetHit ? "text-emerald-500" : ""}>
              {" · "}
              {timer.count}/{timer.targetCount}
            </span>
          ) : null}
          {error && <span className="ml-2 text-xs text-destructive">{error}</span>}
        </p>
      </div>
      {!finished && (
        <button
          onClick={pauseResume}
          aria-label={running ? "Pause" : "Resume"}
          title={running ? "Pause" : "Resume"}
          className="p-1.5 rounded-lg hover:bg-surface-2 text-foreground">
          {running ? <Pause size={16} /> : <Play size={16} />}
        </button>
      )}
      <button
        onClick={markDone}
        aria-label="Mark done"
        title="Mark done"
        className={`p-1.5 rounded-lg ${finished ? "bg-emerald-500 text-white" : "hover:bg-surface-2 text-foreground"}`}>
        <Check size={16} />
      </button>
      <button
        onClick={() => writePlanTimer(null)}
        aria-label="Stop timer"
        title="Stop"
        className="p-1.5 rounded-lg hover:bg-surface-2 text-muted-foreground">
        <X size={16} />
      </button>
    </div>
  );
}
