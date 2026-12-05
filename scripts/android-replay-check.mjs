// Maintain the `Android / missing tiles` check run on a PR head (#475). Runs only in trusted workflows from `main`:
// `route` (android-replay-route.yml) marks the head as exempt or waiting; `publish` (android-replay-publish.yml) records a replay
// attested by an operator with `pnpm android:pr`. Neither reads PR content other than as git data, and both re-read
// the PR right before writing so an event for a stale head never touches the current one.
//
// State lives in the check run's external_id: `exempt`, `waiting` or `measured:<measuredAt>`. A new state creates a
// new check run (the latest run of a name is the one GitHub evaluates); a measurement is only replaced by a newer one.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parse } from "./ci-route.mjs";
import { outcomeOf, parseEnvelope, report } from "./android-replay-evidence.mjs";
import { VERSIONED_MANIFESTS, classifyAndroidReplay, isVersionOnlyChange } from "./android-replay-route.mjs";

export const CHECK_NAME = "Android / missing tiles";
const MEASURED = "measured:";

const safe = (text) => String(text).replace(/[^\w ./@+:-]/g, "?").slice(0, 200);

export function routeCheck(existing, decision, pr, headSha) {
  const externalId = decision.required ? "waiting" : "exempt";
  if (existing?.external_id?.startsWith(MEASURED) || existing?.external_id === externalId) return null;
  const reason = safe(decision.reason);
  const base = { name: CHECK_NAME, head_sha: headSha, external_id: externalId };
  if (!decision.required) {
    return { ...base, status: "completed", conclusion: "success", output: { title: `Not required: ${reason}`, summary: `${reason}. A voluntary replay may still be published with \`pnpm android:pr ${pr}\`.` } };
  }
  return {
    ...base,
    status: "queued",
    output: {
      title: "Waiting for an Android replay",
      summary: [
        `Physical replay required: ${reason}.`,
        `With a validated Android phone connected, run \`pnpm android:pr ${pr}\` from an up-to-date, clean \`main\` checkout after reviewing the diff.`,
        "See CONTRIBUTING.md, section Physical Android missing-tile regression.",
      ].join("\n\n"),
    },
  };
}

export function publishCheck(existing, envelope, outcome) {
  const { conclusion, title, summary } = report(envelope, outcome);
  const id = existing?.external_id ?? "";
  if (id.startsWith(MEASURED) && Date.parse(id.slice(MEASURED.length)) >= Date.parse(envelope.measuredAt)) return null;
  return {
    name: CHECK_NAME, head_sha: envelope.headSha, external_id: MEASURED + envelope.measuredAt,
    status: "completed", conclusion, completed_at: new Date().toISOString(), output: { title, summary },
  };
}

function need(name) {
  const value = process.env[name];
  if (!value) throw new Error(`missing ${name}`);
  return value;
}

async function api(method, path, body) {
  const res = await fetch(`https://api.github.com/repos/${need("GITHUB_REPOSITORY")}${path}`, {
    method,
    headers: { authorization: `Bearer ${need("ANDROID_REPLAY_TOKEN")}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" },
    body: body && JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
  return res.json();
}

async function latestCheck(sha) {
  const query = new URLSearchParams({ check_name: CHECK_NAME, filter: "latest", app_id: need("ANDROID_REPLAY_APP_ID") });
  const { check_runs: runs } = await api("GET", `/commits/${sha}/check-runs?${query}`);
  return runs.sort((a, b) => b.id - a.id)[0] ?? null;
}

/** The PR, if it is still open against main with this exact head. */
async function currentPr(pr, sha) {
  const data = await api("GET", `/pulls/${pr}`);
  return data.state === "open" && data.base.ref === "main" && data.head.sha === sha ? data : null;
}

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

function decide(baseSha, headSha) {
  if (git("rev-parse", "--verify", "refs/remotes/pr/head^{commit}").trim() !== headSha) throw new Error("fetched head differs from the event head");
  const mergeBase = git("merge-base", baseSha, headSha).trim();
  const entries = parse(git("diff", "--no-renames", "-z", "--name-status", mergeBase, headSha));
  const verified = new Set(
    (entries ?? [])
      .filter(([status, path]) => status === "M" && VERSIONED_MANIFESTS.has(path))
      .filter(([, path]) => isVersionOnlyChange(git("show", `${mergeBase}:${path}`), git("show", `${headSha}:${path}`)))
      .map(([, path]) => path),
  );
  return classifyAndroidReplay(entries, verified);
}

async function route() {
  const pr = Number(need("PR_NUMBER"));
  const headSha = need("HEAD_SHA");
  const decision = decide(need("BASE_SHA"), headSha);
  console.log(`Android replay route: ${decision.required ? "required" : "not required"} (${decision.reason})`);
  if (!(await currentPr(pr, headSha))) return console.log("PR closed, retargeted or moved on; a newer event owns the check");
  const payload = routeCheck(await latestCheck(headSha), decision, pr, headSha);
  if (!payload) return console.log("check already up to date");
  await api("POST", "/check-runs", payload);
}

async function publish() {
  const operators = need("ANDROID_REPLAY_OPERATORS").split(",").map((s) => s.trim()).filter(Boolean);
  if (!operators.includes(need("ACTOR"))) throw new Error(`${need("ACTOR")} is not an Android replay operator`);
  const pr = need("PR_NUMBER");
  if (!/^[1-9]\d{0,6}$/.test(pr)) throw new Error("invalid PR number");
  const envelope = parseEnvelope(need("EVIDENCE"));
  if (envelope.headSha !== need("HEAD_SHA")) throw new Error("evidence is for another commit");
  if (Date.parse(envelope.measuredAt) > Date.now() + 5 * 60 * 1000) throw new Error("measuredAt is in the future; check the operator machine clock");
  const { outcome, reason } = outcomeOf(envelope);
  if (outcome === "invalid") throw new Error(`invalid replay: ${reason}`);
  if (!(await currentPr(pr, envelope.headSha))) throw new Error("PR is not open against main at this head; replay the current head");
  const payload = publishCheck(await latestCheck(envelope.headSha), envelope, outcome);
  if (!payload) return console.log("a measurement at least as recent is already recorded");
  await api("POST", "/check-runs", payload);
  console.log(`published ${outcome} for ${envelope.headSha}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const command = { route, publish }[process.argv[2]];
  if (!command) throw new Error("usage: android-replay-check.mjs route|publish");
  await command();
}
