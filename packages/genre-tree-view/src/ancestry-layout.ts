import type { GenreNodeStyle } from "./types";

export interface GenreAncestryNode extends GenreNodeStyle {
  id: string;
  name: string;
}

export interface GenreAncestryEdge {
  parentId: string;
  childId: string;
}

export function layoutAncestry(currentId: string, nodes: readonly GenreAncestryNode[], edges: readonly GenreAncestryEdge[]) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  if (!byId.has(currentId) || byId.size !== nodes.length) throw new Error("Invalid ancestry nodes");
  const parents = new Map(nodes.map(({ id }) => [id, new Set<string>()]));
  const remainingChildren = new Map(nodes.map(({ id }) => [id, 0]));
  for (const { childId, parentId } of edges) {
    const direct = parents.get(childId);
    const count = remainingChildren.get(parentId);
    if (!direct || count === undefined) throw new Error("Unknown ancestry endpoint");
    if (direct.has(parentId)) continue;
    direct.add(parentId);
    remainingChildren.set(parentId, count + 1);
  }

  const leaves = nodes.filter(({ id }) => remainingChildren.get(id) === 0);
  if (leaves.some(({ id }) => id !== currentId)) throw new Error("Disconnected ancestry");
  const queue = leaves.map(({ id }) => id);
  const rank = new Map([[currentId, 0]]);
  const rows: GenreAncestryNode[][] = [];
  for (let index = 0; index < queue.length; index += 1) {
    const id = queue[index];
    const level = rank.get(id)!;
    (rows[level] ??= []).push(byId.get(id)!);
    for (const parentId of parents.get(id)!) {
      rank.set(parentId, Math.max(rank.get(parentId) ?? 0, level + 1));
      const remaining = remainingChildren.get(parentId)! - 1;
      remainingChildren.set(parentId, remaining);
      if (remaining === 0) queue.push(parentId);
    }
  }
  if (queue.length !== nodes.length) throw new Error("Cyclic ancestry");
  const compare = (a: string, b: string) => byId.get(a)!.name.localeCompare(byId.get(b)!.name) || a.localeCompare(b);
  rows.reverse().forEach((row) => row.sort((a, b) => compare(a.id, b.id)));
  const parentsByChild = new Map([...parents].map(([id, ids]) => [id, [...ids].sort(compare)]));
  let laneCount = 0;
  const links = rows.flatMap((row) => row.flatMap(({ id: childId }) => parentsByChild.get(childId)!.map((parentId) => ({
    parentId,
    childId,
    lane: rank.get(parentId)! - rank.get(childId)! > 1 ? laneCount++ : null,
  }))));
  return { rows, links, parentsByChild, laneCount };
}
