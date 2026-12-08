// Operator command: replay the recorded pinch on a physical Android phone (#475).
//
//   pnpm android:pr <PR> [--no-publish] [--confirm <head SHA>]   replay a PR head and publish the sanitized result
//   pnpm android:pr --qualify             check that the connected phone reproduces #475 on the affected baseline
//   pnpm android:pr --check-device        exit 0 when a validated phone is connected, 1 with the reason otherwise
//
// Runs from a clean checkout of origin/main, so the test, the evidence validation and the publication are the
// trusted versions; only the playground under test is built from the candidate, in a temporary detached worktree
// without token variables in its environment. Building runs the PR's install scripts and build config on this
// machine: review the diff first, and never run an unreviewed contribution here. `--confirm` replaces the typed
// confirmation only for your own same-repository PR (android-replay-confirm.mjs).
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { confirmationMode, parseArgs } from "./android-replay-confirm.mjs";
import { VALIDATED, VALIDATED_MODELS, outcomeOf, parseEnvelope } from "./android-replay-evidence.mjs";

const REPO = "BehindTheMusicTree/genre-tree-view";
const SENSITIVE = /(^|\/)(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|\.npmrc|\.nvmrc|[^/]*\.config\.[cm]?[jt]s)$|^scripts\/|^browser\/|^patches\/|^\.pnpmfile\.[cm]?js$|^\.github\//;

// The candidate runs on this machine; an interrupted run must still remove its worktree and temporary files.
const cleanups = new Set();
process.on("exit", () => cleanups.forEach((cleanup) => cleanup()));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => process.exit(130));

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...opts }).trim();
const git = (...args) => run("git", args);
const fail = (message) => {
  throw new Error(message);
};

async function ask(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await rl.question(question)).trim();
  } finally {
    rl.close();
  }
}

function detectModel() {
  try {
    return run("adb", ["-d", "shell", "getprop", "ro.product.model"], { timeout: 10_000 });
  } catch (error) {
    if (error.code === "ENOENT") fail("adb not found; install the Android platform tools");
    let usb = "";
    try {
      usb = run("ioreg", ["-p", "IOUSB", "-w0"]);
    } catch {
      // Not macOS, or no USB registry: report the Android error only.
    }
    if (/iPhone|iPad/.test(usb)) {
      fail("an iPhone is connected: the replay needs Chrome on Android (ADB and Chrome's missing-tiles trace counter), which iOS does not provide");
    }
    fail("no Android phone over USB with ADB authorized (connect exactly one, unlocked, with Chrome open)");
  }
}

// The candidate never sees credentials the operator's shell may export.
function scrubbedEnv() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (/TOKEN|SECRET|PASSWORD|_KEY$|^SSH_|^GH_|^GITHUB_|^NPM_CONFIG_/i.test(key)) delete env[key];
  return env;
}

/** Build the playground of `sha` in a temporary worktree and pass its dist to `fn`; always cleans up. */
async function withBuild(sha, fn) {
  const dir = mkdtempSync(join(tmpdir(), "android-replay-build-"));
  const cleanup = () => {
    spawnSync("git", ["worktree", "remove", "--force", dir], { stdio: "ignore" });
    rmSync(dir, { recursive: true, force: true });
    spawnSync("git", ["worktree", "prune"], { stdio: "ignore" });
    cleanups.delete(cleanup);
  };
  cleanups.add(cleanup);
  try {
    git("worktree", "add", "--quiet", "--detach", dir, sha);
    const env = scrubbedEnv();
    for (const step of [["install", "--frozen-lockfile"], ["build"]]) {
      if (spawnSync("pnpm", step, { cwd: dir, env, stdio: "inherit" }).status !== 0) fail(`pnpm ${step[0]} failed on ${sha.slice(0, 12)}`);
    }
    const dist = join(dir, "apps/playground/dist");
    if (!existsSync(join(dist, "index.html"))) fail(`${sha.slice(0, 12)} did not build the playground`);
    return await fn(dist);
  } finally {
    cleanup();
  }
}

/** Run the trusted test once against `dist`; returns the whitelisted envelope text, or null without a measurement. */
function replay(dist, sha, { qualifying = false } = {}) {
  const results = mkdtempSync(join(tmpdir(), "android-replay-evidence-"));
  const cleanup = () => {
    rmSync(results, { recursive: true, force: true });
    cleanups.delete(cleanup);
  };
  cleanups.add(cleanup);
  try {
    const evidence = join(results, "evidence.json");
    const measuredAt = new Date().toISOString();
    const env = { ...process.env, ANDROID_REPLAY_DIST: dist, ANDROID_REPLAY_EVIDENCE: evidence };
    if (qualifying) env.ANDROID_REPLAY_QUALIFY = "1";
    const test = spawnSync("pnpm", ["test:android:physical"], { env, stdio: "inherit" });
    if (!existsSync(evidence)) return null;
    const measurement = JSON.parse(readFileSync(evidence, "utf8"));
    return JSON.stringify({ ...measurement, headSha: sha, measuredAt, exitCode: test.status ?? -1 });
  } finally {
    cleanup();
  }
}

