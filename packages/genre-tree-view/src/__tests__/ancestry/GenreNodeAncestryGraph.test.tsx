import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { GenreNodeAncestryGraph } from "../../GenreNodeAncestryGraph";
import { layoutAncestry } from "../../ancestry-layout";

const nodes = ["G", "A", "B", "C", "D"].map((id) => ({ id, name: id, fill: "#000", textColor: "#fff" }));
const edges = [["C", "A"], ["D", "A"], ["D", "B"], ["A", "G"], ["B", "G"]].map(([parentId, childId]) => ({ parentId, childId }));

const layout = (relations = edges) => layoutAncestry("G", nodes, relations);

describe("GenreNodeAncestryGraph", () => {
  it("joins branches at a single ancestor and leaves the current genre at the bottom", () => {
    const onSelectNode = vi.fn();
    const { container } = render(<GenreNodeAncestryGraph currentId="G" nodes={nodes} edges={edges} onSelectNode={onSelectNode} />);
    expect(screen.getAllByRole("listitem").map((item) => item.textContent?.[0])).toEqual(["C", "D", "A", "B", "G"]);
    expect(screen.getAllByRole("button", { name: "D" })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "A" })).toHaveAccessibleDescription("Parents: C, D");
    expect(screen.getByRole("button", { name: "B" })).toHaveAccessibleDescription("Parents: D");
    expect(screen.queryByRole("button", { name: "G" })).toBeNull();
    expect(container.querySelectorAll("svg[aria-hidden] path.gtv-ancestry-edge")).toHaveLength(5);
    fireEvent.click(screen.getByRole("button", { name: "D" }));
    expect(onSelectNode).toHaveBeenCalledWith("D");
  });

  it("keeps shortcut edges and sorts independently of input order", () => {
    const relations = [...edges, { parentId: "D", childId: "G" }];
    const result = layout(relations);
    expect(result.rows.map((row) => row.map(({ id }) => id))).toEqual([["C", "D"], ["A", "B"], ["G"]]);
    expect(result.links.filter(({ lane }) => lane !== null)).toEqual([{ parentId: "D", childId: "G", lane: 0 }]);
    expect(layoutAncestry("G", [...nodes].reverse(), [...relations].reverse()).links).toEqual(result.links);
  });

  it("keeps homonyms separate and hides a root's empty section", () => {
    const { rerender } = render(<GenreNodeAncestryGraph currentId="G" nodes={nodes.map((node) => ["C", "D"].includes(node.id) ? { ...node, name: "Same" } : node)} edges={edges} onSelectNode={vi.fn()} />);
    expect(within(screen.getByRole("list")).getAllByRole("button", { name: "Same" })).toHaveLength(2);
    rerender(<GenreNodeAncestryGraph currentId="G" nodes={nodes.slice(0, 1)} edges={[]} onSelectNode={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Ancestors" })).toBeNull();
  });

  it("rejects unknown endpoints, disconnected nodes and cycles", () => {
    expect(() => layout([...edges, { parentId: "unknown", childId: "G" }])).toThrow("Unknown ancestry endpoint");
    expect(() => layout(edges.slice(1))).toThrow("Disconnected ancestry");
    expect(() => layout([...edges, { parentId: "A", childId: "D" }])).toThrow("Cyclic ancestry");
  });
});
