import { expect, test } from "@playwright/test";

test("lays the Family children out as a compact column whose labels use its width", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 900 });
  await page.goto("/?family");
  const panel = page.getByRole("region", { name: "Parent + 47 children" });
  await expect(panel.getByRole("listitem")).toHaveCount(47);

  const geometry = await panel.evaluate((section) => {
    const box = (element: Element) => element.getBoundingClientRect();
    const items = Array.from(section.querySelectorAll(".gtv-info-panel-children-list li"));
    const dots = items.map((item) => box(item.querySelector(".gtv-info-panel-mini-dot")!));
    const label = (name: string) => {
      const item = items.find((entry) => entry.textContent === name)!;
      const element = item.querySelector(".gtv-info-panel-mini-label")!;
      return { box: box(element), lineHeight: parseFloat(getComputedStyle(element).lineHeight) };
    };
    const short = label("African hip-hop");
    const long = label("Regional hip-hop scenes of the Americas");
    const current = box(section.querySelector(".gtv-info-panel-mini-tree-current .gtv-info-panel-mini-dot")!);
    return {
      shortOnOneLine: Math.round(short.box.height) <= Math.ceil(short.lineHeight),
      longWraps: short.box.height < long.box.height,
      longInsidePanel: long.box.right <= box(section).right,
      // 0.25rem above and below each chip; a coarse pointer only grows the chip to its touch target.
      rowPadding: Math.round(box(items[1]).height - box(items[1].querySelector("button")!).height),
      dotsEvenlySpaced: new Set(dots.slice(1, 10).map((dot, i) => Math.round(dot.top - dots[i].top))).size === 1,
      childrenOffset: Math.round(box(items[0]).left - current.right),
    };
  });
  expect(geometry).toEqual({ shortOnOneLine: true, longWraps: true, longInsidePanel: true, rowPadding: 8, dotsEvenlySpaced: true, childrenOffset: 36 });
});
