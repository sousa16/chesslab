/**
 * Reading the `Puzzle.moves` column.
 *
 * Lichess puzzles store space-separated UCI where moves[0] is the
 * opponent's setup move and the solver answers from moves[1] on. Custom
 * (user-imported) puzzles start with the solver to move, so they store the
 * placeholder "-" in the setup slot. Splitting on spaces would keep that
 * "-" as if it were a move; this helper turns it into "", which
 * PuzzleBoard, computeOrientation and computeSolutionSan all already treat
 * as "no setup move".
 *
 * Pure (no chess.js, no prisma) so it is safe to import from client code.
 */

export const NO_SETUP_MOVE = "-";

export function parsePuzzleMoves(moves: string): string[] {
  const parts = moves.split(" ").filter(Boolean);
  if (parts[0] === NO_SETUP_MOVE) parts[0] = "";
  return parts;
}
