/**
 * Delete a repertoire line: the given entry, everything below it, and the
 * ancestors that exist only to lead to it (climbing until a fork whose
 * other branches survive). Positions left without any entry are removed.
 *
 * Shared by DELETE /api/repertoire-entries/[id] and the MCP connector.
 * Callers should recompute isLeaf for `repertoireId` afterwards.
 */
import { prisma } from "@/lib/prisma";
import { buildRepertoireTree } from "@/lib/repertoireTree";

export type DeleteLineResult =
  | { status: "not_found" }
  | { status: "forbidden" }
  | { status: "ok"; deletedCount: number; repertoireId: string };

export async function deleteRepertoireLine(userId: string, id: string): Promise<DeleteLineResult> {
  const entry = await prisma.repertoireEntry.findUnique({
    where: { id },
    include: {
      repertoire: true,
      position: true,
    },
  });

  if (!entry) return { status: "not_found" };
  if (entry.repertoire.userId !== userId) return { status: "forbidden" };

  // Build the full repertoire tree so we can walk both DOWN (descendants
  // of the clicked entry — always part of this line) and UP (ancestors
  // that exist only to feed this line, with no other forks). Without the
  // up-walk a user has to click "delete" once per ply to remove a saved
  // line, because each click would remove only the leaf.
  const allEntries = await prisma.repertoireEntry.findMany({
    where: { repertoireId: entry.repertoireId },
    select: {
      id: true,
      expectedMove: true,
      position: { select: { fen: true } },
    },
  });

  const { roots, byEntryId } = buildRepertoireTree(allEntries, entry.repertoire.color);

  const entriesToDelete = new Set<string>();
  const startNode = byEntryId.get(id);

  if (!startNode) {
    // Tree-build couldn't place this entry (e.g. orphan with no valid
    // moves). Fall back to single-row delete; nothing else can be
    // certainly part of "this line".
    entriesToDelete.add(id);
  } else {
    // 1) DOWN walk — everything reachable from this node along the tree
    // is deleted along with it.
    const collectDescendants = (node: typeof startNode) => {
      if (entriesToDelete.has(node.id)) return;
      entriesToDelete.add(node.id);
      for (const child of node.children) collectDescendants(child);
    };
    collectDescendants(startNode);

    // 2) UP walk — derive parent links from the tree, then climb until
    // we hit a fork (an ancestor whose other children survive).
    const parentOf = new Map<string, string>();
    const buildParentMap = (node: typeof startNode) => {
      for (const child of node.children) {
        parentOf.set(child.id, node.id);
        buildParentMap(child);
      }
    };
    for (const root of roots) buildParentMap(root);

    let cursor: string = startNode.id;
    // Bounded by tree depth — every iteration moves strictly upward.
    while (true) {
      const parentId = parentOf.get(cursor);
      if (!parentId) break;
      const parentNode = byEntryId.get(parentId);
      if (!parentNode) break;
      const allInSet = parentNode.children.every((c) => entriesToDelete.has(c.id));
      if (!allInSet) break;
      entriesToDelete.add(parentId);
      cursor = parentId;
    }
  }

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

  return { status: "ok", deletedCount: result.count, repertoireId: entry.repertoireId };
}
