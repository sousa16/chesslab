/**
 * Order of due cards in a review session.
 *
 * Due cards are shown in repertoire-tree order, but cards the user reviewed
 * a few hours ago (usually ones they just failed, which come back after a
 * short learning step) go after the rest. Otherwise, leaving a session and
 * starting it again puts those cards first, because they sit higher in the
 * tree than the cards the user never got to, and the cards at the end of
 * the tree only get reviewed once everything above them is done.
 */

/** Cards reviewed this recently count as "seen this session". */
export const RECENT_REVIEW_MS = 12 * 60 * 60 * 1000;

/**
 * Moves recently reviewed cards after the others, keeping the given order
 * within each group. Does not change the input array.
 */
export function backlogFirst<T extends { lastReviewDate: Date | null }>(
  cards: readonly T[],
  now: Date,
  recentMs: number = RECENT_REVIEW_MS,
): T[] {
  const cutoff = now.getTime() - recentMs;
  const backlog: T[] = [];
  const recent: T[] = [];
  for (const card of cards) {
    if (card.lastReviewDate && card.lastReviewDate.getTime() > cutoff) {
      recent.push(card);
    } else {
      backlog.push(card);
    }
  }
  return [...backlog, ...recent];
}