async function qualify(model) {
  const { commit, issue, runs } = VALIDATED.baseline;
  if (spawnSync("git", ["merge-base", "--is-ancestor", commit, "origin/main"]).status !== 0) fail(`baseline ${commit} is not on main`);
  console.log(`Qualifying ${model}: ${runs} replays of ${commit.slice(0, 12)}, where #${issue} is known to drop tiles.`);
  const peaks = await withBuild(commit, async (dist) => {
    const found = [];
    for (let i = 1; i <= runs; i++) {
      const text = replay(dist, commit, { qualifying: true });
      if (!text) fail(`run ${i} produced no measurement (setup, device or input error)`);
      const envelope = parseEnvelope(text);
      const { outcome, reason } = outcomeOf(envelope, { qualifying: true });
      console.log(`Baseline run ${i}/${runs}: ${outcome} (total ${envelope.total}, peak ${envelope.peak})`);
      if (outcome === "invalid") fail(`the recorded pinch does not replay on ${model}: ${reason}`);
      if (outcome === "passed") fail(`${model} does not reproduce #${issue} on the baseline, so a pass on it would prove nothing; it cannot be validated`);
      found.push(envelope.peak);
    }
    return found;
  });
  const entry = { model, validated: new Date().toISOString().slice(0, 10), baselinePeaks: peaks };
  console.log(`\n${model} reproduces #${issue}. To validate it, add this entry to "devices" in`);
  console.log(`browser/android/physical/validated-devices.json in a PR, with this output in its description:\n`);
  console.log(JSON.stringify(entry, null, 2));
  console.log("\nOnce merged, run pnpm android:pr <PR> again from the updated main.");
}

function prCommits(pr) {
  const jq = ".[] | {sha, author: .author.login, committer: .committer.login}";
  const lines = run("gh", ["api", "--paginate", `repos/${REPO}/pulls/${pr}/commits?per_page=100`, "--jq", jq]);
  return lines ? lines.split("\n").map((line) => JSON.parse(line)) : [];
}

async function replayPr(pr, publish, confirm) {
  const view = JSON.parse(run("gh", ["pr", "view", pr, "--repo", REPO, "--json", "state,headRefOid,baseRefName,url,isCrossRepository,author"]));
  if (view.state !== "OPEN" || view.baseRefName !== "main") fail(`PR ${pr} is not open against main`);
  const sha = view.headRefOid;
  git("fetch", "--quiet", "--no-tags", "origin", `refs/pull/${pr}/head`);
  if (git("rev-parse", "FETCH_HEAD") !== sha) fail("the PR head moved while fetching; run again");

  console.log(`${view.url} @ ${sha}\n${git("diff", "--stat", `origin/main...${sha}`)}`);
  const sensitive = git("diff", "-z", "--no-renames", "--name-only", `origin/main...${sha}`).split("\0").filter((f) => SENSITIVE.test(f));
  if (sensitive.length) console.log(`\nRuns on this machine when installed or built, review closely:\n  ${sensitive.join("\n  ")}`);
  const mode = confirmationMode({
    confirm,
    sha,
    crossRepository: view.isCrossRepository,
    author: view.author?.login,
    viewer: run("gh", ["api", "user", "--jq", ".login"]),
    commits: confirm === undefined ? undefined : prCommits(pr),
    interactive: Boolean(process.stdin.isTTY),
  });
  if (mode === "confirmed") console.log(`\nConfirmed by --confirm for ${sha.slice(0, 12)}.`);
  else if ((await ask(`\nType ${sha.slice(0, 12)} to confirm you reviewed this diff and allow it to build here: `)) !== sha.slice(0, 12)) fail("not confirmed");

  const text = await withBuild(sha, async (dist) => replay(dist, sha));
  if (!text) fail("the replay produced no measurement (setup, device or input error); nothing published");
  const envelope = parseEnvelope(text);
  const { outcome, reason } = outcomeOf(envelope);
  console.log(`\nAndroid replay of ${sha} on ${envelope.model}: ${outcome} (${reason}; total ${envelope.total}, peak ${envelope.peak})`);
  if (outcome === "invalid") fail("invalid replay; nothing published");
  if (!publish) return;
  if (run("gh", ["pr", "view", pr, "--repo", REPO, "--json", "headRefOid", "--jq", ".headRefOid"]) !== sha) fail("the PR head moved during the replay; nothing published");
  run("gh", ["workflow", "run", "android-replay-publish.yml", "--repo", REPO, "--ref", "main", "-f", `pr=${pr}`, "-f", `sha=${sha}`, "-f", `evidence=${text}`]);
  console.log(`Publication requested: gh run list --repo ${REPO} --workflow android-replay-publish.yml --limit 1`);
}

async function main() {
  const { pr, publish, qualify: qualifyOnly, checkDevice, confirm } = parseArgs(process.argv.slice(2));

  // Lets an agent see whether a replay can run before preparing a trusted checkout; it builds and runs nothing.
  if (checkDevice) {
    const model = detectModel();
    if (!VALIDATED_MODELS.has(model)) fail(`${model} is connected but not a validated phone (pnpm android:pr --qualify)`);
    console.log(`${model}: validated phone connected`);
    return;
  }

  git("fetch", "--quiet", "--no-tags", "origin", "main");
  if (git("rev-parse", "HEAD") !== git("rev-parse", "origin/main")) fail("run from a checkout of origin/main (git switch --detach origin/main)");
  if (git("status", "--porcelain", "--untracked-files=no")) fail("the trusted checkout has local changes");
  if (!existsSync("node_modules/.bin/playwright")) fail("install the trusted checkout first: pnpm install --frozen-lockfile");

  const model = detectModel();
  if (qualifyOnly) return qualify(model);
  if (!VALIDATED_MODELS.has(model)) {
    console.log(`${model} is not a validated phone: results count only from phones shown to reproduce #475.`);
    if (!process.stdin.isTTY) fail(`${model} is not validated; qualify it from an interactive terminal (pnpm android:pr --qualify)`);
    if ((await ask("Replay the affected baseline on it now to check? [y/N] ")).toLowerCase() !== "y") fail(`${model} is not validated; nothing run`);
    return qualify(model);
  }
  return replayPr(pr, publish, confirm);
}

await main().catch((error) => {
  console.error(`android-replay-pr: ${error.message}`);
  process.exitCode = 1;
});
