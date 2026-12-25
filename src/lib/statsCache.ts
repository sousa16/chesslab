/**
 * Tiny client-side cache for training stats.
 *
 * Lives in module state, so it survives client-side navigation within a
 * SPA session (e.g. /home → /tactics → /home). On the *second* and later
 * visits to /home, HomePanel renders with the cached numbers instantly
 * while a background revalidation fires — same stale-while-revalidate
 * pattern as SWR, but without the dependency.
 *
 * Personal app, single signed-in user per tab, so we don't key by user.
 * Cleared explicitly when the user signs out or when the stale data is
 * known to be wrong (e.g. delete-line response).
 */

import type { TrainingStats } from "@/lib/trainingStats";

let cached: TrainingStats | null = null;

export function getCachedStats(): TrainingStats | null {
  return cached;
}

export function setCachedStats(stats: TrainingStats): void {
  cached = stats;
}

export function patchCachedStats(patch: Partial<TrainingStats>): void {
  if (!cached) return;
  cached = { ...cached, ...patch };
}

/**
 * Apply a finished-review delta to the cache. Used by TrainingClient
 * (and TacticsClient) so the dashboard counters stay correct when the
 * user returns to /home, even though HomePanel itself is unmounted for
 * the duration of the training session.
 *
 * `wasDue` is the opening-side flag: a card that was due no longer is
 * after a review, so the "moves to practice" counter drops by one.
 * Puzzle reviews don't carry that flag (they don't affect repertoire
 * dueCount) — pass false / omit and only positionsReviewedToday moves.
 */
export function recordReview(opts: { wasDue: boolean }): void {
  if (!cached) return;
  cached = {
    ...cached,
    positionsReviewedToday: (cached.positionsReviewedToday ?? 0) + 1,
    dueCount: opts.wasDue
      ? Math.max(0, cached.dueCount - 1)
      : cached.dueCount,
  };
}

/** What the review API reports about how one review moved the stats. */
export interface ReviewStatsResult {
  color: "white" | "black";
  /** +1: the line's leaf card just became learned; -1: it was forgotten. */
  masteredDelta: number;
  /** When the reviewed card is due again (ISO string or epoch ms). */
  nextReviewDate?: string | number | Date | null;
}

/**
 * Apply a saved review's effect on "lines learned" and the next due time
 * to a stats object. Pure, so the module cache and a mounted HomePanel
 * patch their copies the same way.
 */
export function applyReviewResult<
  T extends Pick<TrainingStats, "colorStats"> & { nextDueAt?: number | null },
>(stats: T, result: ReviewStatsResult): T {
  let next = stats;
  if (result.masteredDelta) {
    const color = stats.colorStats[result.color];
    const mastered = Math.min(
      color.total,
      Math.max(0, color.mastered + result.masteredDelta),
    );
    next = {
      ...next,
      colorStats: {
        ...next.colorStats,
        [result.color]: { ...color, mastered },
      },
    };
  }
  if (result.nextReviewDate != null) {
    const due = new Date(result.nextReviewDate).getTime();
    if (
      Number.isFinite(due) &&
      due > Date.now() &&
      (next.nextDueAt == null || due < next.nextDueAt)
    ) {
      next = { ...next, nextDueAt: due };
    }
  }
  return next;
}

/** Patch the module cache with a saved review's result. */
export function recordReviewResult(result: ReviewStatsResult): void {
  if (!cached) return;
  cached = applyReviewResult(cached, result);
}

export function clearCachedStats(): void {
  cached = null;
}

// Review writes are fire-and-forget, so the last one or two can still be
// in flight when the user lands back on /home. A refresh started then
// would read the pre-review numbers from the server and overwrite the
// patched cache, so HomePanel waits for in-flight reviews first.
let pendingReviews = 0;
const reviewWaiters = new Set<() => void>();

export function beginReviewWrite(): void {
  pendingReviews++;
}

export function endReviewWrite(): void {
  if (pendingReviews > 0) pendingReviews--;
  if (pendingReviews === 0) {
    for (const cb of Array.from(reviewWaiters)) cb();
  }
}

/**
 * Run `cb` once no review write is in flight (immediately if none is),
 * or after `timeoutMs` at the latest so a hung request can't block the
 * dashboard. Returns a cancel function.
 */
export function whenReviewsSettle(cb: () => void, timeoutMs = 4000): () => void {
  if (pendingReviews === 0) {
    cb();
    return () => {};
  }
  let done = false;
  const run = () => {
    if (done) return;
    done = true;
    reviewWaiters.delete(run);
    clearTimeout(timer);
    cb();
  };
  const timer = setTimeout(run, timeoutMs);
  reviewWaiters.add(run);
  return () => {
    done = true;
    reviewWaiters.delete(run);
    clearTimeout(timer);
  };
}
