/**
 * Parse user-supplied positions into custom puzzles.
 *
 * Two inputs are accepted:
 *   1. A single position: a FEN plus the solution as SAN text
 *      ("1. Rb8+ Kh7 2. Rb7"). Move numbers, check/mate marks, annotation
 *      glyphs and a trailing result are ignored.
 *   2. A bulk paste of PGN games, each with a [FEN "..."] header (the
 *      format most books, Chessable exports and the Lichess study export
 *      produce). The main line is the solution; comments, NAGs and side
 *      variations are dropped.
 *
 * Output follows the Puzzle.moves convention with "-" as the setup move,
 * because the solver is to move in the imported position. A solution must
 * end on the solver's move: a trailing opponent reply would leave the
 * board waiting for a user move that does not exist, so it is dropped.
 *
 * chess.js only (no prisma), so this is unit-testable and client-safe.
 */

import { Chess, validateFen } from "chess.js";
import { NO_SETUP_MOVE } from "@/lib/puzzleMoves";

export const MAX_SOLUTION_PLIES = 40;
export const MAX_PUZZLES_PER_IMPORT = 500;
export const MAX_SET_NAME_LENGTH = 80;
export const MAX_NOTES_LENGTH = 1000;
export const MAX_PGN_LENGTH = 1_000_000;
export const MAX_CUSTOM_PUZZLES_PER_USER = 5000;

export interface ParsedPuzzle {
  fen: string;
  /** Space-separated UCI, starting with the "-" setup placeholder. */
  moves: string;
  /** Solution in SAN, for previews. */
  solutionSan: string[];
  /** Optional label taken from the PGN Event/White header. */
  title: string | null;
}

export type ParseResult =
  | { ok: true; puzzle: ParsedPuzzle }
  | { ok: false; error: string };

/** Strip `{comments}`, `;line comments`, NAGs and nested `(variations)`. */
export function stripPgnExtras(movetext: string): string {
  let out = "";
  let depth = 0;
  let inBrace = false;
  for (let i = 0; i < movetext.length; i++) {
    const c = movetext[i];
    if (inBrace) {
      if (c === "}") inBrace = false;
      continue;
    }
    if (c === "{") {
      inBrace = true;
      continue;
    }
    if (c === "(") {
      depth++;
      continue;
    }
    if (c === ")") {
      if (depth > 0) depth--;
      continue;
    }
    if (depth > 0) continue;
    if (c === ";") {
      // Line comment: skip to end of line.
      while (i < movetext.length && movetext[i] !== "\n") i++;
      out += " ";
      continue;
    }
    out += c;
  }
  return out.replace(/\$\d+/g, " ");
}

/** Split SAN text into move tokens, dropping numbers, glyphs and results. */
export function tokenizeSan(text: string): string[] {
  return stripPgnExtras(text)
    .replace(/\d+\s*\.(\.\.)?/g, " ") // "12." and "12..."
    .split(/\s+/)
    .map((t) => t.replace(/[!?]+$/g, "").trim())
    .filter(
      (t) =>
        t.length > 0 &&
        t !== "..." &&
        !["1-0", "0-1", "1/2-1/2", "*"].includes(t),
    )
    // Accept "0-0" spellings of castling.
    .map((t) => t.replace(/^0-0-0/, "O-O-O").replace(/^0-0/, "O-O"));
}

export function parseSinglePuzzle(
  fen: string,
  solution: string,
  title: string | null = null,
): ParseResult {
  const trimmedFen = fen.trim();
  const check = validateFen(trimmedFen);
  if (!check.ok) {
    return { ok: false, error: `Invalid FEN: ${check.error}` };
  }
  const tokens = tokenizeSan(solution);
  return buildPuzzle(trimmedFen, tokens, title);
}

