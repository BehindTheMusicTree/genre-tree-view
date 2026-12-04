import * as d3 from "d3";
import { hideCollidingLabels } from "./pop-core-radial-layout";
import type { ItemCountRange } from "./constants";
import type { GenreTreeNode } from "./types";
import type { PanZoomView, UsePanZoomResult } from "./use-pan-zoom";

/** The pivot of the radial stage sits at 50% of each viewport dimension. Store the
 * settled projection in CSS pixels so Android can merge even the fitted wheel's text. */
export function mountRadialScreenLabels(
  origin: d3.Selection<SVGGElement, unknown, null, undefined>,
  svg: SVGSVGElement,
  range: ItemCountRange,
  subscribeView: UsePanZoomResult["subscribeView"],
) {
  const labels = new Map<SVGGElement, SVGTextElement>();
  origin.selectAll<SVGGElement, unknown>("g.node, g.gtv-root-label").each(function () {
    const owner = d3.select(this);
    const text = this.querySelector<SVGTextElement>("text.gtv-node-label")!;
    const group = d3.select(svg).append("g")
      .attr("class", owner.attr("class"))
      .attr("style", owner.attr("style"))
      .datum(owner.datum());
    group.node()!.appendChild(text);
    labels.set(this, text);

    if (this.classList.contains("gtv-root-label")) {
      owner.attr("class", "gtv-root-label-anchor");
      return;
    }
    group.attr("data-gtv-node-id", (owner.datum() as d3.HierarchyNode<GenreTreeNode>).data.id);
    // Both targets share the node's deferred-click state and its original panel anchor.
    for (const event of ["click", "dblclick", "pointerenter", "mouseenter", "mouseleave"]) {
      const handler = owner.on(event);
      if (handler) group.on(event, handler.bind(this));
    }
    // The label is no longer inside the owner, so keep it revealed briefly to let the pointer reach it.
    let hideTimer: number | undefined;
    owner.on("mouseenter.label", () => {
      window.clearTimeout(hideTimer);
      group.classed("gtv-label-owner-hover", true);
    }).on("mouseleave.label", () => {
      hideTimer = window.setTimeout(() => group.classed("gtv-label-owner-hover", false), 150);
    });
  });

  let base: PanZoomView | undefined;
  let width = 0;
  let height = 0;
  let animation: Animation | undefined;
  const unsubscribe = subscribeView((view, settled) => {
    const viewport = svg.parentElement!;
    if (!base || (settled && (view.k !== base.k || viewport.clientWidth !== width || viewport.clientHeight !== height))) {
      width = viewport.clientWidth;
      height = viewport.clientHeight;
      base = view;
      hideCollidingLabels(d3, origin, range, view.k, (owner, dx, dy, anchor, fontSize, hidden) => {
        const { x, y } = d3.select<SVGGElement, { x: number; y: number }>(owner).datum();
        d3.select(labels.get(owner)!)
          .attr("x", view.x + (width / 2 + x + dx) * view.k)
          .attr("y", view.y + (height / 2 + y + dy) * view.k)
          .attr("text-anchor", anchor)
          .style("font-size", `${fontSize * view.k}px`)
          .classed("gtv-node-label--hidden", hidden);
      });
    }
    const ratio = view.k / base.k;
    const transform = `translate(${view.x - base.x * ratio}px, ${view.y - base.y * ratio}px) scale(${ratio})`;
    // Hold one compositor animation across frames, as usePanZoom does for the stage.
    const frames = [{ transform }, { transform }];
    if (animation) (animation.effect as KeyframeEffect).setKeyframes(frames);
    else if (svg.animate) animation = svg.animate(frames, { duration: Infinity, fill: "forwards" });
    else svg.style.transform = transform;
  });
  return () => {
    unsubscribe();
    animation?.cancel();
    svg.replaceChildren();
  };
}
