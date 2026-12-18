/**
 * Browser event bus between the trainers and the planner's floating timer:
 * each finished puzzle or opening position fires one event. Deliberately not
 * "training-stats-updated", whose listeners refetch the repertoire tree.
 */
export const PLAN_PROGRESS_EVENT = "plan-progress";

export function notifyPlanProgress(): void {
  try {
    window.dispatchEvent(new Event(PLAN_PROGRESS_EVENT));
  } catch {
    /* non-browser env */
  }
}

/** The running plan timer, kept in localStorage so it survives navigation. */
export interface PlanTimerState {
  itemId: string;
  title: string;
  /** Planned duration; null = count up. */
  totalMs: number | null;
  targetCount: number | null;
  count: number;
  /** Time banked before the current run. */
  elapsedMs: number;
  /** When the current run started; null = paused. */
  startedAt: number | null;
}

const TIMER_KEY = "chesslab-plan-timer";
export const PLAN_TIMER_EVENT = "plan-timer";

/** Raw stored JSON: a stable snapshot for useSyncExternalStore. */
export function readPlanTimerRaw(): string | null {
  try {
    return localStorage.getItem(TIMER_KEY);
  } catch {
    return null;
  }
}

export function parsePlanTimer(raw: string | null): PlanTimerState | null {
  try {
    return raw ? (JSON.parse(raw) as PlanTimerState) : null;
  } catch {
    return null;
  }
}

export function readPlanTimer(): PlanTimerState | null {
  return parsePlanTimer(readPlanTimerRaw());
}

export function subscribePlanTimer(onChange: () => void): () => void {
  window.addEventListener(PLAN_TIMER_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(PLAN_TIMER_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

/** Save (or clear, with null) the timer and tell every listener on the page. */
export function writePlanTimer(state: PlanTimerState | null): void {
  if (state) localStorage.setItem(TIMER_KEY, JSON.stringify(state));
  else localStorage.removeItem(TIMER_KEY);
  window.dispatchEvent(new Event(PLAN_TIMER_EVENT));
}

export function timerElapsedMs(t: PlanTimerState, now: number): number {
  return t.elapsedMs + (t.startedAt ? Math.max(0, now - t.startedAt) : 0);
}

/** Start a fresh timer for a plan item. */
export function startPlanTimer(item: {
  id: string;
  title: string;
  minutes: number | null;
  targetCount: number | null;
}): void {
  writePlanTimer({
    itemId: item.id,
    title: item.title,
    totalMs: item.minutes ? item.minutes * 60_000 : null,
    targetCount: item.targetCount,
    count: 0,
    elapsedMs: 0,
    startedAt: Date.now(),
  });
}
