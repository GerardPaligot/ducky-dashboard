// Waits for the CI of a pushed commit, and always ends. GitHub starts no run for a pull
// request with conflicts, so waiting for one would never end.
const second = 1000;
const minute = 60 * second;

// After a push, GitHub needs some seconds to decide about the conflicts.
const decidesWithin = minute;
const startsWithin = 2 * minute;
const endsWithin = 20 * minute;

// A failed read teaches nothing. It must not look like an answer without a run.
const attempt = async (read) => {
  try {
    return { value: await read() };
  } catch {
    return;
  }
};

// Gives `result`, with the last known `run`:
// - "passed" and "failed" once the run ended. Everything but a success is "failed".
// - "conflicts" when there is no run because of them, "none" when there is none anyway.
// - "late" when the run did not end in time, "silent" when GitHub never said if there is
//   one.
// `readPull` gives `headRefOid` and `mergeable`. `readRun` gives the run of the commit, or
// nothing.
export async function waitForCI({ commit, readPull, readRun, now, sleep }) {
  const start = now();
  const after = (time) => now() - start >= time;
  let mergeable = "UNKNOWN";
  let run;
  while (!after(endsWithin)) {
    // The pull request comes first: a run that started meanwhile then still counts.
    if (!run && mergeable === "UNKNOWN" && !after(decidesWithin)) {
      const pull = (await attempt(readPull))?.value;
      if (pull?.headRefOid === commit) mergeable = pull.mergeable;
    }
    const answer = await attempt(readRun);
    run = answer?.value ?? run;
    if (run?.status === "completed")
      return {
        result: run.conclusion === "success" ? "passed" : "failed",
        run,
      };
    if (answer && !run) {
      if (mergeable === "CONFLICTING") return { result: "conflicts" };
      if (after(startsWithin)) return { result: "none" };
    }
    await sleep(run ? 30 * second : 10 * second);
  }
  return run ? { result: "late", run } : { result: "silent" };
}
