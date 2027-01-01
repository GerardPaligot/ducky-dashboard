import { known, record } from "./reuse.mjs";
import { say } from "./say.mjs";

// Takes an option out of the command, because `node --test` does not know it.
export function option(name) {
  const at = process.argv.indexOf(name);
  return at > 0 && process.argv.splice(at, 1).length > 0;
}

const again = option("--again");

function reused(kind) {
  const passed = !again && known(kind);
  if (!passed) return false;
  say(
    `nothing ran again. The ${kind} passed with the same files ${passed}. \`--again\` runs them.`,
  );
  return true;
}

// A full run, if these files did not pass already.
export async function unlessPassed(kind, run) {
  if (reused(kind)) return;
  const remember = record(kind);
  remember(await run());
}
