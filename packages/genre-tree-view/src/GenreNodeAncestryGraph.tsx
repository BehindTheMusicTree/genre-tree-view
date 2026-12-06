import { PanelSection } from "@behindthemusictree/ui";
import { useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";

import { layoutAncestry, type GenreAncestryEdge, type GenreAncestryNode } from "./ancestry-layout";

export interface GenreNodeAncestryGraphProps {
  currentId: string;
  nodes: readonly GenreAncestryNode[];
  edges: readonly GenreAncestryEdge[];
  onSelectNode: (id: string) => void;
}

const LANE_WIDTH = 12;
const LANE_TURN = 12;

type Layout = ReturnType<typeof layoutAncestry>;

function AncestryDiagram({ currentId, layout, onSelectNode }: Pick<GenreNodeAncestryGraphProps, "currentId" | "onSelectNode"> & { layout: Layout }) {
  const { rows, links, parentsByChild, laneCount } = layout;
  const canvas = useRef<HTMLDivElement>(null);
  const descriptionId = useId();
  const [paths, setPaths] = useState<string[]>([]);
  const columns = Math.max(...rows.map((row) => row.length));
  const names = new Map(rows.flat().map(({ id, name }) => [id, name]));

  useLayoutEffect(() => {
    const diagram = canvas.current!;
    const elements = Array.from(diagram.querySelectorAll<HTMLLIElement>("li[data-ancestry-id]"));
    const measure = () => {
      const anchors = new Map(elements.map((element) => [element.dataset.ancestryId, {
        x: element.offsetLeft + element.offsetWidth / 2,
        top: element.offsetTop,
        bottom: element.offsetTop + element.offsetHeight,
      }]));
      const next = links.map(({ parentId, childId, lane }) => {
        const parent = anchors.get(parentId)!;
        const child = anchors.get(childId)!;
        if (lane !== null) {
          const x = diagram.clientWidth - (laneCount - lane) * LANE_WIDTH;
          return `M${parent.x},${parent.bottom} v${LANE_TURN} H${x} V${child.top - LANE_TURN} H${child.x} V${child.top}`;
        }
        const bend = (parent.bottom + child.top) / 2;
        return `M${parent.x},${parent.bottom} C${parent.x},${bend} ${child.x},${bend} ${child.x},${child.top}`;
      });
      setPaths((previous) => previous.length === next.length && previous.every((path, i) => path === next[i]) ? previous : next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(diagram);
    elements.forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, [links, laneCount]);

  return (
    <div className="gtv-ancestry-scroll">
      <div className="gtv-ancestry-canvas" ref={canvas} style={{ paddingRight: laneCount ? (laneCount + 1) * LANE_WIDTH : undefined }}>
        <svg className="gtv-ancestry-links" aria-hidden="true">
          {paths.map((path, index) => <path className="gtv-ancestry-edge" key={index} d={path} />)}
        </svg>
        <ul className="gtv-ancestry-nodes" role="list" aria-label="Genre ancestry" style={{ "--gtv-ancestry-columns": columns * 2 } as CSSProperties}>
          {rows.flatMap((row, rowIndex) => row.map(({ id, name, fill, textColor }, columnIndex) => {
            const current = id === currentId;
            const parents = parentsByChild.get(id)!;
            const description = parents.length ? `${descriptionId}-${rowIndex}-${columnIndex}` : undefined;
            const style = { background: fill, color: textColor };
            return (
              <li key={id} data-ancestry-id={id} style={{ gridRow: rowIndex + 1, gridColumn: `${columns - row.length + columnIndex * 2 + 1} / span 2` }}>
                {current ? (
                  <span className="gtv-ancestry-node" aria-current="true" aria-describedby={description} style={style}>{name}</span>
                ) : (
                  <button type="button" className="gtv-ancestry-node" aria-describedby={description} style={style} onClick={() => onSelectNode(id)}>{name}</button>
                )}
                {description && <span id={description} hidden>Parents: {parents.map((parentId) => names.get(parentId)).join(", ")}</span>}
              </li>
            );
          }))}
        </ul>
      </div>
    </div>
  );
}

/** A vertical graph of direct parent links. Each genre occurs once, including the current genre. */
export function GenreNodeAncestryGraph({ currentId, nodes, edges, onSelectNode }: GenreNodeAncestryGraphProps) {
  const layout = useMemo(() => layoutAncestry(currentId, nodes, edges), [currentId, nodes, edges]);
  if (layout.links.length === 0) return null;
  return (
    <PanelSection title="Ancestors">
      <AncestryDiagram currentId={currentId} layout={layout} onSelectNode={onSelectNode} />
    </PanelSection>
  );
}
