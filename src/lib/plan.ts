/**
 * Weekly training planner: calendar helpers and input validation.
 *
 * Dates are calendar days written "YYYY-MM-DD", with no time zone: the
 * client sends its own local date, and the database stores them in DATE
 * columns. A week starts on Monday.
 *
 * No prisma here, so this is unit-testable and shared by the API routes,
 * the MCP connector and the client.
 */

export const PLAN_CATEGORIES = [
  "tactics",
  "endgames",
  "calculation",
  "plans",
  "openings",
  "games",
  "review",
  "other",
] as const;
export type PlanCategory = (typeof PLAN_CATEGORIES)[number];

export const PLAN_CATEGORY_LABELS: Record<PlanCategory, string> = {
  tactics: "Tactics",
  endgames: "Endgames",
  calculation: "Calculation",
  plans: "Plans",
  openings: "Openings",
  games: "Games",
  review: "Review",
  other: "Other",
};

export const PLAN_STATUSES = ["todo", "done", "skipped"] as const;
export type PlanStatus = (typeof PLAN_STATUSES)[number];

export const MAX_PLAN_TITLE_LENGTH = 200;
export const MAX_PLAN_NOTES_LENGTH = 2000;
export const MAX_WEEK_NOTES_LENGTH = 5000;
export const MAX_PLAN_MINUTES = 600;
export const MAX_PLAN_TARGET = 1000;
export const MAX_PLAN_LINK_LENGTH = 500;
export const MAX_ITEMS_PER_DAY = 30;
export const MAX_ITEMS_PER_REQUEST = 100;

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Parse "YYYY-MM-DD" into a UTC-midnight Date, or null if invalid. */
export function parseDay(value: unknown): Date | null {
  if (typeof value !== "string") return null;
  const m = DATE_RE.exec(value.trim());
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  // Reject rollovers such as 2026-02-31.
  if (formatDay(d) !== value.trim()) return null;
  return d;
}

/** Format a UTC-midnight Date as "YYYY-MM-DD". */
export function formatDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(d: Date, n: number): Date {
  return new Date(d.getTime() + n * 86_400_000);
}

/** Monday of the week that contains `d` (UTC-midnight in, UTC-midnight out). */
export function weekStartOf(d: Date): Date {
  const dow = d.getUTCDay(); // 0 = Sunday
  return addDays(d, dow === 0 ? -6 : 1 - dow);
}

/** The seven days of the week starting at `monday`. */
export function weekDays(monday: Date): Date[] {
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

/** Today's date in the caller's local time zone, as "YYYY-MM-DD". */
export function localToday(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function isPlanCategory(v: unknown): v is PlanCategory {
  return typeof v === "string" && (PLAN_CATEGORIES as readonly string[]).includes(v);
}

export function isPlanStatus(v: unknown): v is PlanStatus {
  return typeof v === "string" && (PLAN_STATUSES as readonly string[]).includes(v);
}

export interface PlanItemInput {
  date: Date;
  category: PlanCategory;
  title: string;
  minutes: number | null;
  notes: string | null;
  link: string | null;
  targetCount: number | null;
}

export type PlanItemPatch = Partial<PlanItemInput> & { status?: PlanStatus };

type Validated<T> = { ok: true; value: T } | { ok: false; error: string };

function readMinutes(v: unknown): Validated<number | null> {
  if (v === undefined || v === null || v === "") return { ok: true, value: null };
  const n = typeof v === "string" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > MAX_PLAN_MINUTES) {
    return { ok: false, error: `minutes must be a whole number from 0 to ${MAX_PLAN_MINUTES}` };
  }
  return { ok: true, value: n };
}

function readTarget(v: unknown): Validated<number | null> {
  if (v === undefined || v === null || v === "") return { ok: true, value: null };
  const n = typeof v === "string" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > MAX_PLAN_TARGET) {
    return { ok: false, error: `targetCount must be a whole number from 1 to ${MAX_PLAN_TARGET}` };
  }
  return { ok: true, value: n };
}

/** An in-app path ("/tactics/drills") or an http(s) URL. Anything else (javascript:, data:) is refused. */
function readLink(v: unknown): Validated<string | null> {
  if (v === undefined || v === null || v === "") return { ok: true, value: null };
  if (typeof v !== "string") return { ok: false, error: "link must be text" };
  const t = v.trim();
  const bad = { ok: false as const, error: "link must be an app path starting with / or an http(s) URL" };
  if (!t || t.length > MAX_PLAN_LINK_LENGTH) return bad;
  if (t.startsWith("/")) return t.startsWith("//") || t.includes("\\") ? bad : { ok: true, value: t };
  try {
    const u = new URL(t);
    return u.protocol === "https:" || u.protocol === "http:" ? { ok: true, value: u.href } : bad;
  } catch {
    return bad;
  }
}

function readNotes(v: unknown): Validated<string | null> {
  if (v === undefined || v === null) return { ok: true, value: null };
  if (typeof v !== "string") return { ok: false, error: "notes must be text" };
  const t = v.trim();
  if (t.length > MAX_PLAN_NOTES_LENGTH) {
    return { ok: false, error: `notes must be at most ${MAX_PLAN_NOTES_LENGTH} characters` };
  }
  return { ok: true, value: t || null };
}

