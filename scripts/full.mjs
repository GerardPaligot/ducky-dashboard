// What surrounds a full run of the tests or of the proofs.
import { takeTurn } from "./queue.mjs";

// Takes an option out of the command, because `node --test` does not know it.
export function option(name) {
  const at = process.argv.indexOf(name);
  return at > 0 && process.argv.splice(at, 1).length > 0;
}

const now = option("--now");

// `run` gets what gives the place to its guard, and gives "passed", "failed" or "stopped".
export async function full(kind, run) {
  const { hold, leave } = await takeTurn(kind, { now });
  const result = await run(hold);
  leave(result);
  return result;
}
