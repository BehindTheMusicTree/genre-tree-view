import assert from "node:assert/strict";
import { test } from "node:test";
import { VALIDATED, VALIDATED_MODELS, outcomeOf, parseEnvelope, report } from "./android-replay-evidence.mjs";

const SHA = "a".repeat(40);
const valid = {
  schemaVersion: 1, headSha: SHA, measuredAt: "2026-12-05T10:00:00.000Z", exitCode: 0,
  model: "Redmi Note 9 Pro", chromeMajor: 131, durationMs: 2400, renderPasses: 120,
  total: 0, peak: 0, beforeScale: 1, afterScale: 0.3, dataLossOccurred: false,
};
const red = { ...valid, exitCode: 1, total: 396, peak: 380 };
const env = (over = {}) => parseEnvelope(JSON.stringify({ ...valid, ...over }));

test("a clean measurement on a validated phone passes", () => {
  assert.equal(outcomeOf(env()).outcome, "passed");
});
test("a valid measurement with missing tiles fails", () => {
  assert.equal(outcomeOf(parseEnvelope(JSON.stringify(red))).outcome, "missing_tiles");
});
test("nothing turns into a pass without a complete, real measurement", () => {
  for (const over of [
    { exitCode: 1 },                 // command failed although counts are zero
    { renderPasses: 0 },             // no render passes in the trace
    { dataLossOccurred: true },      // truncated trace
    { afterScale: 0.9 },             // the wheel did not zoom out
    { model: "Pixel 8" },            // phone not validated
    { total: 1 },                    // inconsistent counts
  ]) assert.equal(outcomeOf(env(over)).outcome, "invalid", JSON.stringify(over));
});
test("missing tiles need a failed command and consistent counts", () => {
  assert.equal(outcomeOf(env({ ...red, exitCode: 0 })).outcome, "invalid");
  assert.equal(outcomeOf(env({ ...red, total: 10, peak: 380 })).outcome, "invalid");
  assert.equal(outcomeOf(env({ ...red, renderPasses: 0 })).outcome, "invalid");
});
test("the envelope rejects unknown, missing or ill-typed fields", () => {
  assert.throws(() => parseEnvelope("{not json"));
  assert.throws(() => parseEnvelope(JSON.stringify({ ...valid, serial: "abc123" })), /unexpected field serial/);
  const { peak: _peak, ...noPeak } = valid;
  assert.throws(() => parseEnvelope(JSON.stringify(noPeak)), /peak/);
  assert.throws(() => env({ headSha: "abc" }), /headSha/);
  assert.throws(() => env({ schemaVersion: 2 }), /schemaVersion/);
  assert.throws(() => env({ total: -1 }), /total/);
  assert.throws(() => env({ total: 1.5 }), /total/);
  assert.throws(() => env({ measuredAt: "yesterday" }), /measuredAt/);
  assert.throws(() => env({ model: "x".repeat(65) }), /model/);
  assert.throws(() => env({ model: "Redmi\n# injected" }), /model/);
  assert.throws(() => parseEnvelope("x".repeat(4097)), /too large/);
});
test("the report only quotes whitelisted values", () => {
  const r = report(parseEnvelope(JSON.stringify(red)), "missing_tiles");
  assert.equal(r.conclusion, "failure");
  assert.match(r.title, /380/);
  assert.match(r.summary, /396/);
  assert.equal(report(env(), "passed").conclusion, "success");
  assert.throws(() => report(env(), "invalid"));
});
test("a phone that is not validated is measured only when qualifying", () => {
  const pixel = env({ ...red, model: "Pixel 8" });
  assert.equal(outcomeOf(pixel).outcome, "invalid");
  assert.equal(outcomeOf(pixel, { qualifying: true }).outcome, "missing_tiles");
  assert.equal(outcomeOf(env({ model: "Pixel 8" }), { qualifying: true }).outcome, "passed");
  assert.equal(outcomeOf(env({ model: "Pixel 8", renderPasses: 0 }), { qualifying: true }).outcome, "invalid");
});
test("the validated list names its baseline and the Redmi", () => {
  assert.match(VALIDATED.baseline.commit, /^[0-9a-f]{40}$/);
  assert.ok(VALIDATED.baseline.runs >= 1);
  assert.ok(VALIDATED_MODELS.has("Redmi Note 9 Pro"));
  for (const d of VALIDATED.devices) {
    assert.equal(d.baselinePeaks.length, VALIDATED.baseline.runs, d.model);
    assert.ok(d.baselinePeaks.every((peak) => peak > 0), d.model);
  }
});
