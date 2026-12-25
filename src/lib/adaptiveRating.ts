/**
 * Adaptive difficulty controller — targets a ~85% success rate.
 *
 * Implements the "Eighty Five Percent Rule" (Wilson et al., Nature
 * Communications 2019). The empirically-optimal training error rate for a
 * gradient-based learner — humans included — is ~15%, i.e. 85% success. Hold
 * the learner there and pattern acquisition is fastest; train much harder
 * and most of the time is spent stuck rather than encoding patterns.
 *
 * Design: an Elo update aimed at the 85% point. `rating` is the puzzle
 * rating to serve. The expected success on a puzzle rated r is
 *   E = 1 / (1 + 10^((r - rating - OFFSET) / 400)),
 * with OFFSET chosen so E = 0.85 when r = rating. After each attempt,
 * rating += K × (result - E). On a puzzle at the target that is +10 for a
 * solve and -57 for a miss, so the rating settles where the user solves 85%.
 * Using the puzzle's real rating means an easy puzzle solved (or a hard one
 * missed) barely moves it. The first 20 attempts use double K so a new user
 * or motif converges in a session.
 *
 * The EWMA of correctness is still tracked, but only for the unlock rule and
 * the stats display; it does not move the rating.
 */

export const TARGET_SUCCESS_RATE = 0.85;

// Unlock rule (see updateMotifRating). Shown in the Tactics motif panel.
export const UNLOCK_ATTEMPTS = 20;
export const UNLOCK_SUCCESS = 0.8;

// Smoothing factor for the EWMA. α=0.15 gives a ~5-attempt half-life on
// recent form — fast enough to react to a real difficulty mismatch, slow
// enough that a single bad puzzle doesn't whiplash the controller.
const ALPHA = 0.15;

// ~301 points: a player solves 85% of puzzles rated this far below them.
const OFFSET =
  400 * Math.log10(TARGET_SUCCESS_RATE / (1 - TARGET_SUCCESS_RATE));
const K = 67;
const COLD_MULTIPLIER = 2;
const COLD_THRESHOLD = 20;

// Clamps. 600 keeps us above the absolute floor of the puzzle catalog;
// 2600 caps at where Lichess puzzle density drops off sharply.
export const MIN_RATING = 600;
export const MAX_RATING = 2600;

export interface MotifRatingState {
  rating: number;
  ewmaSuccess: number;
  attempts: number;
  correct: number;
  unlocked: boolean;
}

export interface MotifRatingUpdate {
  rating: number;
  ewmaSuccess: number;
  attempts: number;
  correct: number;
  unlocked: boolean;
  /** True when this attempt crossed the unlock threshold for the first time. */
  becameUnlocked: boolean;
}

/**
 * Apply one attempt's result to a motif's adaptive state.
 *
 * Note: this is pure — the caller persists the result. Both the per-motif
 * controller and the global "currentTargetRating" use the same shape, so
 * the same function services both.
 */
export function updateMotifRating(
  prior: MotifRatingState,
  isCorrect: boolean,
  puzzleRating: number,
): MotifRatingUpdate {
  const hit = isCorrect ? 1 : 0;
  const ewmaSuccess = (1 - ALPHA) * prior.ewmaSuccess + ALPHA * hit;
  const attempts = prior.attempts + 1;
  const correct = prior.correct + hit;

  const k = attempts <= COLD_THRESHOLD ? K * COLD_MULTIPLIER : K;
  const expected =
    1 / (1 + 10 ** ((puzzleRating - prior.rating - OFFSET) / 400));
  const rating = clampRating(prior.rating + k * (hit - expected));

  // Unlock criterion: ≥20 attempts AND EWMA ≥ 0.80 (the lower edge of the
  // hysteresis band). Sticky once true — bad days shouldn't relock.
  const alreadyUnlocked = prior.unlocked;
  const meetsCriteria =
    attempts >= UNLOCK_ATTEMPTS && ewmaSuccess >= UNLOCK_SUCCESS;
  const unlocked = alreadyUnlocked || meetsCriteria;
  const becameUnlocked = !alreadyUnlocked && unlocked;

  return {
    rating,
    ewmaSuccess,
    attempts,
    correct,
    unlocked,
    becameUnlocked,
  };
}

export function clampRating(rating: number): number {
  return Math.max(MIN_RATING, Math.min(MAX_RATING, Math.round(rating)));
}

/**
 * Seed values for a fresh per-user-per-motif row. Starts EWMA at 0.5 (no
 * evidence either way) and rating at the user's global currentTargetRating
 * — without that the user would have to re-converge from 1200 for every new
 * motif, which would take dozens of attempts each.
 */
export function seedMotifRating(globalTargetRating: number): MotifRatingState {
  return {
    rating: clampRating(globalTargetRating),
    ewmaSuccess: 0.5,
    attempts: 0,
    correct: 0,
    unlocked: false,
  };
}
