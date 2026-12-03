import { expect, test, type CDPSession, type Page } from "@playwright/test";

import { background, frame, matrix, touch, viewportSelector } from "./gesture-geometry";

interface TraceEvent { name: string; ts: number; dur?: number; args?: { data?: { message?: string } } }

const categories = "devtools.timeline,disabled-by-default-devtools.timeline,cc,gpu,input,benchmark,viz";

async function readTrace(cdp: CDPSession): Promise<TraceEvent[]> {
  const complete = new Promise<{ stream?: string }>((resolve) => cdp.once("Tracing.tracingComplete", resolve as never));
  await cdp.send("Tracing.end");
  const { stream } = await complete;
  if (!stream) throw new Error("Tracing returned no stream");
  let json = "";
  for (;;) {
    const chunk = await cdp.send("IO.read", { handle: stream });
    json += chunk.base64Encoded ? Buffer.from(chunk.data, "base64").toString() : chunk.data;
    if (chunk.eof) break;
  }
  const parsed = JSON.parse(json) as { traceEvents?: TraceEvent[] } | TraceEvent[];
  return Array.isArray(parsed) ? parsed : (parsed.traceEvents ?? []);
}

/** Traces a two-finger gesture (fingers spreading, or moving together) and counts raster work while the fingers move. */
async function traceTwoFingerGesture(page: Page, cdp: CDPSession, spread: boolean) {
  const point = await background(page);
  await cdp.send("Tracing.start", { categories, transferMode: "ReturnAsStream" });
  await page.waitForTimeout(200);
  await touch(cdp, "touchStart", [{ x: point.x - 20, y: point.y, id: 1 }, { x: point.x + 20, y: point.y, id: 2 }]);
  await page.evaluate(() => console.timeStamp("gtv-gesture-start"));
  for (let step = 1; step <= 30; step++) {
    const offset = spread ? 20 + step * 3 : 20, shift = spread ? 0 : step * 3;
    await touch(cdp, "touchMove", [{ x: point.x - offset + shift, y: point.y, id: 1 }, { x: point.x + offset + shift, y: point.y, id: 2 }]);
    await frame(page);
  }
  await page.evaluate(() => console.timeStamp("gtv-gesture-end"));
  await touch(cdp, "touchEnd", []);
  await page.waitForTimeout(800);
  const events = await readTrace(cdp);
  const stamp = (label: string) => {
    const ts = events.find((event) => event.name === "TimeStamp" && event.args?.data?.message === label)?.ts;
    if (ts === undefined) throw new Error(`${label} missing from trace`);
    return ts;
  };
  const start = stamp("gtv-gesture-start"), end = stamp("gtv-gesture-end");
  const rasters = events.filter((event) => event.name === "RasterTask" && event.ts >= start && event.ts <= end);
  return { rasterTasks: rasters.length, rasterMs: rasters.reduce((total, event) => total + (event.dur ?? 0), 0) / 1000 };
}

test.beforeEach(async ({ page, isMobile }) => {
  test.skip(!isMobile, "touch pinch only");
  await page.goto("/");
  await page.locator(viewportSelector).scrollIntoViewIfNeeded();
  await expect(page.locator(".gtv-node-dot").first()).toBeAttached();
  await expect.poll(async () => (await matrix(page)).k).toBeGreaterThan(0);
  await page.waitForTimeout(1500);
});

// Baseline: a two-finger pan keeps the scale, so the stage is never re-rastered mid-gesture.
test("a two-finger pan does not re-raster the stage while the fingers move", async ({ page, context }) => {
  const cdp = await context.newCDPSession(page);
  const before = await matrix(page);
  const { rasterTasks } = await traceTwoFingerGesture(page, cdp, false);
  expect((await matrix(page)).k).toBeCloseTo(before.k);
  expect(rasterTasks).toBeLessThanOrEqual(2);
});

// Phone pinch jank: on Android the main thread blocks in WaitForCommitCompletion while every scale
// change mid-pinch re-rasters the stage tiles. Headless Chromium layerizes far less than a phone, so
// only the raster count (the cause) is observable here, not the blocked commit (the symptom).
test("a pinch does not re-raster the stage while the fingers move", async ({ page, context }) => {
  const cdp = await context.newCDPSession(page);
  const before = (await matrix(page)).k;
  const { rasterTasks, rasterMs } = await traceTwoFingerGesture(page, cdp, true);
  expect((await matrix(page)).k).toBeGreaterThan(before);
  expect(rasterTasks, `${rasterTasks} raster tasks (${rasterMs.toFixed(1)} ms) during the pinch`).toBeLessThanOrEqual(2);
});
