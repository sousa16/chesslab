import {
  applyReviewResult,
  beginReviewWrite,
  endReviewWrite,
  whenReviewsSettle,
} from "@/lib/statsCache";

const stats = {
  colorStats: {
    white: { mastered: 2, total: 5 },
    black: { mastered: 0, total: 1 },
  },
  nextDueAt: null as number | null,
};

describe("applyReviewResult", () => {
  it("adds and removes learned lines for the review's color", () => {
    const up = applyReviewResult(stats, { color: "white", masteredDelta: 1 });
    expect(up.colorStats.white).toEqual({ mastered: 3, total: 5 });
    expect(up.colorStats.black).toEqual({ mastered: 0, total: 1 });
    const down = applyReviewResult(up, { color: "white", masteredDelta: -1 });
    expect(down.colorStats.white.mastered).toBe(2);
  });

  it("keeps learned lines between 0 and the line total", () => {
    expect(
      applyReviewResult(stats, { color: "black", masteredDelta: 1 }).colorStats
        .black.mastered,
    ).toBe(1);
    expect(
      applyReviewResult(
        applyReviewResult(stats, { color: "black", masteredDelta: 1 }),
        { color: "black", masteredDelta: 1 },
      ).colorStats.black.mastered,
    ).toBe(1);
    expect(
      applyReviewResult(stats, { color: "black", masteredDelta: -1 }).colorStats
        .black.mastered,
    ).toBe(0);
  });

  it("moves the next due time earlier, never later", () => {
    const soon = Date.now() + 23 * 60 * 1000;
    const later = Date.now() + 2 * 24 * 60 * 60 * 1000;
    const a = applyReviewResult(stats, {
      color: "white",
      masteredDelta: 0,
      nextReviewDate: new Date(later).toISOString(),
    });
    expect(a.nextDueAt).toBe(later);
    const b = applyReviewResult(a, {
      color: "white",
      masteredDelta: 0,
      nextReviewDate: new Date(soon).toISOString(),
    });
    expect(b.nextDueAt).toBe(soon);
    const c = applyReviewResult(b, {
      color: "white",
      masteredDelta: 0,
      nextReviewDate: new Date(later).toISOString(),
    });
    expect(c.nextDueAt).toBe(soon);
  });

  it("returns the same object when nothing changes", () => {
    expect(applyReviewResult(stats, { color: "white", masteredDelta: 0 })).toBe(
      stats,
    );
  });
});

describe("whenReviewsSettle", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it("runs at once when no review is in flight", () => {
    const cb = jest.fn();
    whenReviewsSettle(cb);
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it("waits for in-flight reviews, then runs once", () => {
    const cb = jest.fn();
    beginReviewWrite();
    beginReviewWrite();
    whenReviewsSettle(cb);
    endReviewWrite();
    expect(cb).not.toHaveBeenCalled();
    endReviewWrite();
    expect(cb).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(10_000);
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it("gives up waiting after the timeout", () => {
    const cb = jest.fn();
    beginReviewWrite();
    whenReviewsSettle(cb, 4000);
    jest.advanceTimersByTime(3999);
    expect(cb).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(cb).toHaveBeenCalledTimes(1);
    endReviewWrite();
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it("can be cancelled", () => {
    const cb = jest.fn();
    beginReviewWrite();
    const cancel = whenReviewsSettle(cb);
    cancel();
    endReviewWrite();
    jest.advanceTimersByTime(10_000);
    expect(cb).not.toHaveBeenCalled();
  });
});
