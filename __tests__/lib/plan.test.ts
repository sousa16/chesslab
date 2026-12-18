import {
  addDays,
  formatDay,
  parseDay,
  startHref,
  summarizeItems,
  validatePlanItem,
  validatePlanPatch,
  weekDays,
  weekStartOf,
  type PlanItemView,
} from "@/lib/plan";

describe("plan dates", () => {
  it("parses only real YYYY-MM-DD days", () => {
    expect(formatDay(parseDay("2026-12-17")!)).toBe("2026-12-17");
    expect(parseDay("2026-02-31")).toBeNull();
    expect(parseDay("17/12/2026")).toBeNull();
    expect(parseDay(20261217)).toBeNull();
  });

  it("starts weeks on Monday", () => {
    // 2026-12-17 is a Thursday; 2026-12-20 a Sunday.
    expect(formatDay(weekStartOf(parseDay("2026-12-17")!))).toBe("2026-12-14");
    expect(formatDay(weekStartOf(parseDay("2026-12-20")!))).toBe("2026-12-14");
    expect(formatDay(weekStartOf(parseDay("2026-12-14")!))).toBe("2026-12-14");
    expect(weekDays(parseDay("2026-12-14")!).map(formatDay)).toEqual([
      "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20",
    ]);
    expect(formatDay(addDays(parseDay("2026-12-28")!, 7))).toBe("2027-01-04");
  });
});

describe("plan validation", () => {
  it("accepts a full item and trims text", () => {
    const v = validatePlanItem({ date: "2026-12-17", category: "calculation", title: "  Yusupov ch. 6 ", minutes: 45, notes: " " });
    expect(v).toEqual({
      ok: true,
      value: { date: parseDay("2026-12-17"), category: "calculation", title: "Yusupov ch. 6", minutes: 45, notes: null, link: null, targetCount: null },
    });
  });

  it("rejects bad fields with a reason", () => {
    expect(validatePlanItem({ date: "x", category: "tactics", title: "a" })).toMatchObject({ ok: false, error: expect.stringMatching(/date/) });
    expect(validatePlanItem({ date: "2026-12-17", category: "chess", title: "a" })).toMatchObject({ ok: false, error: expect.stringMatching(/category/) });
    expect(validatePlanItem({ date: "2026-12-17", category: "tactics", title: "" })).toMatchObject({ ok: false, error: expect.stringMatching(/title/) });
    expect(validatePlanItem({ date: "2026-12-17", category: "tactics", title: "a", minutes: 601 })).toMatchObject({ ok: false });
    expect(validatePlanItem({ date: "2026-12-17", category: "tactics", title: "a", minutes: 1.5 })).toMatchObject({ ok: false });
  });

  it("validates only the fields a patch contains", () => {
    expect(validatePlanPatch({ status: "done" })).toEqual({ ok: true, value: { status: "done" } });
    expect(validatePlanPatch({ minutes: null })).toEqual({ ok: true, value: { minutes: null } });
    expect(validatePlanPatch({ status: "finished" })).toMatchObject({ ok: false });
    expect(validatePlanPatch({})).toMatchObject({ ok: false, error: "nothing to update" });
  });
});

describe("summarizeItems", () => {
  const item = (category: PlanItemView["category"], status: PlanItemView["status"], minutes: number | null): PlanItemView => ({
    id: Math.random().toString(), date: "2026-12-17", category, title: "x", minutes, notes: null, status, order: 0,
  });

  it("totals planned and done minutes per category in category order", () => {
    expect(
      summarizeItems([
        item("games", "done", 60),
        item("tactics", "done", 20),
        item("tactics", "skipped", 20),
        item("tactics", "todo", null),
      ]),
    ).toEqual([
      { category: "tactics", items: 3, done: 1, skipped: 1, plannedMinutes: 40, doneMinutes: 20 },
      { category: "games", items: 1, done: 1, skipped: 0, plannedMinutes: 60, doneMinutes: 60 },
    ]);
  });
});

describe("plan item link and targetCount", () => {
  const base = { date: "2026-12-21", category: "tactics", title: "Mates" };

  it("accepts app paths and http(s) URLs", () => {
    for (const link of ["/tactics/drills/abc", "https://www.chessable.com/x/", "http://example.com/"]) {
      const v = validatePlanItem({ ...base, link });
      expect(v.ok && v.value.link).toBe(link);
    }
  });

  it("refuses script, protocol-relative and backslash links", () => {
    for (const link of ["javascript:alert(1)", "data:text/html,x", "//evil.com", "/\\evil.com", "ftp://x"]) {
      expect(validatePlanItem({ ...base, link }).ok).toBe(false);
    }
  });

  it("validates targetCount", () => {
    expect(validatePlanItem({ ...base, targetCount: 30 })).toMatchObject({ ok: true, value: { targetCount: 30 } });
    expect(validatePlanItem({ ...base, targetCount: 0 }).ok).toBe(false);
    expect(validatePlanItem({ ...base, targetCount: 1.5 }).ok).toBe(false);
    expect(validatePlanPatch({ targetCount: null })).toEqual({ ok: true, value: { targetCount: null } });
    expect(validatePlanPatch({ link: "" })).toEqual({ ok: true, value: { link: null } });
  });

  it("startHref prefers the item's link, then the category default", () => {
    expect(startHref({ category: "endgames", link: "https://x.com/" })).toBe("https://x.com/");
    expect(startHref({ category: "tactics", link: null })).toBe("/tactics/drills");
    expect(startHref({ category: "openings", link: null })).toBe("/training");
    expect(startHref({ category: "calculation", link: null })).toBeNull();
  });
});
