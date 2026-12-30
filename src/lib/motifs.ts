/**
 * Canonical tactical motifs tracked by the adaptive controller.
 *
 * A subset of Lichess' raw theme tags: the ones that actually correspond to
 * a teachable pattern a player can drill. Everything else (`master`,
 * `oneMove`, `short`, structural tags…) is excluded because there's no
 * pedagogical benefit to "drilling middlegame puzzles" in the abstract.
 *
 * Used by:
 *  - UserMotifRating (one row per motif per user, lazily created)
 *  - /api/puzzles/next "auto" mode to pick the next motif to block on
 *  - the FiltersPanel motif dropdown in blocked mode
 *  - DrillSession.motif when seeding a Woodpecker-style set
 */

export const CANONICAL_MOTIFS = [
  "fork",
  "pin",
  "skewer",
  "deflection",
  "decoy",
  "discoveredAttack",
  "doubleCheck",
  "backRankMate",
  "sacrifice",
  "hangingPiece",
  "xRayAttack",
  "clearance",
] as const;

export type CanonicalMotif = (typeof CANONICAL_MOTIFS)[number];

const MOTIF_SET = new Set<string>(CANONICAL_MOTIFS);

// Lichess tags decoys as "attraction"; no catalog puzzle says "decoy".
const THEME_ALIASES: Record<string, CanonicalMotif> = { attraction: "decoy" };

/** Catalog theme tags that count as this motif (for puzzle queries). */
export function themesForMotif(motif: CanonicalMotif): string[] {
  return [
    motif,
    ...Object.keys(THEME_ALIASES).filter((t) => THEME_ALIASES[t] === motif),
  ];
}

/**
 * Intersect a puzzle's themes with the canonical list — used when crediting
 * an attempt to its motifs in /api/puzzles/review.
 */
export function canonicalMotifsFromThemes(themes: string[]): CanonicalMotif[] {
  const out = new Set<CanonicalMotif>();
  for (const t of themes) {
    if (MOTIF_SET.has(t)) out.add(t as CanonicalMotif);
    else if (THEME_ALIASES[t]) out.add(THEME_ALIASES[t]);
  }
  return [...out];
}

/**
 * Human-readable label for the UI.
 */
export const MOTIF_LABELS: Record<CanonicalMotif, string> = {
  fork: "Fork",
  pin: "Pin",
  skewer: "Skewer",
  deflection: "Deflection",
  decoy: "Decoy",
  discoveredAttack: "Discovered Attack",
  doubleCheck: "Double Check",
  backRankMate: "Back-Rank Mate",
  sacrifice: "Sacrifice",
  hangingPiece: "Hanging Piece",
  xRayAttack: "X-Ray Attack",
  clearance: "Clearance",
};

export function isCanonicalMotif(s: string): s is CanonicalMotif {
  return MOTIF_SET.has(s);
}

/**
 * Drill-only motifs: Woodpecker sets on a catalog theme that the adaptive
 * controller doesn't track per motif. "mate" covers every checkmating
 * puzzle (Lichess tags them all "mate", besides mateIn1..mateIn5), so a
 * user can cycle one fixed set of mates. Kept out of CANONICAL_MOTIFS so
 * Tactics' auto mode, its motif filter and the per-motif stats don't change.
 */
export const DRILL_EXTRA_MOTIFS = ["mate"] as const;
export type DrillExtraMotif = (typeof DRILL_EXTRA_MOTIFS)[number];
export const DRILL_EXTRA_LABELS: Record<DrillExtraMotif, string> = {
  mate: "Checkmate",
};

/** A motif a puzzle-catalog drill can be built on: mixed, canonical or drill-only. */
export function isDrillMotif(s: string): boolean {
  return (
    s === "mixed" ||
    isCanonicalMotif(s) ||
    (DRILL_EXTRA_MOTIFS as readonly string[]).includes(s)
  );
}

/** Drill motif for a drill over one of the user's own (custom) sets. */
export const CUSTOM_DRILL_MOTIF = "custom";

/** Display label for a drill: its motif, or its set name for custom drills. */
export function formatDrillLabel(motif: string, setName?: string | null): string {
  if (motif === CUSTOM_DRILL_MOTIF) return setName || "My set";
  if (motif === "mixed") return "Mixed";
  if (motif in DRILL_EXTRA_LABELS) return DRILL_EXTRA_LABELS[motif as DrillExtraMotif];
  return MOTIF_LABELS[motif as CanonicalMotif] ?? motif;
}
