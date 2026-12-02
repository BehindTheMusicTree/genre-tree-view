import assert from "node:assert/strict";
import { test } from "node:test";
import { classify, parse } from "./ci-route.mjs";

const mode = (raw) => classify(parse(raw)).mode;
const z = (...t) => t.join("\0") + "\0";

test("documentation only skips", () => {
  assert.equal(mode(z("M", "README.md", "M", "docs/a.png", "M", ".github/skills/code-review/SKILL.md")), "skip");
});
test("doc plus code runs in full", () => {
  assert.equal(mode(z("M", "README.md", "M", "packages/genre-tree-view/src/index.ts")), "full");
});
test("unknown path runs in full", () => {
  assert.equal(mode(z("M", "NOTES.md")), "full");
});
test("workflows that run the suites run in full", () => {
  assert.equal(mode(z("M", ".github/workflows/validate.yml")), "full");
  assert.equal(mode(z("M", ".github/workflows/bench.yml")), "full");
  assert.equal(mode(z("M", "scripts/ci-route.mjs")), "full");
});
test("a rename from a doc into source runs in full", () => {
  assert.equal(mode(z("D", "README.md", "A", "packages/genre-tree-view/src/README.md")), "full");
});
test("a deleted doc skips", () => {
  assert.equal(mode(z("D", "ARCHITECTURE.md")), "skip");
});
test("empty or malformed diff runs in full", () => {
  assert.equal(mode(""), "full");
  assert.equal(classify(parse(z("M"))).mode, "full");
});
