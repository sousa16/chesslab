import { Chess } from "chess.js";

/**
 * Link to the lichess analysis board for a puzzle, set up where the user is
 * to move (after the opponent's setup move, moves[0]) and seen from the
 * user's side. There the user can play the answer and other tries with
 * lichess's engine and arrows, to see why the answer works.
 *
 * Returns null when the position can't be built, so no broken link shows.
 */
export function lichessAnalysisUrl(fen: string, moves: string[]): string | null {
  try {
    const game = new Chess(fen);
    const setup = moves[0];
    if (setup) {
      game.move({
        from: setup.slice(0, 2),
        to: setup.slice(2, 4),
        promotion: setup.length > 4 ? setup[4] : undefined,
      });
    }
    const color = game.turn() === "w" ? "white" : "black";
    return `https://lichess.org/analysis/${game.fen().replace(/ /g, "_")}?color=${color}`;
  } catch {
    return null;
  }
}
