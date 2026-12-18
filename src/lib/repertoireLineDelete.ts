/**
 * Delete a repertoire line: the given entry, everything below it, and the
 * ancestors that exist only to lead to it (climbing until a fork whose
 * other branches survive). Positions left without any entry are removed.
 *
 * Shared by DELETE /api/repertoire-entries/[id] and the MCP connector.
 *
 * Works from the cached repertoire tree (the one the Repertoire panel was
 * just showing), so a delete normally builds no tree at all. The same tree
 * tells us which surviving entries just became leaves, so isLeaf is fixed
 * here too. Only when the entry isn't in the tree (`leavesUpdated: false`)
 * should callers fall back to recomputeRepertoireLeaves.
 */
import { prisma } from "@/lib/prisma";
import { getCachedRepertoireTree, type CachedLineNode } from "@/lib/repertoireTreeCache";

export type DeleteLineResult =
  | { status: "not_found" }
  | { status: "forbidden" }
  | { status: "ok"; deletedCount: number; repertoireId: string; leavesUpdated: boolean };

/**
 * The entries that make up "the line at `id`": the entry, everything
 * below it, and the ancestors that exist only to lead to it (climbing
 * until a fork with another branch). Shared by delete and reset.
 * `found: false` means the entry isn't placed in the tree; ids is then
 * just `id`.
 */
export function lineEntryIds(
  root: CachedLineNode | null,
  id: string,
): { ids: Set<string>; byId: Map<string, CachedLineNode>; found: boolean } {
  // Index the tree. A transposed entry appears under each of its parents
  // with an identical subtree, so visiting each id once is enough; its
  // first parent is the one we climb through.
  const byId = new Map<string, CachedLineNode>();
  const parentOf = new Map<string, string>();
  const visit = (node: CachedLineNode) => {
    if (byId.has(node.id)) return;
    byId.set(node.id, node);
    for (const child of node.children) {
      if (!parentOf.has(child.id)) parentOf.set(child.id, node.id);
      visit(child);
    }
  };
  // Several top-level lines hang off a virtual root that isn't an entry.
  if (root?.id.startsWith("virtual-root-")) root.children.forEach(visit);
  else if (root) visit(root);

  const ids = new Set<string>();
  const startNode = byId.get(id);
  if (!startNode) {
    ids.add(id);
    return { ids, byId, found: false };
  }

  // DOWN: everything below the entry.
  const collect = (node: CachedLineNode) => {
    if (ids.has(node.id)) return;
    ids.add(node.id);
    node.children.forEach(collect);
  };
  collect(startNode);

  // UP: climb while the parent has no other branch.
  let cursor = startNode.id;
  for (let parentId = parentOf.get(cursor); parentId; parentId = parentOf.get(cursor)) {
    const parent = byId.get(parentId)!;
    if (!parent.children.every((c) => ids.has(c.id))) break;
    ids.add(parentId);
    cursor = parentId;
  }
  return { ids, byId, found: true };
}

export async function deleteRepertoireLine(userId: string, id: string): Promise<DeleteLineResult> {
  const entry = await prisma.repertoireEntry.findUnique({
    where: { id },
    select: { repertoireId: true, repertoire: { select: { userId: true, color: true } } },
  });

  if (!entry) return { status: "not_found" };
  if (entry.repertoire.userId !== userId) return { status: "forbidden" };

  const { root } = await getCachedRepertoireTree(userId, entry.repertoire.color);
  const { byId, ids: entriesToDelete, found } = lineEntryIds(root, id);
  const startNode = found ? byId.get(id) : undefined;

  // Capture the positions referenced by the entries we're about to
  // delete so we can check just those for orphan status afterward,
  // keeping the sweep proportional to the work just done.
  const deletedIds = Array.from(entriesToDelete);
  const deletedEntryPositions = await prisma.repertoireEntry.findMany({
    where: { id: { in: deletedIds } },
    select: { positionId: true },
  });
  const candidatePositionIds = Array.from(new Set(deletedEntryPositions.map((e) => e.positionId)));

  const result = await prisma.repertoireEntry.deleteMany({
    where: { id: { in: deletedIds } },
  });

  // Survivors whose every child was just deleted are now leaves. (The UP
  // walk removes most such parents; this catches the other parents of a
  // transposed entry.)
  if (startNode) {
    const newLeafIds = [...byId.values()]
      .filter(
        (n) =>
          !entriesToDelete.has(n.id) &&
          n.children.length > 0 &&
          n.children.every((c) => entriesToDelete.has(c.id)),
      )
      .map((n) => n.id);
    if (newLeafIds.length > 0) {
      await prisma.repertoireEntry.updateMany({
        where: { id: { in: newLeafIds } },
        data: { isLeaf: true },
      });
    }
  }

  if (candidatePositionIds.length > 0) {
    const stillReferenced = await prisma.repertoireEntry.findMany({
      where: { positionId: { in: candidatePositionIds } },
      select: { positionId: true },
      distinct: ["positionId"],
    });
    const referenced = new Set(stillReferenced.map((e) => e.positionId));
    const orphanIds = candidatePositionIds.filter((pid) => !referenced.has(pid));
    if (orphanIds.length > 0) {
      await prisma.position.deleteMany({ where: { id: { in: orphanIds } } });
    }
  }

  return {
    status: "ok",
    deletedCount: result.count,
    repertoireId: entry.repertoireId,
    leavesUpdated: Boolean(startNode),
  };
}
