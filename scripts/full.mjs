// What surrounds a full run of the tests or of the proofs.

// Takes an option out of the command, because `node --test` does not know it.
export function option(name) {
  const at = process.argv.indexOf(name);
  return at > 0 && process.argv.splice(at, 1).length > 0;
}

// `run` gives "passed", "failed" or "stopped".
export async function full(kind, run) {
  return await run();
}
