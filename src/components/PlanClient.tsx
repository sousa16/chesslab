"use client";

/**
 * Weekly training planner: a to-do list per day, planned vs done per
 * category, chesslab's own activity for the week, and review notes.
 */
import { useEffect, useMemo, useState } from "react";
import { useArrowKeys } from "@/lib/useArrowKeys";
import { useRouter } from "next/navigation";
import {
  CalendarCheck,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Play,
  Plus,
  SkipForward,
  Trash2,
} from "lucide-react";
import { AppPage } from "@/components/layout/AppPage";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  PLAN_CATEGORIES,
  PLAN_CATEGORY_LABELS,
  addDays,
  formatDay,
  localToday,
  parseDay,
  startHref,
  weekStartOf,
  type CategoryTotals,
  type PlanCategory,
  type PlanItemView,
  type PlanStatus,
} from "@/lib/plan";
import { PLAN_TIMER_EVENT, startPlanTimer } from "@/lib/planProgress";

interface WeekActivity {
  reviews: number;
  correct: number;
  incorrect: number;
  minutesTrained: number;
  activeDays: number;
  drillSetsCompleted: number;
}

interface WeekData {
  weekStart: string;
  days: { date: string; items: PlanItemView[] }[];
  note: string | null;
  totals: CategoryTotals[];
  activity: WeekActivity;
}

const CATEGORY_COLORS: Record<PlanCategory, string> = {
  tactics: "bg-purple-500/15 text-purple-700 dark:text-purple-300",
  endgames: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  calculation: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  plans: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  openings: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
  games: "bg-blue-500/15 text-blue-700 dark:text-blue-300",
  review: "bg-teal-500/15 text-teal-700 dark:text-teal-300",
  other: "bg-muted text-muted-foreground",
};

function dayLabel(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

function minutes(n: number): string {
  if (n < 60) return `${n} min`;
  const h = Math.floor(n / 60);
  const m = n % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

async function send(url: string, method: string, body?: unknown) {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? "Something went wrong");
  return json;
}

function AddItemForm({ date, onAdd }: { date: string; onAdd: (item: object) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState<PlanCategory>("tactics");
  const [mins, setMins] = useState("");
  const [count, setCount] = useState("");
  const [busy, setBusy] = useState(false);

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground px-1 py-1">
        <Plus size={14} /> Add
      </button>
    );
  }
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    try {
      await onAdd({
        date,
        category,
        title: title.trim(),
        minutes: mins ? Number(mins) : null,
        targetCount: count ? Number(count) : null,
      });
      setTitle("");
      setMins("");
      setCount("");
      setOpen(false);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="flex flex-wrap gap-2 pt-1">
      <Input
        autoFocus
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="e.g. Yusupov 2 – chapter 6"
        maxLength={200}
        aria-label="Item"
        className="flex-1 min-w-[12rem]"
      />
      <select
        value={category}
        onChange={(e) => setCategory(e.target.value as PlanCategory)}
        aria-label="Category"
        className="h-9 px-2 rounded-lg bg-surface-2 border border-border/50 text-sm text-foreground">
        {PLAN_CATEGORIES.map((c) => (
          <option key={c} value={c}>
            {PLAN_CATEGORY_LABELS[c]}
          </option>
        ))}
      </select>
      <Input
        value={mins}
        onChange={(e) => setMins(e.target.value.replace(/\D/g, ""))}
        placeholder="min"
        inputMode="numeric"
        aria-label="Minutes"
        className="w-20"
      />
      <Input
        value={count}
        onChange={(e) => setCount(e.target.value.replace(/\D/g, ""))}
        placeholder="# puzzles"
        inputMode="numeric"
        aria-label="Puzzles or positions to complete"
        title="Puzzles or opening positions to complete — counted after Start"
        className="w-28"
      />
      <Button type="submit" size="sm" disabled={busy || !title.trim()}>
        Add
      </Button>
      <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
        Cancel
      </Button>
    </form>
  );
}

