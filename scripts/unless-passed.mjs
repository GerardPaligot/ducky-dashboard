import { createHash } from "node:crypto";
import { known, record } from "./reuse.mjs";
import { say } from "./say.mjs";

// Takes an option out of the command, because `node --test` does not know it.
export function option(name) {
  const at = process.argv.indexOf(name);
  return at > 0 && process.argv.splice(at, 1).length > 0;
}

const again = option("--again");

function reused(kind, part) {
  const passed = !again && (known(kind) || (part && known(part)));
  if (!passed) return false;
  say(
    `nothing ran again. The ${kind} passed with the same files ${passed}. \`--again\` runs them.`,
  );
  return true;
}

// A full run, or one of only these names, if the same files did not pass it already. What
// passed in full also passed for each name.
export async function unlessPassed(kind, run, names) {
  const part =
    names &&
    `${kind}-${createHash("sha256").update(names.toSorted().join()).digest("hex").slice(0, 12)}`;
  if (reused(kind, part)) return;
  const remember = record(part ?? kind);
  remember(await run());
}
