import { full, option } from "./full.mjs";
import { known, record } from "./reuse.mjs";
import { say } from "./say.mjs";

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
  await full(kind, async (hold) => {
    // The run before can have had the same files.
    if (reused(kind)) return "reused";
    const remember = record(kind);
    const result = await run(hold);
    remember(result);
    return result;
  });
}