function buildPuzzle(
  fen: string,
  sanTokens: string[],
  title: string | null,
): ParseResult {
  if (sanTokens.length === 0) {
    return { ok: false, error: "Solution has no moves" };
  }
  if (sanTokens.length > MAX_SOLUTION_PLIES) {
    return {
      ok: false,
      error: `Solution is longer than ${MAX_SOLUTION_PLIES} moves`,
    };
  }
  let game: Chess;
  try {
    game = new Chess(fen);
  } catch (err) {
    return { ok: false, error: `Invalid FEN: ${(err as Error).message}` };
  }
  if (game.isGameOver()) {
    return { ok: false, error: "Position is already over (mate or draw)" };
  }

  const uci: string[] = [];
  const sans: string[] = [];
  for (const san of sanTokens) {
    let move;
    try {
      move = game.move(san, { strict: false });
    } catch {
      move = null;
    }
    if (!move) {
      return {
        ok: false,
        error: `Illegal or unreadable move "${san}" after ${
          sans.length > 0 ? sans.join(" ") : "the start position"
        }`,
      };
    }
    uci.push(move.from + move.to + (move.promotion ?? ""));
    sans.push(move.san);
  }

  // Solver moves sit at even indices; end on one of them.
  if (uci.length % 2 === 0) {
    uci.pop();
    sans.pop();
  }

  return {
    ok: true,
    puzzle: {
      fen,
      moves: [NO_SETUP_MOVE, ...uci].join(" "),
      solutionSan: sans,
      title,
    },
  };
}

/** Split a multi-game PGN paste into one string per game. */
export function splitPgnGames(text: string): string[] {
  const normalized = text.replace(/\r\n?/g, "\n").trim();
  if (!normalized) return [];
  // A new game starts at a header line that follows movetext (or the start).
  const games: string[] = [];
  let current: string[] = [];
  let seenMovetext = false;
  for (const line of normalized.split("\n")) {
    const isHeader = /^\s*\[\w+\s+".*"\]\s*$/.test(line);
    if (isHeader && seenMovetext) {
      games.push(current.join("\n"));
      current = [];
      seenMovetext = false;
    }
    if (!isHeader && line.trim()) seenMovetext = true;
    current.push(line);
  }
  if (current.some((l) => l.trim())) games.push(current.join("\n"));
  return games;
}

function readHeader(pgn: string, tag: string): string | null {
  const m = pgn.match(new RegExp(`^\\s*\\[${tag}\\s+"(.*)"\\]\\s*$`, "m"));
  if (!m) return null;
  const v = m[1].trim();
  return v && v !== "?" ? v : null;
}

export function parsePgnGame(pgn: string): ParseResult {
  const fen = readHeader(pgn, "FEN");
  if (!fen) {
    return {
      ok: false,
      error: 'Missing [FEN "..."] header — each puzzle needs its start position',
    };
  }
  const check = validateFen(fen);
  if (!check.ok) {
    return { ok: false, error: `Invalid FEN header: ${check.error}` };
  }
  const movetext = pgn
    .split("\n")
    .filter((l) => !/^\s*\[\w+\s+".*"\]\s*$/.test(l))
    .join("\n");
  const title = readHeader(pgn, "Event") ?? readHeader(pgn, "White");
  return buildPuzzle(fen, tokenizeSan(movetext), title);
}

export interface BulkParseResult {
  puzzles: ParsedPuzzle[];
  errors: Array<{ index: number; title: string | null; error: string }>;
}

export function parsePgnBulk(text: string): BulkParseResult {
  const games = splitPgnGames(text);
  const puzzles: ParsedPuzzle[] = [];
  const errors: BulkParseResult["errors"] = [];
  games.forEach((g, i) => {
    const r = parsePgnGame(g);
    if (r.ok) puzzles.push(r.puzzle);
    else
      errors.push({
        index: i + 1,
        title: readHeader(g, "Event") ?? readHeader(g, "White"),
        error: r.error,
      });
  });
  return { puzzles, errors };
}
