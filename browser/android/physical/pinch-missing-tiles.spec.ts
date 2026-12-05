import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { expect, test, type CDPSession } from "@playwright/test";
import { chromium } from "playwright";
import { viewportSelector } from "../../gesture-geometry";
import { pinch } from "./recorded-pinch";
import validated from "./validated-devices.json";

interface TraceEvent {
  name: string;
  pid: number;
  ts: number;
  args?: { "missing tiles"?: number };
}

const adb = (...args: string[]) => execFileSync("adb", ["-d", ...args], { encoding: "utf8", timeout: 10_000 }).trim();
const port = "tcp:4174";
const devtools = "tcp:9334";

async function replay(cdp: CDPSession, offset: { x: number; y: number }) {
  const start = performance.now();
  for (const [time, type, points] of pinch.events) {
    await delay(Math.max(0, time - (performance.now() - start)));
    await cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: points.map(([id, x, y, radiusX, radiusY, force]) => ({
        id, x: x + offset.x, y: y + offset.y, radiusX, radiusY, force,
      })),
    });
  }
  return performance.now() - start;
}

// A fresh tab opened by Android reproduces the captured pinch; reusing the tab can swallow input.
test("a recorded Android zoom-out paints without missing tiles", async () => {
  const info = test.info();
  const serial = adb("get-serialno");
  const fingerprint = adb("shell", "getprop", "ro.build.fingerprint");
  const model = adb("shell", "getprop", "ro.product.model");
  // `pnpm android:pr` sets ANDROID_REPLAY_QUALIFY to measure a new phone on the affected baseline.
  if (!process.env.ANDROID_REPLAY_QUALIFY) {
    expect(validated.devices.map((device) => device.model), `${model} is not validated; run pnpm android:pr --qualify`).toContain(model);
  }
  const url = new URL("http://127.0.0.1:4174/");
  url.searchParams.set("view", pinch.view);
  url.searchParams.set("replay", randomUUID());

  adb("reverse", "--no-rebind", port, port);
  try {
    adb("forward", "--no-rebind", devtools, "localabstract:chrome_devtools_remote");
    try {
      adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", `'${url.href}'`, "-p", "com.android.chrome");
      const browser = await chromium.connectOverCDP("http://127.0.0.1:9334", { timeout: 10_000 });
      try {
        const context = browser.contexts()[0];
        const findTab = () => context.pages().find((tab) => new URL(tab.url(), url).searchParams.get("replay") === url.searchParams.get("replay"));
        await expect.poll(() => Boolean(findTab()), { message: "Chrome did not open the replay tab; keep the phone unlocked" }).toBe(true);
        const page = findTab()!;
        try {
          await page.bringToFront();
          const cdp = await context.newCDPSession(page);
          await cdp.send("Emulation.setDeviceMetricsOverride", pinch.viewport);
          const viewport = page.locator(viewportSelector);
          await viewport.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
          const state = () => viewport.evaluate((el) => {
            const rect = el.getBoundingClientRect();
            const matrix = new DOMMatrixReadOnly(getComputedStyle(el.firstElementChild!).transform);
            return { left: rect.left, top: rect.top, width: rect.width, height: rect.height, scale: matrix.a, x: matrix.e, y: matrix.f };
          });
          await expect.poll(async () => Math.abs((await state()).scale - pinch.stage.scale)).toBeLessThan(0.005);
          // Let the initial compositing and raster work settle before starting the capture.
          await delay(1500);
          const before = await state();
          expect(Math.abs(before.width - pinch.wheel.width)).toBeLessThan(2);
          expect(Math.abs(before.height - pinch.wheel.height)).toBeLessThan(2);
          expect(Math.hypot(before.x - pinch.stage.x, before.y - pinch.stage.y)).toBeLessThan(12);

          const events: TraceEvent[] = [];
          cdp.on("Tracing.dataCollected", ({ value }: { value: TraceEvent[] }) => {
            for (const event of value) {
              if (event.name === "LayerTreeHostImpl::CalculateRenderPasses" || event.name.startsWith("replay:")) events.push(event);
            }
          });
          const complete = new Promise<{ dataLossOccurred: boolean }>((resolve) => cdp.once("Tracing.tracingComplete", resolve));
          await cdp.send("Tracing.start", { categories: "-*,benchmark,blink.user_timing", transferMode: "ReportEvents" });
          let elapsed: number;
          try {
            await page.evaluate(() => performance.mark("replay:start"));
            elapsed = await replay(cdp, { x: before.left - pinch.wheel.left, y: before.top - pinch.wheel.top });
            await page.evaluate(() => performance.mark("replay:end"));
          } finally {
            await cdp.send("Tracing.end");
          }
          const { dataLossOccurred } = await complete;
          const after = await state();
          const start = events.find((event) => event.name === "replay:start");
          const end = events.find((event) => event.name === "replay:end");
          if (!start || !end || start.pid !== end.pid || start.ts >= end.ts) throw new Error("Missing or inconsistent renderer trace markers");
          const passes = events.filter((event) => event.pid === start.pid && event.ts >= start.ts && event.ts <= end.ts && Number.isFinite(event.args?.["missing tiles"]));
          const missing = passes.map((event) => event.args!["missing tiles"]!);
          const total = missing.reduce((sum, count) => sum + count, 0);
          const peak = Math.max(0, ...missing);
          await info.attach("pinch-tile-counts", {
            contentType: "application/json",
            body: JSON.stringify({ serial, fingerprint, chrome: browser.version(), before, after, elapsed, dataLossOccurred, missing, total, peak }, null, 2),
          });
          // Sanitized evidence for `pnpm android:pr` (scripts/android-replay-evidence.mjs): no serial or fingerprint.
          if (process.env.ANDROID_REPLAY_EVIDENCE) {
            writeFileSync(process.env.ANDROID_REPLAY_EVIDENCE, JSON.stringify({
              schemaVersion: 1, model, chromeMajor: Number.parseInt(browser.version(), 10), durationMs: elapsed,
              renderPasses: missing.length, total, peak, beforeScale: before.scale, afterScale: after.scale, dataLossOccurred,
            }));
          }
          expect(dataLossOccurred, "Trace must be complete").toBe(false);
          expect(after.scale, "Invalid replay: the wheel did not zoom out").toBeLessThan(before.scale * 0.4);
          expect(missing.length, "Trace must contain render passes with tile counts").toBeGreaterThan(0);
          expect(peak, `Missing tiles during the pinch (${total} across ${missing.filter(Boolean).length} render passes)`).toBe(0);
        } finally {
          await page.close();
        }
      } finally {
        await browser.close();
      }
    } finally {
      adb("forward", "--remove", devtools);
    }
  } finally {
    adb("reverse", "--remove", port);
  }
});