function readTitle(v: unknown): Validated<string> {
  if (typeof v !== "string" || !v.trim()) return { ok: false, error: "title is required" };
  const t = v.trim();
  if (t.length > MAX_PLAN_TITLE_LENGTH) {
    return { ok: false, error: `title must be at most ${MAX_PLAN_TITLE_LENGTH} characters` };
  }
  return { ok: true, value: t };
}

/** Validate a new plan item. */
export function validatePlanItem(raw: unknown): Validated<PlanItemInput> {
  if (!raw || typeof raw !== "object") return { ok: false, error: "item must be an object" };
  const r = raw as Record<string, unknown>;
  const date = parseDay(r.date);
  if (!date) return { ok: false, error: "date must be YYYY-MM-DD" };
  if (!isPlanCategory(r.category)) {
    return { ok: false, error: `category must be one of: ${PLAN_CATEGORIES.join(", ")}` };
  }
  const title = readTitle(r.title);
  if (!title.ok) return title;
  const minutes = readMinutes(r.minutes);
  if (!minutes.ok) return minutes;
  const notes = readNotes(r.notes);
  if (!notes.ok) return notes;
  const link = readLink(r.link);
  if (!link.ok) return link;
  const targetCount = readTarget(r.targetCount);
  if (!targetCount.ok) return targetCount;
  return {
    ok: true,
    value: {
      date,
      category: r.category,
      title: title.value,
      minutes: minutes.value,
      notes: notes.value,
      link: link.value,
      targetCount: targetCount.value,
    },
  };
}

/** Validate a partial update; only the fields present are checked. */
export function validatePlanPatch(raw: unknown): Validated<PlanItemPatch> {
  if (!raw || typeof raw !== "object") return { ok: false, error: "update must be an object" };
  const r = raw as Record<string, unknown>;
  const out: PlanItemPatch = {};
  if ("date" in r) {
    const d = parseDay(r.date);
    if (!d) return { ok: false, error: "date must be YYYY-MM-DD" };
    out.date = d;
  }
  if ("category" in r) {
    if (!isPlanCategory(r.category)) {
      return { ok: false, error: `category must be one of: ${PLAN_CATEGORIES.join(", ")}` };
    }
    out.category = r.category;
  }
  if ("title" in r) {
    const t = readTitle(r.title);
    if (!t.ok) return t;
    out.title = t.value;
  }
  if ("minutes" in r) {
    const m = readMinutes(r.minutes);
    if (!m.ok) return m;
    out.minutes = m.value;
  }
  if ("notes" in r) {
    const n = readNotes(r.notes);
    if (!n.ok) return n;
    out.notes = n.value;
  }
  if ("link" in r) {
    const l = readLink(r.link);
    if (!l.ok) return l;
    out.link = l.value;
  }
  if ("targetCount" in r) {
    const t = readTarget(r.targetCount);
    if (!t.ok) return t;
    out.targetCount = t.value;
  }
  if ("status" in r) {
    if (!isPlanStatus(r.status)) {
      return { ok: false, error: `status must be one of: ${PLAN_STATUSES.join(", ")}` };
    }
    out.status = r.status;
  }
  if (Object.keys(out).length === 0) return { ok: false, error: "nothing to update" };
  return { ok: true, value: out };
}

export interface PlanItemView {
  id: string;
  date: string;
  category: PlanCategory;
  title: string;
  minutes: number | null;
  notes: string | null;
  link: string | null;
  targetCount: number | null;
  status: PlanStatus;
  order: number;
}

/**
 * Where an item's Start button goes: its own link, else a page chosen by
 * category, else null (board or offline work: the timer runs on the planner).
 */
export function startHref(item: { category: PlanCategory; link: string | null }): string | null {
  if (item.link) return item.link;
  const byCategory: Partial<Record<PlanCategory, string>> = {
    tactics: "/tactics/drills",
    openings: "/training",
    review: "/gaps",
  };
  return byCategory[item.category] ?? null;
}

export interface CategoryTotals {
  category: PlanCategory;
  items: number;
  done: number;
  skipped: number;
  plannedMinutes: number;
  doneMinutes: number;
}

/** Planned vs done per category, in PLAN_CATEGORIES order, omitting empty ones. */
export function summarizeItems(items: PlanItemView[]): CategoryTotals[] {
  const by = new Map<PlanCategory, CategoryTotals>();
  for (const it of items) {
    const t =
      by.get(it.category) ??
      { category: it.category, items: 0, done: 0, skipped: 0, plannedMinutes: 0, doneMinutes: 0 };
    t.items++;
    t.plannedMinutes += it.minutes ?? 0;
    if (it.status === "done") {
      t.done++;
      t.doneMinutes += it.minutes ?? 0;
    } else if (it.status === "skipped") {
      t.skipped++;
    }
    by.set(it.category, t);
  }
  return PLAN_CATEGORIES.filter((c) => by.has(c)).map((c) => by.get(c)!);
}
