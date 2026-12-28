/**
 * Tools the chesslab connector exposes. Every handler acts only on the
 * user the API key belongs to (ctx.userId).
 */
import { after } from "next/server";
import { prisma } from "@/lib/prisma";
import { ToolError, type ToolDefinition } from "@/lib/mcp/protocol";
import {
  MAX_ITEMS_PER_REQUEST,
  PLAN_CATEGORIES,
  PLAN_STATUSES,
  addDays,
  formatDay,
  parseDay,
  validatePlanItem,
  validatePlanPatch,
  weekStartOf,
  type PlanItemInput,
} from "@/lib/plan";
import {
  PlanLimitError,
  copyWeek,
  createItems,
  deleteItems,
  getWeek,
  getWeekActivity,
  setWeekNote,
  updateItem,
} from "@/lib/planStore";
import { getRepertoireOverview } from "@/lib/repertoireOverview";
import { deleteRepertoireLine } from "@/lib/repertoireLineDelete";
import { resetRepertoireProgress } from "@/lib/repertoireReset";
import { MAX_MOVE_NOTE_LENGTH, findEntryByMoves, readMoveNote } from "@/lib/repertoireNotes";
import { convertSanToUci, ensureUserRepertoires, saveRepertoireLine } from "@/lib/repertoire";
import { recomputeRepertoireLeaves } from "@/lib/repertoireLeaves";
import { runGapAnalysis, type GapFilters } from "@/lib/gapAnalysis";
import { clearDuePuzzles, getDuePuzzleSummary } from "@/lib/puzzleQueue";

export const MCP_INSTRUCTIONS = [
  "chesslab is the user's chess training app: a weekly training planner, an opening repertoire",
  "trained with spaced repetition, and tactics drills.",
  "Dates are YYYY-MM-DD calendar days and weeks start on Monday; pass the user's local date.",
  "Plan categories: " + PLAN_CATEGORIES.join(", ") + ".",
  "Never delete repertoire lines or plan items, reset repertoire progress or clear due puzzles, without the user's",
  "explicit approval in the conversation: list what you would change and wait for their yes first.",
  "The same goes for move notes: show the user the exact text and write only what they approve.",
].join(" ");

// ── argument helpers ─────────────────────────────────────────────────────

function dayArg(args: Record<string, unknown>, key: string, fallbackToday = true): Date {
  const v = args[key];
  if (v === undefined || v === null || v === "") {
    if (fallbackToday) return parseDay(formatDay(new Date()))!;
    throw new ToolError(`${key} is required (YYYY-MM-DD)`);
  }
  const d = parseDay(v);
  if (!d) throw new ToolError(`${key} must be a date written YYYY-MM-DD`);
  return d;
}

function colorArg(args: Record<string, unknown>): "white" | "black" {
  if (args.color === "white" || args.color === "black") return args.color;
  throw new ToolError('color must be "white" or "black"');
}

function intArg(args: Record<string, unknown>, key: string, def: number, min: number, max: number): number {
  const v = args[key];
  if (v === undefined || v === null) return def;
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) {
    throw new ToolError(`${key} must be a whole number from ${min} to ${max}`);
  }
  return v;
}

function stringArray(args: Record<string, unknown>, key: string, max: number): string[] {
  const v = args[key];
  if (!Array.isArray(v) || v.length === 0 || v.some((x) => typeof x !== "string")) {
    throw new ToolError(`${key} must be a non-empty list of strings`);
  }
  if (v.length > max) throw new ToolError(`${key} can hold at most ${max} entries`);
  return v as string[];
}

/** Accept ["e4","c6"] or "1.e4 c6 2.d4" and return bare SAN moves. */
function sanMovesArg(v: unknown): string[] {
  const raw = Array.isArray(v) ? v.join(" ") : typeof v === "string" ? v : "";
  const moves = raw
    .replace(/\d+\s*\.(\.\.)?/g, " ")
    .split(/\s+/)
    .map((t) => t.replace(/[!?]+$/, "").trim())
    .filter((t) => t && t !== "..." && !["*", "1-0", "0-1", "1/2-1/2"].includes(t));
  if (moves.length === 0) throw new ToolError("moves must list the line from the starting position");
  return moves;
}

