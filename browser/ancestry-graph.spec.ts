import { expect, test } from "@playwright/test";

for (const width of [320, 900]) {
  test(`shows all ancestry branches in a ${width}px viewport`, async ({ page }) => {
    await page.setViewportSize({ width, height: 640 });
    await page.goto("/?ancestry");
    const graph = page.getByRole("list", { name: "Genre ancestry" });
    await expect(graph.getByRole("listitem")).toHaveCount(6);
    await expect(page.locator(".gtv-ancestry-edge")).toHaveCount(7);
    const shared = graph.getByRole("button", { name: "Shared ancestor" });
    await expect(shared).toHaveCount(1);
    await expect(graph.getByRole("button", { name: "Second parent" })).toHaveAccessibleDescription("Parents: Another ancestor, Shared ancestor");

    const geometry = await page.locator(".gtv-ancestry-scroll").evaluate((scroller) => {
      const bounds = (id: string) => scroller.querySelector(`[data-ancestry-id="${id}"]`)!.getBoundingClientRect();
      const [c, d, a, b, g] = ["C", "D", "A", "B", "G"].map(bounds);
      return {
        scrolls: scroller.scrollWidth > scroller.clientWidth,
        noPageOverflow: document.documentElement.scrollWidth <= window.innerWidth,
        ordered: Math.max(c.bottom, d.bottom) < Math.min(a.top, b.top) && Math.max(a.bottom, b.bottom) < g.top,
        noOverlap: c.right <= d.left && a.right <= b.left,
        drawsLinks: Array.from(scroller.querySelectorAll("path")).every((path) => path.getTotalLength() > 0),
      };
    });
    expect(geometry).toEqual({ scrolls: width === 320, noPageOverflow: true, ordered: true, noOverlap: true, drawsLinks: true });
    await shared.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Selected UUID: D")).toBeVisible();
  });
}
