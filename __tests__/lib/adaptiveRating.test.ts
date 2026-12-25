import {
  MAX_RATING,
  MIN_RATING,
  seedMotifRating,
  updateMotifRating,
  type MotifRatingState,
} from "@/lib/adaptiveRating";

/** Deterministic PRNG (mulberry32) so the simulation is reproducible. */
function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("updateMotifRating", () => {
  it("never lowers the rating on a correct answer, even from the 0.5 seed", () => {
    let s: MotifRatingState = seedMotifRating(1500);
    for (let i = 0; i < 30; i++) {
      const next = updateMotifRating(s, true, s.rating);
      expect(next.rating).toBeGreaterThan(s.rating);
      s = next;
    }
  });

  it("lowers the rating on a miss", () => {
    const s = seedMotifRating(1500);
    expect(updateMotifRating(s, false, 1500).rating).toBeLessThan(1500);
  });

  it("barely moves on an easy puzzle solved, a lot on an easy one missed", () => {
    const s = seedMotifRating(1900);
    expect(updateMotifRating(s, true, 850).rating - 1900).toBeLessThanOrEqual(1);
    expect(1900 - updateMotifRating(s, false, 850).rating).toBeGreaterThan(100);
  });

  it("clamps to the catalog range", () => {
    expect(updateMotifRating(seedMotifRating(MIN_RATING), false, MIN_RATING).rating).toBe(MIN_RATING);
    expect(updateMotifRating(seedMotifRating(MAX_RATING), true, MAX_RATING).rating).toBe(MAX_RATING);
  });

  it("settles where a simulated player solves 85% of puzzles", () => {
    // Player solves 85% of 1700-rated puzzles (logistic, 400-point scale).
    const strength = 1700 + 400 * Math.log10(0.85 / 0.15);
    const pSolve = (r: number) => 1 / (1 + 10 ** ((r - strength) / 400));
    const rand = rng(42);

    let s = seedMotifRating(1200);
    let sum = 0;
    let n = 0;
    for (let i = 0; i < 3000; i++) {
      // The catalog rarely has a puzzle at exactly the target: jitter ±100.
      const r = s.rating + (rand() - 0.5) * 200;
      s = updateMotifRating(s, rand() < pSolve(r), r);
      if (i >= 1000) {
        sum += s.rating;
        n++;
      }
    }
    expect(Math.abs(sum / n - 1700)).toBeLessThan(75);
  });
});
