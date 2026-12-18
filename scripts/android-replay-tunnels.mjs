// Owns the ADB tunnels a physical replay opens on the phone (#532). A replay records each mapping it adds in a state
// file before adding it, so a run whose worker was killed leaves a record that the next run can reclaim. Mappings not
// recorded by a replay are never removed: a conflict stops the run instead.
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";

// `forward LOCAL REMOTE` and `reverse REMOTE LOCAL` take their arguments in opposite order: both are stored as local/remote.
export const TUNNELS = [
  { kind: "reverse", local: "tcp:4174", remote: "tcp:4174" },
  { kind: "forward", local: "tcp:9334", remote: "localabstract:chrome_devtools_remote" },
];

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
};

function listed(adb, tunnel) {
  return adb(tunnel.kind, "--list")
    .split("\n")
    .filter(Boolean)
    .map((line) => line.trim().split(/\s+/))
    .some((fields) => (tunnel.kind === "reverse" ? fields[1] === tunnel.remote && fields[2] === tunnel.local : fields[1] === tunnel.local && fields[2] === tunnel.remote));
}

const add = (adb, tunnel) =>
  tunnel.kind === "reverse" ? adb("reverse", "--no-rebind", tunnel.remote, tunnel.local) : adb("forward", "--no-rebind", tunnel.local, tunnel.remote);

const remove = (adb, tunnel) => (tunnel.kind === "reverse" ? adb("reverse", "--remove", tunnel.remote) : adb("forward", "--remove", tunnel.local));

// Removes the given mappings still present, newest first; returns the errors so the caller keeps the record for a retry.
function unwind(adb, tunnels) {
  const errors = [];
  for (const tunnel of [...tunnels].reverse()) {
    try {
      if (listed(adb, tunnel)) remove(adb, tunnel);
    } catch (error) {
      errors.push(error);
    }
  }
  return errors;
}

export function acquireTunnels({ adb, statePath, pid = process.pid, isAlive = alive }) {
  if (existsSync(statePath)) {
    const owner = JSON.parse(readFileSync(statePath, "utf8"));
    if (isAlive(owner.pid)) throw new Error(`another replay (pid ${owner.pid}) holds the phone tunnels; wait for it to finish`);
    const errors = unwind(adb, owner.tunnels);
    if (errors.length) throw new AggregateError(errors, `could not reclaim the tunnels of replay pid ${owner.pid}; record kept in ${statePath}`);
    rmSync(statePath, { force: true });
  }

  for (const tunnel of TUNNELS) {
    if (listed(adb, tunnel)) {
      throw new Error(`${tunnel.kind} ${tunnel.local} is already mapped on the phone and was not opened by a replay; remove it manually if stale`);
    }
  }

  const acquired = [];
  const record = (tunnel) => {
    acquired.push(tunnel);
    writeFileSync(statePath, JSON.stringify({ pid, tunnels: acquired }));
  };
  try {
    for (const tunnel of TUNNELS) {
      record(tunnel);
      add(adb, tunnel);
    }
  } catch (error) {
    const errors = unwind(adb, acquired);
    if (errors.length === 0) rmSync(statePath, { force: true });
    throw errors.length ? new AggregateError([error, ...errors], "replay tunnel setup failed and cleanup failed") : error;
  }

  return {
    release() {
      const errors = unwind(adb, acquired);
      if (errors.length) throw new AggregateError(errors, `replay tunnel cleanup failed; record kept in ${statePath}`);
      rmSync(statePath, { force: true });
    },
  };
}