const dateSchema = { type: "string", description: "Calendar day, YYYY-MM-DD", pattern: "^\\d{4}-\\d{2}-\\d{2}$" };
const itemFields = {
  date: dateSchema,
  category: { type: "string", enum: [...PLAN_CATEGORIES] },
  title: { type: "string", maxLength: 200 },
  minutes: { type: "integer", minimum: 0, maximum: 600 },
  notes: { type: "string", maxLength: 2000 },
  link: {
    type: "string",
    maxLength: 500,
    description:
      "Where the item's Start button goes: a chesslab path (e.g. /tactics/drills/<id>, /training, /tactics) or an https URL (e.g. a Chessable course). Omit to use the category default.",
  },
  targetCount: {
    type: "integer",
    minimum: 1,
    maximum: 1000,
    description: "Number of puzzles or opening positions to complete; the app counts them after Start.",
  },
};

// ── planner tools ────────────────────────────────────────────────────────

const plannerTools: ToolDefinition[] = [
  {
    name: "get_week_plan",
    title: "Get a week's training plan",
    description:
      "The training plan for the week containing `week` (default: this week): items per day with their status (todo, done, skipped), planned vs done minutes per category, the week's review notes, and what chesslab recorded on its own that week (puzzle and opening reviews, accuracy, minutes, completed drills).",
    inputSchema: { type: "object", properties: { week: dateSchema } },
    annotations: { readOnlyHint: true },
    handler: async (args, { userId }) => {
      const monday = weekStartOf(dayArg(args, "week"));
      const [week, activity] = await Promise.all([getWeek(userId, monday), getWeekActivity(userId, monday)]);
      return { ...week, activity };
    },
  },
  {
    name: "review_weeks",
    title: "Review past training weeks",
    description:
      "Summaries of the last `weeks` weeks (default 4) ending with the week containing `end_week` (default: this week): per category planned/done minutes, every item with its status and notes, the user's week notes and chesslab's recorded activity. Use it to review how training went before planning the next week.",
    inputSchema: {
      type: "object",
      properties: {
        weeks: { type: "integer", minimum: 1, maximum: 12, default: 4 },
        end_week: dateSchema,
      },
    },
    annotations: { readOnlyHint: true },
    handler: async (args, { userId }) => {
      const n = intArg(args, "weeks", 4, 1, 12);
      const lastMonday = weekStartOf(dayArg(args, "end_week"));
      const mondays = Array.from({ length: n }, (_, i) => addDays(lastMonday, -7 * (n - 1 - i)));
      const weeks = await Promise.all(
        mondays.map(async (m) => {
          const [week, activity] = await Promise.all([getWeek(userId, m), getWeekActivity(userId, m)]);
          return {
            weekStart: week.weekStart,
            totals: week.totals,
            items: week.days.flatMap((d) =>
              d.items.map((i) => ({
                date: i.date,
                category: i.category,
                title: i.title,
                minutes: i.minutes,
                ...(i.targetCount ? { targetCount: i.targetCount } : {}),
                status: i.status,
                ...(i.notes ? { notes: i.notes } : {}),
              })),
            ),
            note: week.note,
            activity,
          };
        }),
      );
      return { weeks };
    },
  },
  {
    name: "add_plan_items",
    title: "Add items to the training plan",
    description: `Add to-do items to the plan (up to ${MAX_ITEMS_PER_REQUEST} per call). Each item goes at the end of its day.`,
    inputSchema: {
      type: "object",
      properties: {
        items: {
          type: "array",
          maxItems: MAX_ITEMS_PER_REQUEST,
          items: { type: "object", properties: itemFields, required: ["date", "category", "title"] },
        },
      },
      required: ["items"],
    },
    handler: async (args, { userId }) => {
      if (!Array.isArray(args.items) || args.items.length === 0) throw new ToolError("items must be a non-empty list");
      if (args.items.length > MAX_ITEMS_PER_REQUEST) {
        throw new ToolError(`At most ${MAX_ITEMS_PER_REQUEST} items per call`);
      }
      const inputs: PlanItemInput[] = args.items.map((raw, i) => {
        const v = validatePlanItem(raw);
        if (!v.ok) throw new ToolError(`Item ${i + 1}: ${v.error}`);
        return v.value;
      });
      try {
        return { created: await createItems(userId, inputs) };
      } catch (e) {
        if (e instanceof PlanLimitError) throw new ToolError(e.message);
        throw e;
      }
    },
  },
  {
    name: "update_plan_item",
    title: "Update a plan item",
    description: "Change any of an item's fields, including moving it to another day or setting its status.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" }, ...itemFields, status: { type: "string", enum: [...PLAN_STATUSES] } },
      required: ["id"],
    },
    annotations: { idempotentHint: true },
    handler: async (args, { userId }) => {
      if (typeof args.id !== "string") throw new ToolError("id is required");
      const { id, ...rest } = args;
      const v = validatePlanPatch(rest);
      if (!v.ok) throw new ToolError(v.error);
      const item = await updateItem(userId, id, v.value);
      if (!item) throw new ToolError(`No plan item with id ${id}`);
      return { item };
    },
  },
  {
    name: "delete_plan_items",
    title: "Delete plan items",
    description: "Delete plan items by id. Only call this after the user approved deleting them.",
    inputSchema: {
      type: "object",
      properties: { ids: { type: "array", items: { type: "string" }, maxItems: MAX_ITEMS_PER_REQUEST } },
      required: ["ids"],
    },
    annotations: { destructiveHint: true },
    handler: async (args, { userId }) => ({
      deleted: await deleteItems(userId, stringArray(args, "ids", MAX_ITEMS_PER_REQUEST)),
    }),
  },
  {
    name: "copy_week",
    title: "Copy a week's plan",
    description:
      "Copy every item of the week containing `from` into the week containing `to`, on the same weekdays, as to-do.",
    inputSchema: { type: "object", properties: { from: dateSchema, to: dateSchema }, required: ["from", "to"] },
    handler: async (args, { userId }) => {
      const from = weekStartOf(dayArg(args, "from", false));
      const to = weekStartOf(dayArg(args, "to", false));
      if (from.getTime() === to.getTime()) throw new ToolError("from and to are in the same week");
      try {
        return { created: await copyWeek(userId, from, to) };
      } catch (e) {
        if (e instanceof PlanLimitError) throw new ToolError(e.message);
        throw e;
      }
    },
  },
  {
    name: "set_week_note",
    title: "Write a week's review notes",
    description:
      "Replace the review notes of the week containing `week`. Empty text removes them. Read the existing notes first and keep what the user wrote unless they asked to change it.",
    inputSchema: {
      type: "object",
      properties: { week: dateSchema, notes: { type: "string", maxLength: 5000 } },
      required: ["week", "notes"],
    },
    annotations: { idempotentHint: true },
    handler: async (args, { userId }) => {
      if (typeof args.notes !== "string") throw new ToolError("notes must be text");
      const monday = weekStartOf(dayArg(args, "week", false));
      return { weekStart: formatDay(monday), note: await setWeekNote(userId, monday, args.notes) };
    },
  },
];

