import { PanelSection } from "@behindthemusictree/ui";
import { useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";

import { assignTurnSlots, layoutAncestry, type GenreAncestryEdge, type GenreAncestryNode } from "./ancestry-layout";

export interface GenreNodeAncestryGraphProps {
  currentId: string;
  nodes: readonly GenreAncestryNode[];
  edges: readonly GenreAncestryEdge[];
  onSelectNode: (id: string) => void;
}

const LANE_WIDTH = 12;
const LANE_TURN = 6;
const LANE_STEP = 4;
const CARD_CLEARANCE = 2;
const PORT_MARGIN = 8;

type Layout = ReturnType<typeof layoutAncestry>;
type Link = Layout["links"][number];

function AncestryDiagram({ currentId, layout, onSelectNode }: Pick<GenreNodeAncestryGraphProps, "currentId" | "onSelectNode"> & { layout: Layout }) {
  const { rows, links, parentsByChild, laneCounts, turnSlots } = layout;
  const canvas = useRef<HTMLDivElement>(null);
  const descriptionId = useId();
  const [paths, setPaths] = useState<string[]>([]);
  const columns = Math.max(...rows.map((row) => row.length));
  const names = new Map(rows.flat().map(({ id, name }) => [id, name]));
  const rowGap = Math.max(32, 2 * (LANE_TURN + turnSlots * LANE_STEP));

  useLayoutEffect(() => {
    const diagram = canvas.current!;
    const elements = Array.from(diagram.querySelectorAll<HTMLLIElement>("li[data-ancestry-id]"));
    const measure = () => {
      const anchors = new Map(elements.map((element) => {
        const { offsetLeft: left, offsetTop: top, offsetWidth: width, offsetHeight: height } = element;
        return [element.dataset.ancestryId, { left, right: left + width, x: left + width / 2, top, bottom: top + height }];
      }));
      const { paddingLeft, paddingRight } = getComputedStyle(diagram);
      const lanePadding = { left: Number.parseFloat(paddingLeft), right: Number.parseFloat(paddingRight) };
      const cards = [...anchors.values()];
      const keyOf = ({ parentId, childId }: Link) => `${parentId}>${childId}`;
      const routes = new Map(links.map((link) => {
        const parent = anchors.get(link.parentId)!;
        const { lane } = link;
        if (lane === null) return [link, { blocked: false, laneX: parent.x, approachX: parent.x }] as const;
        // Only cards between the parent's row and the child's row can block the straight descent.
        const child = anchors.get(link.childId)!;
        const blocked = cards.some((card) =>
          card.top >= parent.bottom && card.bottom <= child.top &&
          parent.x >= card.left - CARD_CLEARANCE && parent.x <= card.right + CARD_CLEARANCE,
        );
        const inset = lanePadding[lane.side] - (lane.index + 1) * LANE_WIDTH;
        const laneX = lane.side === "left" ? inset : diagram.clientWidth - inset;
        return [link, { blocked, laneX, approachX: blocked ? laneX : parent.x }] as const;
      }));

      const incoming = new Map<string, Link[]>();
      for (const link of links) {
        const group = incoming.get(link.childId);
        if (group) group.push(link);
        else incoming.set(link.childId, [link]);
      }
      const targetX = new Map<Link, number>();
      for (const [childId, group] of incoming) {
        group.sort((a, b) => routes.get(a)!.approachX - routes.get(b)!.approachX || a.parentId.localeCompare(b.parentId));
        const child = anchors.get(childId)!;
        // Ports spread over the card's width so that many parents stay distinguishable.
        const spacing = Math.min(12, (child.right - child.left - 2 * PORT_MARGIN) / Math.max(1, group.length - 1));
        group.forEach((link, index) => targetX.set(link, child.x + (index - (group.length - 1) / 2) * spacing));
      }

      // Runs turning in the same row gap get distinct heights so that none is drawn over another.
      const endGroups = new Map<string, { key: string; from: number; to: number }[]>();
      const startGroups = new Map<string, { key: string; from: number; to: number }[]>();
      const addRun = (groups: typeof endGroups, rowTop: number, run: { key: string; from: number; to: number }) => {
        const group = groups.get(String(rowTop));
        if (group) group.push(run);
        else groups.set(String(rowTop), [run]);
      };
      for (const link of links) {
        if (link.lane === null) continue;
        const { blocked, laneX, approachX } = routes.get(link)!;
        const key = keyOf(link);
        addRun(endGroups, anchors.get(link.childId)!.top, { key, from: approachX, to: targetX.get(link)! });
        if (blocked) addRun(startGroups, anchors.get(link.parentId)!.bottom, { key, from: anchors.get(link.parentId)!.x, to: laneX });
      }
      const endSlot = new Map([...endGroups.values()].flatMap((group) => [...assignTurnSlots(group)]));
      const startSlot = new Map([...startGroups.values()].flatMap((group) => [...assignTurnSlots(group)]));

      const next = links.map((link) => {
        const parent = anchors.get(link.parentId)!;
        const child = anchors.get(link.childId)!;
        const x = targetX.get(link)!;
        if (link.lane === null) {
          const bend = (parent.bottom + child.top) / 2;
          return `M${parent.x},${parent.bottom} C${parent.x},${bend} ${x},${bend} ${x},${child.top}`;
        }
        const { blocked, laneX } = routes.get(link)!;
        const turnY = child.top - (LANE_TURN + endSlot.get(keyOf(link))! * LANE_STEP);
        if (!blocked) return `M${parent.x},${parent.bottom} V${turnY} H${x} V${child.top}`;
        const startTurn = LANE_TURN + startSlot.get(keyOf(link))! * LANE_STEP;
        return `M${parent.x},${parent.bottom} v${startTurn} H${laneX} V${turnY} H${x} V${child.top}`;
      });
      setPaths((previous) => previous.length === next.length && previous.every((path, i) => path === next[i]) ? previous : next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(diagram);
    elements.forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, [links]);

  return (
    <div className="gtv-ancestry-scroll">
      <div className="gtv-ancestry-canvas" ref={canvas} style={{
        "--gtv-ancestry-columns": columns * 2,
        "--gtv-ancestry-left-lanes": `${laneCounts.left * LANE_WIDTH}px`,
        "--gtv-ancestry-right-lanes": `${laneCounts.right * LANE_WIDTH}px`,
      } as CSSProperties}>
        <svg className="gtv-ancestry-links" aria-hidden="true">
          {paths.map((path, index) => <path className="gtv-ancestry-edge" key={index} d={path} />)}
        </svg>
        <ul className="gtv-ancestry-nodes" role="list" aria-label="Genre ancestry" style={{ rowGap }}>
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
