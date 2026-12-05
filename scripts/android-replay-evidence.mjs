// Validate the sanitized result of a physical Android replay and derive its outcome (#475).
//
// The envelope is whitelisted field by field: the raw Playwright attachment holds the phone's serial number and
// build fingerprint, which must never reach GitHub. The outcome is recomputed here from the counts and the command's
// exit code, never taken from the reporter, so a crash, a truncated trace or a replay that did not zoom out can
// never become a pass.
import { readFileSync } from "node:fs";

// A phone counts once its replay of the affected baseline showed missing tiles: a pass on a phone that never
// reproduces #475 proves nothing. `pnpm android:pr --qualify` measures a new model.
export const VALIDATED = JSON.parse(readFileSync(new URL("../browser/android/physical/validated-devices.json", import.meta.url), "utf8"));
export const VALIDATED_MODELS = new Set(VALIDATED.devices.map((device) => device.model));
// Matches the zoom-out assertion of browser/android/physical/pinch-missing-tiles.spec.ts.
export const MIN_ZOOM_OUT = 0.4;
const MAX_BYTES = 4096;

const int = (v) => Number.isSafeInteger(v) && v >= 0;
const positive = (v) => typeof v === "number" && Number.isFinite(v) && v > 0;
const FIELDS = {
  schemaVersion: (v) => v === 1,
  headSha: (v) => typeof v === "string" && /^[0-9a-f]{40}$/.test(v),
  measuredAt: (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(v) && !Number.isNaN(Date.parse(v)),
  exitCode: (v) => Number.isSafeInteger(v),
  model: (v) => typeof v === "string" && /^[A-Za-z0-9 ._-]{1,64}$/.test(v),
  chromeMajor: (v) => int(v) && v > 0 && v < 10_000,
  durationMs: (v) => positive(v) && v < 600_000,
  renderPasses: int,
  total: int,
  peak: int,
  beforeScale: positive,
  afterScale: positive,
  dataLossOccurred: (v) => typeof v === "boolean",
};

/** Parse and whitelist an envelope; throws on any unexpected, missing or ill-typed field. */
export function parseEnvelope(text) {
  if (typeof text !== "string" || Buffer.byteLength(text) > MAX_BYTES) throw new Error("evidence missing or too large");
  const raw = JSON.parse(text);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("evidence must be an object");
  for (const key of Object.keys(raw)) if (!(key in FIELDS)) throw new Error(`unexpected field ${key}`);
  const envelope = {};
  for (const [key, valid] of Object.entries(FIELDS)) {
    if (!valid(raw[key])) throw new Error(`invalid or missing ${key}`);
    envelope[key] = raw[key];
  }
  return envelope;
}

/** `qualifying` measures a phone that is not validated yet, on the baseline only; it is never published. */
export function outcomeOf(e, { qualifying = false } = {}) {
  const invalid = (reason) => ({ outcome: "invalid", reason });
  if (!qualifying && !VALIDATED_MODELS.has(e.model)) return invalid(`${e.model} is not a validated phone`);
  if (e.dataLossOccurred) return invalid("incomplete trace");
  if (!(e.afterScale < e.beforeScale * MIN_ZOOM_OUT)) return invalid("the replay did not zoom out");
  if (e.renderPasses === 0) return invalid("no render passes in the trace");
  if (e.peak > e.total || (e.peak === 0) !== (e.total === 0)) return invalid("inconsistent tile counts");
  if (e.peak === 0) return e.exitCode === 0 ? { outcome: "passed", reason: "no missing tiles" } : invalid(`command failed (exit ${e.exitCode})`);
  return e.exitCode !== 0 ? { outcome: "missing_tiles", reason: "missing tiles" } : invalid("missing tiles but the command succeeded");
}

/** Check-run conclusion and text for a publishable outcome, built from whitelisted values only. */
export function report(e, outcome) {
  if (outcome !== "passed" && outcome !== "missing_tiles") throw new Error(`outcome ${outcome} is not publishable`);
  const summary = [
    `Commit: \`${e.headSha}\``,
    `Measured: ${e.measuredAt} on ${e.model}, Chrome ${e.chromeMajor}`,
    `Render passes: ${e.renderPasses}; missing tiles: total ${e.total}, peak ${e.peak}`,
    `Scale ${e.beforeScale.toFixed(3)} → ${e.afterScale.toFixed(3)} in ${Math.round(e.durationMs)} ms`,
  ].join("\n\n");
  return outcome === "passed"
    ? { conclusion: "success", title: `No missing tiles on ${e.model}`, summary }
    : { conclusion: "failure", title: `Missing tiles on ${e.model} (peak ${e.peak})`, summary };
}