// ── repertoire tools ─────────────────────────────────────────────────────

const repertoireTools: ToolDefinition[] = [
  {
    name: "get_repertoire",
    title: "Read the opening repertoire",
    description:
      "Every line of the user's white or black repertoire as a full move sequence, with its opening name, family and training state: how many of the user's moves are still being learned, the weakest ease along the line (2.5 is the default; lower means the user keeps forgetting it) and how many moves are due. Also lists the families with their line counts. Filter with `family` (substring, e.g. \"Caro-Kann\").",
    inputSchema: {
      type: "object",
      properties: {
        color: { type: "string", enum: ["white", "black"] },
        family: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 500, default: 200 },
      },
      required: ["color"],
    },
    annotations: { readOnlyHint: true },
    handler: async (args, { userId }) =>
      getRepertoireOverview(userId, colorArg(args), {
        family: typeof args.family === "string" ? args.family : undefined,
        limit: intArg(args, "limit", 200, 1, 500),
      }),
  },
  {
    name: "find_repertoire_gaps",
    title: "Find repertoire gaps from real games",
    description:
      "Fetch the user's recent games from chess.com and/or Lichess and find positions where they had to move but their repertoire has no saved answer, grouped by position and sorted by how often it happened, with what was played next. Takes up to a minute.",
    inputSchema: {
      type: "object",
      properties: {
        color: { type: "string", enum: ["white", "black"] },
        chesscom_username: { type: "string" },
        lichess_username: { type: "string" },
        max_games: { type: "integer", minimum: 10, maximum: 500, default: 200 },
        time_classes: {
          type: "array",
          items: { type: "string", enum: ["bullet", "blitz", "rapid", "classical"] },
        },
        limit: { type: "integer", minimum: 1, maximum: 50, default: 15 },
      },
      required: ["color"],
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
    handler: async (args, { userId }) => {
      const color = colorArg(args);
      const chesscomUsername =
        typeof args.chesscom_username === "string" ? args.chesscom_username.trim() || undefined : undefined;
      const lichessUsername =
        typeof args.lichess_username === "string" ? args.lichess_username.trim() || undefined : undefined;
      if (!chesscomUsername && !lichessUsername) {
        throw new ToolError("Give chesscom_username or lichess_username");
      }
      const timeClasses = Array.isArray(args.time_classes)
        ? args.time_classes.filter((t): t is string =>
            typeof t === "string" && ["bullet", "blitz", "rapid", "classical"].includes(t),
          )
        : undefined;
      const filters: GapFilters = {
        chesscomUsername,
        lichessUsername,
        timeClasses,
        color,
        maxGames: intArg(args, "max_games", 200, 10, 500),
      };
      const reps = await prisma.repertoire.findMany({
        where: { userId },
        select: { color: true, entries: { select: { position: { select: { fen: true } } } } },
      });
      const result = await runGapAnalysis(
        filters,
        reps.map((r) => ({
          color: r.color === "White" ? ("white" as const) : ("black" as const),
          fens: r.entries.map((e) => e.position.fen),
        })),
      );
      const fmt = (sans: string[], startPly: number) =>
        sans
          .map((m, i) => {
            const ply = startPly + i;
            if (ply % 2 === 0) return `${ply / 2 + 1}.${m}`;
            return i === 0 ? `${Math.floor(ply / 2) + 1}...${m}` : m;
          })
          .join(" ");
      const limit = intArg(args, "limit", 15, 1, 50);
      const gaps = (color === "white" ? result.whiteGaps : result.blackGaps).slice(0, limit).map((g) => ({
        reachedAfter: fmt(g.precedingSans, 0),
        occurrences: g.occurrences,
        whatFollowed: g.continuations.map((c) => ({
          moves: fmt(c.sans, g.precedingSans.length),
          count: c.count,
        })),
        sampleGames: g.sampleGameUrls.slice(0, 2),
      }));
      return { gamesFetched: result.gamesFetched, gamesAnalyzed: result.gamesAnalyzed, gaps, errors: result.errors };
    },
  },
  {
    name: "add_repertoire_line",
    title: "Add a line to the repertoire",
    description:
      "Save a line from the starting position, e.g. \"1.e4 c6 2.d4 d5 3.e5 Bf5\". It must end with the user's own move (white repertoire: odd number of moves; black: even). Moves already saved are kept; new moves start in the learning phase.",
    inputSchema: {
      type: "object",
      properties: {
        color: { type: "string", enum: ["white", "black"] },
        moves: { type: "string", description: "SAN moves from the start, with or without move numbers" },
      },
      required: ["color", "moves"],
    },
    handler: async (args, { userId }) => {
      const color = colorArg(args);
      const san = sanMovesArg(args.moves);
      let uci: string[];
      try {
        uci = convertSanToUci(san);
      } catch (e) {
        throw new ToolError(`Illegal move sequence: ${(e as Error).message}`);
      }
      await ensureUserRepertoires(userId);
      try {
        const { entriesCreated, repertoireId } = await saveRepertoireLine(userId, color, [], san, uci);
        if (entriesCreated > 0) await recomputeRepertoireLeaves(repertoireId);
        return { entriesCreated };
      } catch (e) {
        throw new ToolError((e as Error).message);
      }
    },
  },
  {
    name: "delete_repertoire_line",
    title: "Delete a line from the repertoire",
    description:
      "Delete a line by its lineId from get_repertoire: the line's moves down to where it branches off a line that stays, plus anything saved below it. Only call this after the user explicitly approved deleting this exact line.",
    inputSchema: { type: "object", properties: { line_id: { type: "string" } }, required: ["line_id"] },
    annotations: { destructiveHint: true },
    handler: async (args, { userId }) => {
      if (typeof args.line_id !== "string") throw new ToolError("line_id is required");
      const r = await deleteRepertoireLine(userId, args.line_id);
      if (r.status !== "ok") throw new ToolError(`No repertoire line with id ${args.line_id}`);
      if (!r.leavesUpdated) {
        after(async () => {
          try {
            await recomputeRepertoireLeaves(r.repertoireId);
          } catch (e) {
            console.error("Failed to recompute isLeaf after MCP delete:", e);
          }
        });
      }
      return { deletedMoves: r.deletedCount };
    },
  },
  {
    name: "set_move_notes",
    title: "Set notes on repertoire moves",
    description: `Attach a short note to one of the user's own moves: why the move is played and the plan that follows, in 1-3 sentences (max ${MAX_MOVE_NOTE_LENGTH} characters). Plans and ideas, not long variations. The app shows it after the move is played or revealed in training, and in the line viewer. A move shared by several lines (or reached by transposition) has one note. \`moves\` is the line from the start ending with the move being annotated, e.g. "1.e4 c6 2.d4 d5 3.e5 Bf5 4.Nf3" for White's 4.Nf3. An empty note removes it. Up to 50 notes per call; get_repertoire lists existing notes. Only write notes whose exact text the user approved.`,
    inputSchema: {
      type: "object",
      properties: {
        color: { type: "string", enum: ["white", "black"] },
        notes: {
          type: "array",
          maxItems: 50,
          items: {
            type: "object",
            properties: {
              moves: { type: "string", description: "SAN moves from the start, ending with the annotated move" },
              note: { type: "string", maxLength: MAX_MOVE_NOTE_LENGTH },
            },
            required: ["moves", "note"],
          },
        },
      },
      required: ["color", "notes"],
    },
    annotations: { idempotentHint: true },
    handler: async (args, { userId }) => {
      const color = colorArg(args);
      if (!Array.isArray(args.notes) || args.notes.length === 0) throw new ToolError("notes must be a non-empty list");
      if (args.notes.length > 50) throw new ToolError("At most 50 notes per call");
      const results = [];
      for (const item of args.notes as { moves?: unknown; note?: unknown }[]) {
        const label = typeof item?.moves === "string" ? item.moves : "";
        const note = readMoveNote(item?.note);
        if (!note.ok) {
          results.push({ moves: label, error: note.error });
          continue;
        }
        let san: string[];
        try {
          san = sanMovesArg(item?.moves);
        } catch (e) {
          results.push({ moves: label, error: (e as Error).message });
          continue;
        }
        const found = await findEntryByMoves(userId, color, san);
        if ("error" in found) {
          results.push({ moves: label, error: found.error });
          continue;
        }
        await prisma.repertoireEntry.update({ where: { id: found.id }, data: { note: note.value } });
        results.push({ moves: label, saved: note.value ? "set" : "cleared" });
      }
      return { results };
    },
  },
  {
    name: "reset_repertoire_progress",
    title: "Reset repertoire moves to learning",
    description:
      "Put moves back into the learning phase, due now as if new, for when the user hasn't trained in a long time and no longer knows lines the app still counts as mastered. The lines themselves are kept; their training progress is lost and can't be restored. Scope: `line_id` (a lineId from get_repertoire: that line's moves from where it branches off, plus anything below it), or `color` with an optional exact `family` name from get_repertoire (every line in that family), or `color` alone (the whole repertoire for that colour). Only call this after the user explicitly approved this exact reset.",
    inputSchema: {
      type: "object",
      properties: {
        line_id: { type: "string" },
        color: { type: "string", enum: ["white", "black"] },
        family: { type: "string", description: "Family name as get_repertoire lists it, e.g. \"Caro-Kann Defense\"" },
      },
    },
    annotations: { destructiveHint: true, idempotentHint: true },
    handler: async (args, { userId }) => {
      const lineId = typeof args.line_id === "string" ? args.line_id : "";
      const color = args.color === "white" || args.color === "black" ? args.color : null;
      const family = typeof args.family === "string" ? args.family.trim() : "";
      if (!lineId && !color) throw new ToolError("Give line_id, or color with an optional family");
      const r = await resetRepertoireProgress(
        userId,
        lineId ? { lineId } : family ? { color: color!, family } : { color: color! },
      );
      if (r.status !== "ok") throw new ToolError(`No repertoire line with id ${lineId}`);
      if (r.resetCount === 0 && family) {
        throw new ToolError(`No lines in family "${family}"; use a family name exactly as get_repertoire lists it`);
      }
      return { resetMoves: r.resetCount };
    },
  },
];

