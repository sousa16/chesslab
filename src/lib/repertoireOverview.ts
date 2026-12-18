/**
 * A flat, line-by-line view of one repertoire, for the MCP connector:
 * every leaf of the tree as a full move sequence, with its opening name
 * and how well the user knows it (spaced-repetition state along the line).
 */
import { PieceColor } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getCachedRepertoireTree, type CachedLineNode } from "@/lib/repertoireTreeCache";

export interface RepertoireLine {
  /** Entry id of the line's last move; pass it to delete the line. */
  lineId: string;
  moves: string;
  opening: string | null;
  eco: string | null;
  family: string;
  /** Your own moves in the line. */
  yourMoves: number;
  /** Your moves still in the learning phase (not yet mastered). */
  learning: number;
  /** Lowest SM-2 ease along the line (2.5 = default; lower = more lapses). */
  weakestEase: number;
  /** Your moves whose review is overdue. */
  due: number;
  /** Notes on your moves along the line, e.g. { move: "5.Nf3", note }. Omitted when none. */
  notes?: { move: string; note: string }[];
}

export interface RepertoireOverview {
  color: "white" | "black";
  totalLines: number;
  families: { name: string; lines: number }[];
  lines: RepertoireLine[];
  truncated: boolean;
}

const OTHER = "Other Lines";

function familyOf(name: string | null): string {
  if (!name) return OTHER;
  const i = name.indexOf(":");
  return i === -1 ? name : name.slice(0, i).trim();
}

function formatMoves(sans: string[]): string {
  return sans.map((m, i) => (i % 2 === 0 ? `${i / 2 + 1}.${m}` : m)).join(" ");
}

export async function getRepertoireOverview(
  userId: string,
  color: "white" | "black",
  opts: { family?: string; limit?: number } = {},
): Promise<RepertoireOverview> {
  const prismaColor = color === "white" ? PieceColor.White : PieceColor.Black;
  const tree = await getCachedRepertoireTree(userId, prismaColor);
  if (!tree.root) return { color, totalLines: 0, families: [], lines: [], truncated: false };

  const srs = await prisma.repertoireEntry.findMany({
    where: { repertoire: { userId, color: prismaColor } },
    select: { id: true, phase: true, easeFactor: true, nextReviewDate: true, note: true },
  });
  const byId = new Map(srs.map((e) => [e.id, e]));
  const now = Date.now();

  const all: RepertoireLine[] = [];
  // A transposed entry hangs under each of its parents with the same
  // subtree; walk it once, through its first parent (as lineEntryIds does).
  const seen = new Set<string>();
  // "5.Nf3" / "5...Nf6": the node's own move, the last of its SAN path.
  const moveLabel = (sans: string[]) => {
    const i = sans.length - 1;
    return i % 2 === 0 ? `${i / 2 + 1}.${sans[i]}` : `${(i + 1) / 2}...${sans[i]}`;
  };
  const walk = (
    node: CachedLineNode,
    path: string[],
    notes: { move: string; note: string }[],
  ) => {
    if (seen.has(node.id)) return;
    seen.add(node.id);
    const ids = byId.has(node.id) ? [...path, node.id] : path;
    const note = byId.get(node.id)?.note;
    if (note) notes = [...notes, { move: moveLabel(node.sanMoves), note }];
    if (node.children.length === 0) {
      if (!byId.has(node.id)) return; // empty virtual root
      const rows = ids.map((id) => byId.get(id)!);
      all.push({
        lineId: node.id,
        moves: formatMoves(node.sanMoves),
        opening: node.openingName,
        eco: node.openingEco,
        family: familyOf(node.openingName),
        yourMoves: rows.length,
        learning: rows.filter((r) => r.phase !== "exponential").length,
        weakestEase: Math.min(...rows.map((r) => Math.round(r.easeFactor * 100) / 100)),
        due: rows.filter((r) => r.nextReviewDate.getTime() <= now).length,
        ...(notes.length ? { notes } : {}),
      });
      return;
    }
    for (const c of node.children) walk(c, ids, notes);
  };
  walk(tree.root, [], []);

  const counts = new Map<string, number>();
  for (const l of all) counts.set(l.family, (counts.get(l.family) ?? 0) + 1);
  const families = Array.from(counts, ([name, lines]) => ({ name, lines })).sort(
    (a, b) => b.lines - a.lines,
  );

  const wanted = opts.family?.trim().toLowerCase();
  const filtered = wanted ? all.filter((l) => l.family.toLowerCase().includes(wanted)) : all;
  const limit = Math.max(1, Math.min(500, opts.limit ?? 200));
  return {
    color,
    totalLines: all.length,
    families,
    lines: filtered.slice(0, limit),
    truncated: filtered.length > limit,
  };
}
