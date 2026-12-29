import { lichessAnalysisUrl } from "@/lib/lichessLink";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

describe("lichessAnalysisUrl", () => {
  it("opens the position after the setup move, from the user's side", () => {
    expect(lichessAnalysisUrl(START, ["e2e4", "e7e5"])).toBe(
      "https://lichess.org/analysis/rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR_b_KQkq_-_0_1?color=black",
    );
  });

  it("handles a promotion as the setup move", () => {
    const fen = "8/P7/8/8/8/8/k7/4K3 w - - 0 1";
    expect(lichessAnalysisUrl(fen, ["a7a8q", "a2b2"])).toBe(
      "https://lichess.org/analysis/Q7/8/8/8/8/8/k7/4K3_b_-_-_0_1?color=black",
    );
  });

  it("uses the FEN as given when there's no setup move", () => {
    expect(lichessAnalysisUrl(START, [])).toBe(
      "https://lichess.org/analysis/rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR_w_KQkq_-_0_1?color=white",
    );
  });

  it("returns null for a bad FEN or an illegal setup move", () => {
    expect(lichessAnalysisUrl("not a fen", ["e2e4"])).toBeNull();
    expect(lichessAnalysisUrl(START, ["e2e5"])).toBeNull();
  });
});
