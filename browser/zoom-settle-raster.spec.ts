import { expect, test } from "@playwright/test";
import { openControl } from "./control-fixture";

import { background, matrix, viewportSelector } from "./gesture-geometry";

// A will-change layer keeps the raster scale it had unless the ideal scale outgrows it by ~4x, so a
// zoom-in left the stage blurry after the settle. Reads the compositor's own numbers (ideal scale vs
// the stage tiling's content scale) from a cc.debug trace: a screenshot would re-rasterize and hide it.

interface Layer { bounds?: { width: number; height: number }; ideal_contents_scale?: number; tilings?: { content_scale: number }[] }

function collectLayers(value: unknown, found: Layer[]) {
  if (!value || typeof value !== "object") return;
  const layer = value as Layer;
  if (layer.bounds && typeof layer.ideal_contents_scale === "number" && Array.isArray(layer.tilings)) found.push(layer);
  for (const child of Object.values(value)) collectLayers(child, found);
}

test("a zoom-in settles at the ideal raster scale", async ({ page, context, isMobile }, info) => {
  test.skip(isMobile || info.project.name !== "chromium-gpu", "reads the raster scale of a real GPU Chromium");
  await openControl(page);
  await page.locator(viewportSelector).scrollIntoViewIfNeeded();
  await expect(page.locator(".gtv-node-dot").first()).toBeAttached();
  await expect.poll(async () => (await matrix(page)).k).toBeGreaterThan(0);
  await page.waitForTimeout(1500);

  const point = await background(page);
  await page.mouse.move(point.x, point.y);
  await page.keyboard.down("Control");
  // One gesture from the fitted view to well past the native scale, where the tiling must follow.
  for (let tick = 0; tick < 60 && (await matrix(page)).k < 3; tick++) {
    await page.mouse.wheel(0, -60);
    await page.waitForTimeout(16);
  }
  await page.keyboard.up("Control");
  await expect(page.locator(".gtv-gesture-shield")).toBeHidden();
  await page.waitForTimeout(1500);
  expect((await matrix(page)).k).toBeGreaterThanOrEqual(3);

  const cdp = await context.newCDPSession(page);
  const complete = new Promise<void>((resolve) => cdp.once("Tracing.tracingComplete", () => resolve()));
  const chunks: unknown[] = [];
  cdp.on("Tracing.dataCollected", (event) => chunks.push(...(event.value as unknown[])));
  await cdp.send("Tracing.start", { categories: "disabled-by-default-cc.debug,cc", transferMode: "ReportEvents" });
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.mouse.move(point.x + 5, point.y + 5);
  await page.waitForTimeout(500);
  await cdp.send("Tracing.end");
  await complete;

  const layers: Layer[] = [];
  collectLayers(chunks, layers);
  // The two largest layers are the stage's nodes and its backdrop, both laid out past the viewport.
  const area = (layer: Layer) => layer.bounds!.width * layer.bounds!.height;
  const viewport = page.viewportSize()!;
  const latest = new Map<string, Layer>();
  for (const layer of layers) if (layer.tilings!.length > 0) latest.set(`${layer.bounds!.width}x${layer.bounds!.height}`, layer);
  const large = [...latest.values()].filter((layer) => area(layer) > 4 * viewport.width * viewport.height);
  expect(large.length, "the stage's nodes and its backdrop each have a layer").toBeGreaterThanOrEqual(2);
  for (const layer of large) {
    const raster = Math.max(...layer.tilings!.map((tiling) => tiling.content_scale));
    expect(raster, `layer ${layer.bounds!.width}x${layer.bounds!.height}`).toBeGreaterThanOrEqual(layer.ideal_contents_scale! * 0.95);
  }
});
