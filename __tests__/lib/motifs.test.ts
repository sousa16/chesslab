import { canonicalMotifsFromThemes, themesForMotif } from "@/lib/motifs";

describe("decoy ↔ Lichess 'attraction'", () => {
  it("queries both tags for decoy, and just the motif otherwise", () => {
    expect(themesForMotif("decoy").sort()).toEqual(["attraction", "decoy"]);
    expect(themesForMotif("fork")).toEqual(["fork"]);
  });

  it("credits an attraction puzzle to decoy, once", () => {
    expect(
      canonicalMotifsFromThemes(["attraction", "decoy", "fork", "middlegame"]).sort(),
    ).toEqual(["decoy", "fork"]);
  });
});

describe("drill-only motifs", () => {
  const { isDrillMotif, formatDrillLabel, CANONICAL_MOTIFS } = jest.requireActual("@/lib/motifs");

  it("accepts mate for drills without making it a canonical motif", () => {
    expect(isDrillMotif("mate")).toBe(true);
    expect(isDrillMotif("mixed")).toBe(true);
    expect(isDrillMotif("fork")).toBe(true);
    expect(isDrillMotif("mateIn7")).toBe(false);
    expect(CANONICAL_MOTIFS).not.toContain("mate");
  });

  it("labels a mate drill Checkmate", () => {
    expect(formatDrillLabel("mate")).toBe("Checkmate");
  });
});
