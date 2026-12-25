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