const puzzleTools: ToolDefinition[] = [
  {
    name: "get_due_puzzles",
    title: "Due tactics puzzles by rating",
    description:
      "How many tactics puzzles are due for review now, by 200-point rating band. With `below_rating`, also how many of those are rated below it and the easiest few, which is what clear_due_puzzles would remove. Counts only catalog tactics puzzles, not the user's own imported sets.",
    inputSchema: {
      type: "object",
      properties: { below_rating: { type: "integer", minimum: 400, maximum: 3500 } },
    },
    annotations: { readOnlyHint: true },
    handler: async (args, { userId }) => {
      const below = args.below_rating === undefined ? undefined : intArg(args, "below_rating", 0, 400, 3500);
      return getDuePuzzleSummary(userId, below);
    },
  },
  {
    name: "clear_due_puzzles",
    title: "Clear easy due tactics puzzles",
    description:
      "Remove the due tactics puzzles rated below `below_rating` from the user's review queue. Their review history for those puzzles is deleted and can't be restored; puzzles not due yet, puzzles at or above the rating, and the user's own imported sets are kept. Check the count with get_due_puzzles first, and only call this after the user explicitly approved clearing below this exact rating.",
    inputSchema: {
      type: "object",
      properties: { below_rating: { type: "integer", minimum: 400, maximum: 3500 } },
      required: ["below_rating"],
    },
    annotations: { destructiveHint: true, idempotentHint: true },
    handler: async (args, { userId }) => {
      if (args.below_rating === undefined) throw new ToolError("below_rating is required");
      const below = intArg(args, "below_rating", 0, 400, 3500);
      return { cleared: await clearDuePuzzles(userId, below), belowRating: below };
    },
  },
];

export const MCP_TOOLS: ToolDefinition[] = [...plannerTools, ...repertoireTools, ...puzzleTools];
