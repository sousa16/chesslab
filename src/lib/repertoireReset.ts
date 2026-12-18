/**
 * Reset repertoire moves back to "learning": due now, scheduled as if
 * brand new. For when months away left the SRS saying "mastered" for moves
 * you no longer know. The lines themselves are untouched.
 *
 * Scopes:
 *   - a line: the same moves "Delete this line" would remove (the entry,
 *     everything below it, and the moves back up to where it branches off)
 *   - a family: every line whose leaf is in that family, plus the moves
 *     leading to them that no other family shares (the family delete's rule)
 *   - a whole colour
 *
 * Shared by POST /api/repertoire-entries/reset and the MCP connector.
 */
import { PieceColor } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getCachedRepertoireTree, type CachedLineNode } from "@/lib/repertoireTreeCache";
import { lineEntryIds } from "@/lib/repertoireLineDelete";

export type ResetScope =
  | { lineId: string }
  | { color: "white" | "black"; family?: string };

export type ResetResult =
  | { status: "not_found" }
  | { status: "ok"; resetCount: number };

/** SRS state of a brand-new entry (the schema defaults). */
export function learningState(now: Date = new Date()) {
  return {
    phase: "learning",
    learningStepIndex: 0,
    interval: 0,
    repetitions: 0,
    easeFactor: 2.5,
    nextReviewDate: now,
  };
}

const OTHER = "Other Lines";

function familyOf(name: string | null): string {
  if (!name) return OTHER;
  const i = name.indexOf(":");
  return i === -1 ? name : name.slice(0, i).trim();
}

/** Entries of `family`: leaves in it, and interior nodes whose every leaf is in it. */
export function familyEntryIds(root: CachedLineNode | null, family: string): Set<string> {
  const ids = new Set<string>();
  const wanted = family.trim().toLowerCase();
  const collect = (node: CachedLineNode): boolean => {
    if (node.children.length === 0) {
      const inFamily = familyOf(node.openingName).toLowerCase() === wanted;
      if (inFamily) ids.add(node.id);
      return inFamily;
    }
    let all = true;
    for (const child of node.children) if (!collect(child)) all = false;
    if (all) ids.add(node.id);
    return all;
  };
  if (root) collect(root);
  // The virtual root (several top-level lines) isn't an entry.
  if (root?.id.startsWith("virtual-root-")) ids.delete(root.id);
  return ids;
}

export async function resetRepertoireProgress(
  userId: string,
  scope: ResetScope,
): Promise<ResetResult> {
  const data = learningState();

  if ("lineId" in scope) {
    const entry = await prisma.repertoireEntry.findFirst({
      where: { id: scope.lineId, repertoire: { userId } },
      select: { repertoire: { select: { color: true } } },
    });
    if (!entry) return { status: "not_found" };
    const { root } = await getCachedRepertoireTree(userId, entry.repertoire.color);
    const { ids } = lineEntryIds(root, scope.lineId);
    const r = await prisma.repertoireEntry.updateMany({
      where: { id: { in: [...ids] }, repertoire: { userId } },
      data,
    });
    return { status: "ok", resetCount: r.count };
  }

  const color = scope.color === "white" ? PieceColor.White : PieceColor.Black;
  if (!scope.family) {
    const r = await prisma.repertoireEntry.updateMany({
      where: { repertoire: { userId, color } },
      data,
    });
    return { status: "ok", resetCount: r.count };
  }

  const { root } = await getCachedRepertoireTree(userId, color);
  const ids = familyEntryIds(root, scope.family);
  if (ids.size === 0) return { status: "ok", resetCount: 0 };
  const r = await prisma.repertoireEntry.updateMany({
    where: { id: { in: [...ids] }, repertoire: { userId } },
    data,
  });
  return { status: "ok", resetCount: r.count };
}
