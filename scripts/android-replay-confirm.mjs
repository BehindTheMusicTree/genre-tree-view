// How `pnpm android:pr` gets the operator's go-ahead to build a PR head on this machine.
//
// Interactive by default: the operator types the head SHA they reviewed. `--confirm <sha>` skips the prompt (for a
// non-interactive shell or an agent replaying its own PR) but only covers a branch of this repository opened by the
// account running the replay; anyone else's contribution still needs a person at the keyboard.

/** Splits `<PR> [--no-publish] [--confirm <sha>] | --qualify`; throws on anything else. */
export function parseArgs(argv) {
  const usage = "usage: pnpm android:pr <PR number> [--no-publish] [--confirm <head SHA>] | pnpm android:pr --qualify";
  const options = { pr: undefined, publish: true, qualify: false, confirm: undefined };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--qualify") options.qualify = true;
    else if (arg === "--no-publish") options.publish = false;
    else if (arg === "--confirm") {
      options.confirm = argv[++i];
      if (options.confirm === undefined) throw new Error(usage);
    } else if (!arg.startsWith("--") && options.pr === undefined) options.pr = arg;
    else throw new Error(usage);
  }
  if (options.qualify ? options.pr !== undefined || options.confirm !== undefined : !options.pr || !/^[1-9]\d{0,6}$/.test(options.pr)) {
    throw new Error(usage);
  }
  return options;
}

/**
 * "confirmed" when `--confirm` validly covers this head, "ask" when the operator must type it; throws otherwise.
 * `author` and `viewer` are GitHub logins; `crossRepository` is true for a PR from a fork.
 */
export function confirmationMode({ confirm, sha, crossRepository, author, viewer, interactive }) {
  if (confirm === undefined) {
    if (!interactive) {
      throw new Error("confirming the PR head needs an interactive terminal; for your own PR, pass --confirm <first 12 characters of the head SHA>");
    }
    return "ask";
  }
  if (!/^[0-9a-f]{12,40}$/.test(confirm) || !sha.startsWith(confirm)) {
    throw new Error(`--confirm ${confirm} is not the PR head ${sha.slice(0, 12)} (give at least its first 12 characters)`);
  }
  if (crossRepository) throw new Error("--confirm does not cover a PR from a fork: review it and confirm interactively");
  if (!author || author !== viewer) {
    throw new Error(`--confirm only covers your own PRs (author ${author ?? "unknown"}, replaying as ${viewer}): review it and confirm interactively`);
  }
  return "confirmed";
}
