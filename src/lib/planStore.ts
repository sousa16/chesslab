/**
 * Database access for the weekly training planner. Every function is
 * scoped to one user: callers pass the authenticated user's id and never
 * an id taken from the request body.
 */

import { prisma } from "@/lib/prisma";
import {
  MAX_ITEMS_PER_DAY,
  MAX_WEEK_NOTES_LENGTH,
  addDays,
  formatDay,
  summarizeItems,
  weekDays,
  type CategoryTotals,
  type PlanCategory,
  type PlanItemInput,
  type PlanItemPatch,
  type PlanItemView,
  type PlanStatus,
} from "@/lib/plan";

interface PlanItemRow {
  id: string;
  date: Date;
  category: string;
  title: string;
  minutes: number | null;
  notes: string | null;
  link: string | null;
  targetCount: number | null;
  status: string;
  order: number;
}

function toView(r: PlanItemRow): PlanItemView {
  return {
    id: r.id,
    date: formatDay(r.date),
    category: r.category as PlanCategory,
    title: r.title,
    minutes: r.minutes,
    notes: r.notes,
    link: r.link,
    targetCount: r.targetCount,
    status: r.status as PlanStatus,
    order: r.order,
  };
}

const ITEM_SELECT = {
  id: true,
  date: true,
  category: true,
  title: true,
  minutes: true,
  notes: true,
  link: true,
  targetCount: true,
  status: true,
  order: true,
} as const;

export interface WeekActivity {
  /** Puzzle and opening reviews recorded by chesslab that week. */
  reviews: number;
  correct: number;
  incorrect: number;
  minutesTrained: number;
  activeDays: number;
  /** Woodpecker drills whose last cycle was finished that week. */
  drillSetsCompleted: number;
}

export interface PlanWeek {
  weekStart: string;
  days: { date: string; items: PlanItemView[] }[];
  note: string | null;
  totals: CategoryTotals[];
}

export async function getWeek(userId: string, monday: Date): Promise<PlanWeek> {
  const sunday = addDays(monday, 6);
  const [rows, note] = await Promise.all([
    prisma.planItem.findMany({
      where: { userId, date: { gte: monday, lte: sunday } },
      select: ITEM_SELECT,
      orderBy: [{ date: "asc" }, { order: "asc" }, { createdAt: "asc" }],
    }),
    prisma.planWeekNote.findUnique({
      where: { userId_weekStart: { userId, weekStart: monday } },
      select: { notes: true },
    }),
  ]);
  const items = rows.map(toView);
  return {
    weekStart: formatDay(monday),
    days: weekDays(monday).map((d) => {
      const day = formatDay(d);
      return { date: day, items: items.filter((i) => i.date === day) };
    }),
    note: note?.notes ?? null,
    totals: summarizeItems(items),
  };
}

export class PlanLimitError extends Error {}

/** Add items, each at the end of its day. Throws PlanLimitError when a day would be too full. */
export async function createItems(userId: string, inputs: PlanItemInput[]): Promise<PlanItemView[]> {
  if (inputs.length === 0) return [];
  const days = Array.from(new Set(inputs.map((i) => formatDay(i.date))));
  const existing = await prisma.planItem.groupBy({
    by: ["date"],
    where: { userId, date: { in: days.map((d) => new Date(`${d}T00:00:00Z`)) } },
    _count: { _all: true },
    _max: { order: true },
  });
  const next = new Map<string, { count: number; order: number }>();
  for (const e of existing) {
    next.set(formatDay(e.date), { count: e._count._all, order: (e._max.order ?? -1) + 1 });
  }
  const data = inputs.map((i) => {
    const day = formatDay(i.date);
    const slot = next.get(day) ?? { count: 0, order: 0 };
    if (slot.count >= MAX_ITEMS_PER_DAY) {
      throw new PlanLimitError(`${day} already has ${MAX_ITEMS_PER_DAY} items`);
    }
    next.set(day, { count: slot.count + 1, order: slot.order + 1 });
    return { userId, ...i, order: slot.order };
  });
  const created = await prisma.$transaction(
    data.map((d) => prisma.planItem.create({ data: d, select: ITEM_SELECT })),
  );
  return created.map(toView);
}

/** Update one of the user's items. Returns null when it isn't theirs. */
export async function updateItem(
  userId: string,
  id: string,
  patch: PlanItemPatch,
): Promise<PlanItemView | null> {
  const owned = await prisma.planItem.findFirst({ where: { id, userId }, select: { id: true } });
  if (!owned) return null;
  const data: Record<string, unknown> = { ...patch };
  if (patch.status) data.completedAt = patch.status === "done" ? new Date() : null;
  const row = await prisma.planItem.update({ where: { id }, data, select: ITEM_SELECT });
  return toView(row);
}

export async function deleteItems(userId: string, ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;
  const r = await prisma.planItem.deleteMany({ where: { userId, id: { in: ids } } });
  return r.count;
}

/**
 * Copy every item of one week into another, keeping each item's weekday.
 * Copies start as to-do. Returns how many were created.
 */
export async function copyWeek(userId: string, fromMonday: Date, toMonday: Date): Promise<number> {
  const rows = await prisma.planItem.findMany({
    where: { userId, date: { gte: fromMonday, lte: addDays(fromMonday, 6) } },
    select: ITEM_SELECT,
    orderBy: [{ date: "asc" }, { order: "asc" }],
  });
  const shift = Math.round((toMonday.getTime() - fromMonday.getTime()) / 86_400_000);
  const created = await createItems(
    userId,
    rows.map((r) => ({
      date: addDays(r.date, shift),
      category: r.category as PlanCategory,
      title: r.title,
      minutes: r.minutes,
      notes: r.notes,
      link: r.link,
      targetCount: r.targetCount,
    })),
  );
  return created.length;
}

/** Save the week's review notes; empty text removes them. */
export async function setWeekNote(userId: string, monday: Date, notes: string): Promise<string | null> {
  const text = notes.trim().slice(0, MAX_WEEK_NOTES_LENGTH);
  if (!text) {
    await prisma.planWeekNote.deleteMany({ where: { userId, weekStart: monday } });
    return null;
  }
  const row = await prisma.planWeekNote.upsert({
    where: { userId_weekStart: { userId, weekStart: monday } },
    update: { notes: text },
    create: { userId, weekStart: monday, notes: text },
    select: { notes: true },
  });
  return row.notes;
}

/** What chesslab recorded on its own during the week (puzzles, opening reviews, drills). */
export async function getWeekActivity(userId: string, monday: Date): Promise<WeekActivity> {
  const sunday = addDays(monday, 6);
  const [days, drills] = await Promise.all([
    prisma.dailyActivity.findMany({
      where: { userId, date: { gte: monday, lte: sunday } },
      select: { correctCount: true, incorrectCount: true, timeSpentMs: true, positionsReviewed: true },
    }),
    prisma.drillSession.count({
      where: { userId, status: "completed", completedAt: { gte: monday, lt: addDays(monday, 7) } },
    }),
  ]);
  let reviews = 0;
  let correct = 0;
  let incorrect = 0;
  let ms = 0;
  let activeDays = 0;
  for (const d of days) {
    reviews += d.positionsReviewed;
    correct += d.correctCount;
    incorrect += d.incorrectCount;
    ms += d.timeSpentMs;
    if (d.positionsReviewed > 0) activeDays++;
  }
  return {
    reviews,
    correct,
    incorrect,
    minutesTrained: Math.round(ms / 60_000),
    activeDays,
    drillSetsCompleted: drills,
  };
}
