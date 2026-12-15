/**
 * The user's own puzzles (positions imported from books, courses, etc.).
 *
 * GET              → { sets: [{ name, count }] }
 * GET ?set=<name>  → { puzzles: [...] } for that set, in import order
 * POST             → import into a set. Body is either
 *                      { setName, pgn }                       (bulk PGN), or
 *                      { setName, fen, solution, notes? }    (one position)
 *                    → { created, errors: [{ index, title, error }] }
 * DELETE ?set=<name> → delete a whole set
 *
 * Custom puzzles are private: every query here is scoped to ownerId, and
 * the shared catalog queries (puzzles/next, drillSelection) exclude them
 * with `ownerId IS NULL`.
 */

import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  MAX_CUSTOM_PUZZLES_PER_USER,
  MAX_NOTES_LENGTH,
  MAX_PGN_LENGTH,
  MAX_PUZZLES_PER_IMPORT,
  MAX_SET_NAME_LENGTH,
  parsePgnBulk,
  parseSinglePuzzle,
  type BulkParseResult,
} from "@/lib/customPuzzles";
import { deleteCustomPuzzles } from "@/lib/customPuzzleStore";

function cleanSetName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.trim().replace(/\s+/g, " ");
  if (!name || name.length > MAX_SET_NAME_LENGTH) return null;
  return name;
}

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = session.user.id;
    const setParam = request.nextUrl.searchParams.get("set");

    if (setParam !== null) {
      const setName = cleanSetName(setParam);
      if (!setName) {
        return NextResponse.json({ error: "Invalid set name" }, { status: 400 });
      }
      const puzzles = await prisma.puzzle.findMany({
        where: { ownerId: userId, setName },
        orderBy: { setOrder: "asc" },
        select: { id: true, fen: true, moves: true, notes: true, setOrder: true },
      });
      return NextResponse.json({ puzzles });
    }

    const groups = await prisma.puzzle.groupBy({
      by: ["setName"],
      where: { ownerId: userId },
      _count: { _all: true },
      orderBy: { setName: "asc" },
    });
    return NextResponse.json({
      sets: groups
        .filter((g) => g.setName !== null)
        .map((g) => ({ name: g.setName as string, count: g._count._all })),
    });
  } catch (err) {
    console.error("Error listing custom puzzles:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = session.user.id;

    let body: Record<string, unknown>;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }

    const setName = cleanSetName(body.setName);
    if (!setName) {
      return NextResponse.json(
        { error: `Set name is required (max ${MAX_SET_NAME_LENGTH} characters)` },
        { status: 400 },
      );
    }

    let parsed: BulkParseResult;
    let notes: string | null = null;
    if (typeof body.pgn === "string") {
      if (body.pgn.length > MAX_PGN_LENGTH) {
        return NextResponse.json({ error: "PGN is too large" }, { status: 413 });
      }
      parsed = parsePgnBulk(body.pgn);
    } else if (typeof body.fen === "string" && typeof body.solution === "string") {
      if (typeof body.notes === "string" && body.notes.trim()) {
        notes = body.notes.trim().slice(0, MAX_NOTES_LENGTH);
      }
      const r = parseSinglePuzzle(body.fen, body.solution);
      parsed = r.ok
        ? { puzzles: [r.puzzle], errors: [] }
        : { puzzles: [], errors: [{ index: 1, title: null, error: r.error }] };
    } else {
      return NextResponse.json(
        { error: "Send either { pgn } or { fen, solution }" },
        { status: 400 },
      );
    }

    if (parsed.puzzles.length === 0) {
      return NextResponse.json(
        { error: "No valid puzzles found", created: 0, errors: parsed.errors },
        { status: 400 },
      );
    }
    if (parsed.puzzles.length > MAX_PUZZLES_PER_IMPORT) {
      return NextResponse.json(
        {
          error: `At most ${MAX_PUZZLES_PER_IMPORT} puzzles per import — split the paste into smaller chunks`,
        },
        { status: 413 },
      );
    }

    const [owned, last] = await Promise.all([
      prisma.puzzle.count({ where: { ownerId: userId } }),
      prisma.puzzle.aggregate({
        where: { ownerId: userId, setName },
        _max: { setOrder: true },
      }),
    ]);
    if (owned + parsed.puzzles.length > MAX_CUSTOM_PUZZLES_PER_USER) {
      return NextResponse.json(
        {
          error: `You can keep at most ${MAX_CUSTOM_PUZZLES_PER_USER} custom puzzles (you have ${owned})`,
        },
        { status: 422 },
      );
    }
    const startOrder = (last._max.setOrder ?? 0) + 1;

    await prisma.puzzle.createMany({
      data: parsed.puzzles.map((p, i) => ({
        ownerId: userId,
        setName,
        setOrder: startOrder + i,
        fen: p.fen,
        moves: p.moves,
        // Not a real rating; custom puzzles never enter the rated pools.
        rating: 0,
        themes: [],
        categories: [],
        notes: notes ?? p.title,
      })),
    });

    return NextResponse.json({
      created: parsed.puzzles.length,
      errors: parsed.errors,
    });
  } catch (err) {
    console.error("Error importing custom puzzles:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = session.user.id;
    const setName = cleanSetName(request.nextUrl.searchParams.get("set"));
    if (!setName) {
      return NextResponse.json({ error: "Invalid set name" }, { status: 400 });
    }
    const rows = await prisma.puzzle.findMany({
      where: { ownerId: userId, setName },
      select: { id: true },
    });
    const deleted = await deleteCustomPuzzles(
      userId,
      rows.map((r) => r.id),
    );
    return NextResponse.json({ deleted });
  } catch (err) {
    console.error("Error deleting custom set:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