function ItemRow({
  item,
  onStatus,
  onDelete,
  onStart,
}: {
  item: PlanItemView;
  onStatus: (s: PlanStatus) => void;
  onDelete: () => void;
  onStart: () => void;
}) {
  const done = item.status === "done";
  const skipped = item.status === "skipped";
  const canStart = item.status === "todo" && (item.minutes || item.targetCount || startHref(item));
  return (
    <li className="flex items-start gap-2 py-1.5 group">
      <button
        onClick={() => onStatus(done ? "todo" : "done")}
        aria-label={done ? `Mark "${item.title}" as to do` : `Mark "${item.title}" as done`}
        className={`mt-0.5 w-5 h-5 flex-shrink-0 rounded-md border flex items-center justify-center transition-colors ${
          done ? "bg-primary border-primary text-primary-foreground" : "border-border hover:border-primary"
        }`}>
        {done && <Check size={14} />}
      </button>
      <div className={`flex-1 min-w-0 ${skipped ? "opacity-50" : ""}`}>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className={`text-sm text-foreground ${done || skipped ? "line-through decoration-muted-foreground" : ""}`}>
            {item.title}
          </span>
          <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium uppercase tracking-wide ${CATEGORY_COLORS[item.category]}`}>
            {PLAN_CATEGORY_LABELS[item.category]}
          </span>
          {item.minutes != null && <span className="text-xs text-muted-foreground">{minutes(item.minutes)}</span>}
          {item.targetCount != null && <span className="text-xs text-muted-foreground">{item.targetCount} puzzles</span>}
          {skipped && <span className="text-xs text-muted-foreground">skipped</span>}
        </div>
        {item.notes && <p className="text-xs text-muted-foreground mt-0.5 whitespace-pre-line">{item.notes}</p>}
      </div>
      {canStart && (
        <button
          onClick={onStart}
          aria-label={`Start "${item.title}"`}
          title="Start"
          className="flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium text-primary hover:bg-primary/10">
          <Play size={12} /> Start
        </button>
      )}
      <button
        onClick={() => onStatus(skipped ? "todo" : "skipped")}
        aria-label={skipped ? `Unskip "${item.title}"` : `Skip "${item.title}"`}
        title={skipped ? "Unskip" : "Skip"}
        className="p-1 text-muted-foreground hover:text-foreground">
        <SkipForward size={14} />
      </button>
      <button
        onClick={onDelete}
        aria-label={`Delete "${item.title}"`}
        title="Delete"
        className="p-1 text-muted-foreground hover:text-destructive">
        <Trash2 size={14} />
      </button>
    </li>
  );
}

export default function PlanClient() {
  const router = useRouter();
  const today = useMemo(() => localToday(), []);
  const [weekStart, setWeekStart] = useState(() => formatDay(weekStartOf(parseDay(today)!)));
  const [loaded, setData] = useState<WeekData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [noteSaved, setNoteSaved] = useState(true);

  // Bumped after every change to reload the week.
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/plan?week=${weekStart}`)
      .then(async (res) => {
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error ?? "Couldn't load the plan");
        return json as WeekData;
      })
      .then((json) => {
        if (cancelled) return;
        setData(json);
        setNote(json.note ?? "");
        setNoteSaved(true);
        setError(null);
      })
      .catch((e: Error) => {
        if (!cancelled) setError(e.message);
      });
    return () => {
      cancelled = true;
    };
  }, [weekStart, version]);

  // The floating timer's "Mark done" changes an item behind our back.
  useEffect(() => {
    const reload = () => setVersion((v) => v + 1);
    window.addEventListener(PLAN_TIMER_EVENT, reload);
    return () => window.removeEventListener(PLAN_TIMER_EVENT, reload);
  }, []);

  const start = (item: PlanItemView) => {
    if (item.minutes || item.targetCount) startPlanTimer(item);
    const href = startHref(item);
    if (!href) return;
    // Tell the page it was opened from the plan, so its back button and
    // end screen return here instead of to Home.
    if (href.startsWith("/")) router.push(`${href}${href.includes("?") ? "&" : "?"}from=plan`);
    else window.open(href, "_blank", "noopener,noreferrer");
  };

  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      setVersion((v) => v + 1);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  // Data from the previous week stays in state until the new week arrives.
  const data = loaded?.weekStart === weekStart ? loaded : null;
  const shiftWeek = (n: number) => setWeekStart(formatDay(addDays(parseDay(weekStart)!, 7 * n)));
  useArrowKeys(() => shiftWeek(-1), () => shiftWeek(1));
  const thisWeek = formatDay(weekStartOf(parseDay(today)!));
  const lastDay = formatDay(addDays(parseDay(weekStart)!, 6));
  const empty = data?.days.every((d) => d.items.length === 0) ?? false;
  const planned = data?.totals.reduce((a, t) => a + t.plannedMinutes, 0) ?? 0;
  const done = data?.totals.reduce((a, t) => a + t.doneMinutes, 0) ?? 0;
  const act = data?.activity;
  const accuracy = act && act.correct + act.incorrect > 0
    ? Math.round((100 * act.correct) / (act.correct + act.incorrect))
    : null;

  return (
    <AppPage onLogoClick={() => router.push("/home")}>
      <PageHeader
        title="Training plan"
        subtitle={`${dayLabel(weekStart)} – ${dayLabel(lastDay)}`}
        accent={{ icon: CalendarCheck, label: "Planner" }}
        onBack={() => router.push("/home")}
      />

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" onClick={() => shiftWeek(-1)} aria-label="Previous week">
          <ChevronLeft size={16} />
        </Button>
        <Button variant="outline" size="sm" onClick={() => setWeekStart(thisWeek)} disabled={weekStart === thisWeek}>
          This week
        </Button>
        <Button variant="outline" size="sm" onClick={() => shiftWeek(1)} aria-label="Next week">
          <ChevronRight size={16} />
        </Button>
        {empty && (
          <Button
            variant="ghost"
            size="sm"
            className="gap-1.5 ml-auto"
            onClick={() =>
              run(() =>
                send("/api/plan/copy", "POST", {
                  from: formatDay(addDays(parseDay(weekStart)!, -7)),
                  to: weekStart,
                }),
              )
            }>
            <Copy size={14} /> Copy last week
          </Button>
        )}
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}

      {data && (
        <section className="glass-card rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="text-sm font-medium text-foreground">
              Done {minutes(done)} of {minutes(planned)} planned
            </p>
            {act && act.reviews > 0 && (
              <p className="text-xs text-muted-foreground">
                chesslab recorded {act.reviews} reviews
                {accuracy != null ? ` · ${accuracy}% correct` : ""} · {minutes(act.minutesTrained)}
                {act.drillSetsCompleted > 0 ? ` · ${act.drillSetsCompleted} drill finished` : ""}
              </p>
            )}
          </div>
          {data.totals.length > 0 && (
            <ul className="flex flex-wrap gap-2">
              {data.totals.map((t) => (
                <li key={t.category} className={`px-2 py-1 rounded-md text-xs ${CATEGORY_COLORS[t.category]}`}>
                  {PLAN_CATEGORY_LABELS[t.category]}: {t.done}/{t.items}
                  {t.plannedMinutes > 0 ? ` · ${minutes(t.doneMinutes)} / ${minutes(t.plannedMinutes)}` : ""}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {data ? (
        <div className="space-y-3">
          {data.days.map((d) => {
            const isToday = d.date === today;
            const dayMinutes = d.items.reduce((a, i) => a + (i.minutes ?? 0), 0);
            return (
              <section
                key={d.date}
                aria-label={dayLabel(d.date)}
                className={`rounded-xl border p-3 sm:p-4 ${isToday ? "border-primary/60 bg-primary/5" : "border-border"}`}>
                <div className="flex items-baseline justify-between">
                  <h2 className="text-sm font-semibold text-foreground">
                    {dayLabel(d.date)}
                    {isToday && <span className="ml-2 text-xs font-medium text-primary">Today</span>}
                  </h2>
                  {dayMinutes > 0 && <span className="text-xs text-muted-foreground">{minutes(dayMinutes)}</span>}
                </div>
                {d.items.length > 0 && (
                  <ul className="mt-1">
                    {d.items.map((item) => (
                      <ItemRow
                        key={item.id}
                        item={item}
                        onStatus={(status) => run(() => send(`/api/plan/items/${item.id}`, "PATCH", { status }))}
                        onDelete={() => run(() => send(`/api/plan/items/${item.id}`, "DELETE"))}
                        onStart={() => start(item)}
                      />
                    ))}
                  </ul>
                )}
                <AddItemForm date={d.date} onAdd={(item) => run(() => send("/api/plan/items", "POST", item))} />
              </section>
            );
          })}
        </div>
      ) : (
        !error && <p className="text-sm text-muted-foreground">Loading…</p>
      )}

      {data && (
        <section className="space-y-2">
          <h2 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Week notes</h2>
          <textarea
            value={note}
            onChange={(e) => {
              setNote(e.target.value);
              setNoteSaved(false);
            }}
            maxLength={5000}
            rows={4}
            placeholder="How did the week go? What felt hard, what to change next week…"
            aria-label="Week notes"
            className="w-full rounded-lg bg-surface-2 border border-border/50 p-3 text-sm text-foreground"
          />
          <Button
            size="sm"
            variant="outline"
            disabled={noteSaved}
            onClick={() => run(() => send("/api/plan/note", "PUT", { week: weekStart, notes: note }))}>
            {noteSaved ? "Saved" : "Save notes"}
          </Button>
        </section>
      )}
    </AppPage>
  );
}
