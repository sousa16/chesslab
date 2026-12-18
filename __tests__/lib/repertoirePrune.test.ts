import { pruneLine } from "@/lib/repertoireCache";

type N = { id: string; children: N[] };
const n = (id: string, children: N[] = []): N => ({ id, children });
const ids = (t: N | null): unknown => (t ? [t.id, t.children.map(ids)] : null);

describe("pruneLine (optimistic line delete)", () => {
  it("removes the line up to the fork, like the server", () => {
    const tree = n("r", [n("a", [n("a1", [n("a2")])]), n("b")]);
    expect(ids(pruneLine(tree, "a2"))).toEqual(["r", [["b", []]]]);
  });

  it("removes the subtree below the node", () => {
    const tree = n("r", [n("a", [n("a1")]), n("b", [n("b1")])]);
    expect(ids(pruneLine(tree, "b"))).toEqual(["r", [["a", [["a1", []]]]]]);
  });

  it("keeps the virtual root even when it ends up empty", () => {
    expect(ids(pruneLine(n("virtual-root-x", [n("a")]), "a"))).toEqual(["virtual-root-x", []]);
  });

  it("returns null when the only line goes, and the same object when nothing matches", () => {
    expect(pruneLine(n("r", [n("a")]), "a")).toBeNull();
    const tree = n("r", [n("a")]);
    expect(pruneLine(tree, "zzz")).toBe(tree);
  });
});
