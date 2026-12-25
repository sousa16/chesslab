import { backlogFirst, RECENT_REVIEW_MS } from "@/lib/reviewOrder";

const now = new Date("2026-12-25T12:00:00Z");
const hoursAgo = (h: number) => new Date(now.getTime() - h * 60 * 60 * 1000);

describe("backlogFirst", () => {
  it("puts recently reviewed cards after the backlog, keeping tree order in each group", () => {
    const cards = [
      { id: "a", lastReviewDate: hoursAgo(0.5) }, // failed earlier this session
      { id: "b", lastReviewDate: null }, // never reviewed
      { id: "c", lastReviewDate: hoursAgo(1) }, // failed earlier this session
      { id: "d", lastReviewDate: hoursAgo(72) }, // due from a few days ago
      { id: "e", lastReviewDate: null },
    ];
    expect(backlogFirst(cards, now).map((c) => c.id)).toEqual([
      "b",
      "d",
      "e",
      "a",
      "c",
    ]);
  });

  it("treats a card reviewed more than 12 hours ago as backlog", () => {
    const cards = [
      { id: "old", lastReviewDate: new Date(now.getTime() - RECENT_REVIEW_MS) },
      { id: "recent", lastReviewDate: new Date(now.getTime() - RECENT_REVIEW_MS + 1) },
      { id: "new", lastReviewDate: null },
    ];
    expect(backlogFirst(cards, now).map((c) => c.id)).toEqual(["old", "new", "recent"]);
  });

  it("keeps the order when nothing was reviewed recently, and does not change the input", () => {
    const cards = [
      { id: "x", lastReviewDate: hoursAgo(30) },
      { id: "y", lastReviewDate: null },
    ];
    const copy = [...cards];
    expect(backlogFirst(cards, now)).toEqual(cards);
    expect(cards).toEqual(copy);
  });
});
