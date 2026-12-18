import type { GenreTreeNode } from "@behindthemusictree/genre-tree-view";

/** The Muse seeds are keyed by genreId, not node id: one genre can occur under several parents,
 * each occurrence with its own node id. The type leaves genreId optional so the playground's other
 * tree state still type-checks; buildMuseDemoNodes enforces it at runtime. */
export type GenreIdRow = GenreTreeNode & { genreId?: string | null };

export const MIN_DEMO_ITEM_COUNT = 50;
export const MAX_DEMO_ITEM_COUNT = 10000;

/** Deterministic pseudo-realistic track count for demo nodes, spread across
 * [MIN_DEMO_ITEM_COUNT, MAX_DEMO_ITEM_COUNT] via a large prime multiplier so nearby seeds
 * don't cluster together. */
export function demoItemCount(seed: number): number {
  return MIN_DEMO_ITEM_COUNT + ((seed * 9973) % (MAX_DEMO_ITEM_COUNT - MIN_DEMO_ITEM_COUNT + 1));
}

/** Turns nodes carrying only their own counts into the subtree totals `GenreTreeNode.itemCount`
 * requires: each node's count plus all its descendants'. */
export function withSubtreeTotals<T extends GenreTreeNode>(ownCountNodes: T[]): T[] {
  const totalById = new Map(ownCountNodes.map((n) => [n.id, n.itemCount]));
  const parentById = new Map(ownCountNodes.map((n) => [n.id, n.parentId]));
  for (const node of ownCountNodes) {
    for (let id = parentById.get(node.id); id; id = parentById.get(id)) {
      totalById.set(id, totalById.get(id)! + node.itemCount);
    }
  }
  return ownCountNodes.map((n) => ({ ...n, itemCount: totalById.get(n.id)! }));
}

/** genreIds of the Muse-associated genres: alternative, progressive, space, art and hard rock. */
export const MUSE_DEMO_GENRE_IDS = ["Q11366", "Q49451", "Q236913", "Q217467", "Q83270"];

function genreIdOf(node: GenreIdRow): string {
  if (typeof node.genreId !== "string" || node.genreId === "") {
    throw new Error(`Muse demo: node "${node.id}" has no genreId`);
  }
  return node.genreId;
}

/** The canonical fixture has genre counts, not artist-to-genre assignments. This curated
 * Muse-associated subset gives the playground a deterministic filter toggle for checking that
 * both the metric domain and maximum node size respond when the visible node count changes. */
export function buildMuseDemoNodes(nodes: GenreIdRow[]): GenreIdRow[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const retainedIds = new Set<string>();
  const centerNode = nodes.find((node) => node.name === "Mainstream Pop");
  if (centerNode) retainedIds.add(centerNode.id);

  // Every occurrence of a seed genre keeps its own ancestor chain, not just the first one found.
  // Filtering on genreIdOf validates every node, not only the seeds.
  const seedGenreIds = new Set<string>(MUSE_DEMO_GENRE_IDS);
  const seeds = nodes.filter((node) => seedGenreIds.has(genreIdOf(node)));
  for (const seed of seeds) {
    let node: GenreIdRow | undefined = seed;
    while (node) {
      retainedIds.add(node.id);
      node = node.parentId ? byId.get(node.parentId) : undefined;
    }
  }

  // Mirrors artist selection in the app: nothing is pruned, genres outside the footprint are
  // muted and carry no artist count (so they size at the minimum).
  const marked: GenreIdRow[] = nodes.map((node) => {
    if (!retainedIds.has(node.id)) return { ...node, muted: true, itemCount: 0 };
    let hash = 0;
    for (const char of node.id) hash = (hash * 31 + char.charCodeAt(0)) % 9973;
    return { ...node, itemCount: demoItemCount(hash) };
  });
  return withSubtreeTotals(marked);
}

/** The control fixture has no genreId column; its wikidataId is the same identifier the Muse seeds
 * use, so the demo keys on it there. Rows that already carry a genreId keep it. */
export function withWikidataGenreIds(nodes: GenreTreeNode[]): GenreIdRow[] {
  return nodes.map((node) => {
    const row = node as GenreIdRow;
    if (typeof row.genreId === "string" && row.genreId !== "") return row;
    return typeof row.wikidataId === "string" && row.wikidataId !== "" ? { ...row, genreId: row.wikidataId } : row;
  });
}
