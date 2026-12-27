// Waits for the CI of the current commit: `npm run ci -- <number of the pull request>`.
// Without a number, gh takes the pull request of the branch. It ends with 0 when CI
// passed, 1 when it failed and 2 without a result.
import { execFileSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { git, root } from "./git.mjs";
import { waitForCI } from "./wait.mjs";

const end = (text, code) => {
  console.log(text);
  process.exit(code);
};

const number = process.argv[2];
if (number && !/^\d+$/.test(number))
  end("Give the number of the pull request: npm run ci -- <number>", 2);

let commit;
try {
  commit = git("rev-parse", "HEAD").trim();
} catch {
  end("Git could not read the current commit, so nobody waits for CI.", 2);
}
const short = commit.slice(0, 7);

function github(...args) {
  try {
    const text = execFileSync("gh", args, {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 20_000,
      killSignal: "SIGKILL",
    });
    return JSON.parse(text);
  } catch (error) {
    // These do not change while it waits. gh ends with 4 when nobody is signed in.
    if (error.code === "ENOENT" || error.status === 4)
      end("Install gh and sign in with it. Nobody knows if CI runs.", 2);
    throw error;
  }
}

let shown;
const { result, run } = await waitForCI({
  commit,
  now: Date.now,
  sleep,
  readPull: () =>
    github(
      ...["pr", "view", ...(number ? [number] : [])],
      ...["--json", "headRefOid,mergeable"],
    ),
  readRun() {
    const [run] = github(
      ...["run", "list", "--workflow", "CI", "--commit", commit],
      ...["--limit", "1", "--json", "databaseId,status,conclusion,url"],
    );
    if (run && run.url !== shown) {
      shown = run.url;
      console.log(`CI has a run for ${short}: ${shown}`);
    }
    return run;
  },
});

const ends = {
  passed: () => [`CI passed for ${short}.`, 0],
  failed: () => [
    `CI did not pass for ${short}: it ended with "${run.conclusion}". To read why: gh run view ${run.databaseId} --log-failed`,
    1,
  ],
  conflicts: () => [
    `CI did not run for ${short}, because the pull request has conflicts.`,
    2,
  ],
  none: () => [
    `CI did not run for ${short}. GitHub started no run in 2 minutes.`,
    2,
  ],
  late: () => [`CI gave no result for ${short} in 20 minutes.`, 2],
  silent: () => [
    `GitHub did not answer for 20 minutes, so nobody knows if CI ran for ${short}.`,
    2,
  ],
};
end(...ends[result]());
