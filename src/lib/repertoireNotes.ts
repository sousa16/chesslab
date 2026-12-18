/**
 * Notes on repertoire moves: a short "why this move / what's the plan"
 * attached to one RepertoireEntry (your move in one position), so lines
 * that transpose into that position share it.
 *
 * Shared by the app API (PATCH /api/repertoire-entries/[id], GET .../notes)
 * and the MCP connector (set_move_notes).
 */
import { Chess } from "chess.js";
import { PieceColor } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export const MAX_MOVE_NOTE_LENGTH = 500;

/** Trimmed note, null to clear, or an error for non-text / too long. */
export function readMoveNote(v: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  if (v === null || v === undefined) return { ok: true, value: null };
  if (typeof v !== "string") return { ok: false, error: "note must be text" };
  const t = v.trim();
  if (t.length > MAX_MOVE_NOTE_LENGTH) {
    return { ok: false, error: `note must be at most ${MAX_MOVE_NOTE_LENGTH} characters` };
  }
  return { ok: true, value: t || null };
}

/** Placement, side to move, castling: ignores the EP / clock fields that drift between tools. */
export function fenKey(fen: string): string {
  return fen.split(" ").slice(0, 3).join(" ");
}

/**
 * Find the user's entry for the LAST move of `san` (moves from the start,
 * ending with one of the user's own moves). Returns the entry id or a reason.
 */
export async function findEntryByMoves(
  userId: string,
  color: "white" | "black",
  san: string[],
): Promise<{ id: string } | { error: string }> {
  // White plays moves 1, 3, 5…; black plays 2, 4, 6…
  if ((san.length % 2 === 1) !== (color === "white")) {
    return { error: `"${san.join(" ")}" must end with a ${color} move` };
  }
  const game = new Chess();
  let fenBefore = game.fen();
  let uci = "";
  for (const [i, m] of san.entries()) {
    if (i === san.length - 1) fenBefore = game.fen();
    try {
      const mv = game.move(m);
      uci = `${mv.from}${mv.to}${mv.promotion ?? ""}`;
    } catch {
      return { error: `Illegal move ${m} in "${san.join(" ")}"` };
    }
  }
  const entry = await prisma.repertoireEntry.findFirst({
    where: {
      repertoire: { userId, color: color === "white" ? PieceColor.White : PieceColor.Black },
      expectedMove: uci,
      position: { fen: { startsWith: `${fenKey(fenBefore)} ` } },
    },
    select: { id: true },
  });
  return entry ?? { error: `"${san.join(" ")}" isn't in the ${color} repertoire` };
}

/** Every noted move of one colour, for the line viewer. */
export async function listMoveNotes(userId: string, color: "white" | "black") {
  const rows = await prisma.repertoireEntry.findMany({
    where: {
      repertoire: { userId, color: color === "white" ? PieceColor.White : PieceColor.Black },
      note: { not: null },
    },
    select: { expectedMove: true, note: true, position: { select: { fen: true } } },
  });
  return rows.map((r) => ({ fen: r.position.fen, move: r.expectedMove, note: r.note! }));
}
