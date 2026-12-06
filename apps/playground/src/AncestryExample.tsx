import { useState } from "react";
import { GenreNodeAncestryGraph } from "@behindthemusictree/genre-tree-view";

const nodes = Object.entries({ G: "Selected genre", A: "First parent", B: "Second parent", C: "An ancestor with a long name", D: "Shared ancestor", E: "Another ancestor", F: "Direct root" }).map(([id, name]) => ({ id, name, fill: "#344056", textColor: "#fff" }));
const edges = [["C", "A"], ["D", "A"], ["D", "B"], ["E", "B"], ["A", "G"], ["B", "G"], ["D", "G"], ["F", "G"]].map(([parentId, childId]) => ({ parentId, childId }));

export function AncestryExample() {
  const [picked, setPicked] = useState<string>();
  return (
    <main style={{ maxWidth: "36rem", padding: "0.75rem", margin: "auto" }}>
      <GenreNodeAncestryGraph currentId="G" nodes={nodes} edges={edges} onSelectNode={setPicked} />
      <output>{picked && `Selected UUID: ${picked}`}</output>
    </main>
  );
}
