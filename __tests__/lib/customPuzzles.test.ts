import {
  parsePgnBulk,
  parsePgnGame,
  parseSinglePuzzle,
  splitPgnGames,
  stripPgnExtras,
  tokenizeSan,
} from "@/lib/customPuzzles";
import { parsePuzzleMoves } from "@/lib/puzzleMoves";

// King and pawn vs king, White to move.
const KP_FEN = "8/8/8/4k3/8/8/4P3/4K3 w - - 0 1";
// Lucena-style rook ending, White to move.
const LUCENA_FEN = "1K1k4/1P6/8/8/8/8/r7/2R5 w - - 0 1";

describe("parsePuzzleMoves", () => {
  it("turns the custom setup placeholder into an empty setup move", () => {
    expect(parsePuzzleMoves("- e1d2 e5d5 d2d3")).toEqual([
      "",
      "e1d2",
      "e5d5",
      "d2d3",
    ]);
  });

  it("leaves Lichess puzzles unchanged", () => {
    expect(parsePuzzleMoves("e2e4 e7e5 g1f3")).toEqual([
      "e2e4",
      "e7e5",
      "g1f3",
    ]);
  });
});

describe("tokenizeSan", () => {
  it("drops move numbers, glyphs, results and check marks stay on the move", () => {
    expect(tokenizeSan("1. e4!? e5 2. Nf3 Nc6?? 3...a6 1-0")).toEqual([
      "e4",
      "e5",
      "Nf3",
      "Nc6",
      "a6",
    ]);
  });

  it("accepts zero-spelled castling", () => {
    expect(tokenizeSan("0-0 0-0-0")).toEqual(["O-O", "O-O-O"]);
  });
});

describe("stripPgnExtras", () => {
  it("removes comments, NAGs and nested variations", () => {
    const out = stripPgnExtras(
      "1. e4 {best by test} e5 (1... c5 (1... e6)) 2. Nf3 $1 ; line comment\n Nc6",
    );
    expect(tokenizeSan(out)).toEqual(["e4", "e5", "Nf3", "Nc6"]);
  });
});

describe("parseSinglePuzzle", () => {
  it("builds UCI moves with the setup placeholder", () => {
    const r = parseSinglePuzzle(KP_FEN, "1. Kd2 Kd5 2. Kd3");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.puzzle.moves).toBe("- e1d2 e5d5 d2d3");
    expect(r.puzzle.solutionSan).toEqual(["Kd2", "Kd5", "Kd3"]);
    expect(r.puzzle.fen).toBe(KP_FEN);
  });

  it("drops a trailing opponent reply so the solution ends on the solver", () => {
    const r = parseSinglePuzzle(KP_FEN, "Kd2 Kd5");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.puzzle.moves).toBe("- e1d2");
  });

  it("works for Black to move", () => {
    const r = parseSinglePuzzle("4k3/4p3/8/8/8/8/8/4K3 b - - 0 1", "Kd7");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.puzzle.moves).toBe("- e8d7");
  });

  it("keeps the promotion piece in UCI", () => {
    const r = parseSinglePuzzle("8/4P3/8/8/8/8/k7/4K3 w - - 0 1", "e8=Q");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.puzzle.moves).toBe("- e7e8q");
  });

  it("rejects an invalid FEN", () => {
    const r = parseSinglePuzzle("not a fen", "e4");
    expect(r).toEqual({ ok: false, error: expect.stringMatching(/Invalid FEN/) });
  });

  it("rejects an illegal move and says where", () => {
    const r = parseSinglePuzzle(KP_FEN, "Kd2 Ke8");
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toMatch(/"Ke8" after Kd2/);
  });

  it("rejects an empty solution", () => {
    expect(parseSinglePuzzle(KP_FEN, "  1. ").ok).toBe(false);
  });

  it("rejects a position that is already mate", () => {
    const mated = "7k/6Q1/6K1/8/8/8/8/8 b - - 0 1";
    const r = parseSinglePuzzle(mated, "Kxg7");
    expect(r.ok).toBe(false);
  });
});

describe("splitPgnGames / parsePgnBulk", () => {
  const twoGames = `[Event "Lucena"]
[FEN "${LUCENA_FEN}"]

1. Rd1+ Ke7 2. Kc7 {build the bridge} Rc2+ 3. Kb6 *

[Event "Opposition"]
[SetUp "1"]
[FEN "${KP_FEN}"]

1. Kd2 (1. e4+ Kxe4) Kd5 2. Kd3 *`;

  it("splits a paste into games at each new header block", () => {
    expect(splitPgnGames(twoGames)).toHaveLength(2);
  });

  it("parses each game's FEN header and main line", () => {
    const { puzzles, errors } = parsePgnBulk(twoGames);
    expect(errors).toEqual([]);
    expect(puzzles).toHaveLength(2);
    expect(puzzles[0].title).toBe("Lucena");
    expect(puzzles[0].solutionSan).toEqual(["Rd1+", "Ke7", "Kc7", "Rc2+", "Kb6"]);
    expect(puzzles[1].moves).toBe("- e1d2 e5d5 d2d3");
  });

  it("reports games without a FEN header and keeps the rest", () => {
    const paste = `[Event "No setup"]

1. e4 e5 *

[Event "Opposition"]
[FEN "${KP_FEN}"]

1. Kd2 *`;
    const { puzzles, errors } = parsePgnBulk(paste);
    expect(puzzles).toHaveLength(1);
    expect(errors).toEqual([
      { index: 1, title: "No setup", error: expect.stringMatching(/FEN/) },
    ]);
  });

  it("handles Windows line endings", () => {
    const r = parsePgnGame(`[FEN "${KP_FEN}"]\r\n\r\n1. Kd2 *`.replace(/\r\n/g, "\n"));
    expect(r.ok).toBe(true);
    expect(parsePgnBulk(`[FEN "${KP_FEN}"]\r\n\r\n1. Kd2 *`).puzzles).toHaveLength(1);
  });

  it("returns nothing for an empty paste", () => {
    expect(parsePgnBulk("   ")).toEqual({ puzzles: [], errors: [] });
  });
});
