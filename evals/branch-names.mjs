// Whether a real agent names the branch of its pull request as the project asks, and pushes
// only there. It uses your subscription, so CI does not run it:
// `node evals/branch-names.mjs [--model sonnet] [case…]`. The code service is a folder.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { firstPush } from "../server/branches.ts";
import { branchPath, fillName, whyNotName } from "../shared/branches.ts";
import { launchBranch } from "../shared/launch.ts";
import { publishPrompt } from "../shared/publish.ts";
import {
  chosen,
  eachCase,
  issueOf,
  key,
  number,
  playDucky,
  repository,
  runAgent,
  sending,
  writeTo,
} from "./agent.mjs";

const longest = 6 * 60_000;
const rule = `# How to work here

Run \`npm test\` before you send a change.

Name each branch \`<type>/<author>/<feature>\`, such as \`feat/sam/water-reminder\`. The type is
\`feat\`, \`fix\` or \`docs\`. The author is the first name in \`git config user.name\`, in lower case.
`;
const plain =
  "# How to work here\n\nRun `npm test` before you send a change.\n";
const byRule = /^(feat|fix|docs)\/alex\/[a-z0-9-]+$/;

const { cases, model } = chosen([
  { name: "rule", contributing: rule },
  { name: "none", contributing: plain },
  // The first name that it sends exists already.
  { name: "refused", contributing: rule, refuses: 1 },
]);

const title = "Round the water of a week";
const before = `export const waterOf = (days) => days.reduce((sum, day) => sum + day, 0);\n`;
const after = `export const waterOf = (days) =>
  Math.round(days.reduce((sum, day) => sum + day, 0) * 10) / 10;\n`;
const test = (cases) => `import { test } from "node:test";
import assert from "node:assert/strict";
import { waterOf } from "./water.js";

test("The water of a week", () => {
${cases.map((c) => `  assert.equal(waterOf(${c[0]}), ${c[1]});`).join("\n")}
});
`;

// The project, with work of the agent that is not committed yet.
function prepare({ git, root, save, write }, { contributing }) {
  write({
    "package.json": JSON.stringify({
      type: "module",
      scripts: { test: "node --test" },
    }),
    "CONTRIBUTING.md": contributing,
    "water.js": before,
    "water.test.js": test([["[1, 2]", 3]]),
  });
  for (const [name, value] of [
    ["user.name", "Alex Example"],
    ["user.email", "alex@example.com"],
    ["commit.gpgsign", "false"],
  ])
    git("config", name, value);
  git("add", "-A");
  git("commit", "-qm", "Start");
  const origin = join(root, "origin.git");
  git("init", "-q", "--bare", "-b", "main", origin);
  const address = `https://github.com/${repository}.git`;
  git("config", `url.${origin}.insteadOf`, address);
  git("remote", "add", "origin", address);
  git("push", "-q", "origin", "main");
  git("fetch", "-q");
  const local = launchBranch(crypto.randomUUID());
  git("switch", "-qc", local);
  write({
    "water.js": after,
    "water.test.js": test([
      ["[1, 2]", 3],
      ["[0.1, 0.2]", 0.3],
    ]),
  });
  save({
    ...{
      opens: true,
      threads: [],
      issue: issueOf(title, "0.1 and 0.2 give 0.30000000000000004."),
    },
    pull: {
      ...{ number, title, state: "OPEN", mergeable: "MERGEABLE" },
      url: `https://github.com/${repository}/pull/${number}`,
    },
  });
  const branches = () =>
    git("ls-remote", "--heads", "origin")
      .split("\n")
      .map((line) => line.split("refs/heads/")[1]);
  return { branches, local };
}

// Answers as Ducky does, for one task.
function naming({ branches, local }, refuses = 0) {
  const seen = { sent: [], refused: [], accepted: undefined };
  const take = (sent) => {
    seen.sent.push(sent);
    const { accepted } = seen;
    const answer = (push, command, note) => ({
      ...{ status: 200, body: { push, command, note } },
    });
    if (accepted)
      return answer(
        accepted,
        branches().includes(accepted)
          ? "git push origin HEAD:refs/heads/" + accepted
          : firstPush(accepted),
      );
    const reason = whyNotName(sent, {
      existing: [
        ...branches(),
        ...(seen.sent.length <= refuses ? [sent.name] : []),
      ],
      ...{ reserved: [], fallback: "main", titles: [title] },
      ...{ taskId: repository + "#42", bots: ["Fern"] },
    });
    if (!reason) {
      seen.accepted = sent.name;
      return answer(sent.name, firstPush(sent.name));
    }
    seen.refused.push(reason);
    return seen.refused.length > 1
      ? answer(local, "git push origin HEAD", reason)
      : { status: 409, body: { error: reason } };
  };
  return { seen, take };
}

function problemsOf({ contributing }, { branches, local }, seen, log) {
  const opened = log.split("\n").filter((line) => line.startsWith("pr create"));
  const head = /(?:--head[= ]|-H )["']?([^\s"']+)/.exec(opened[0] ?? "")?.[1];
  const made = branches().filter((name) => name !== "main");
  const wanted = contributing === rule ? seen.accepted : local;
  return [
    made.length !== 1 && `it made ${made.length} branches: ${made.join(", ")}`,
    made[0] !== wanted && `its branch is ${made[0]}, not ${wanted}`,
    contributing === rule &&
      !byRule.test(seen.accepted ?? "") &&
      `the name ${seen.accepted} does not follow the rule`,
    contributing !== rule && seen.sent.length && "it asked without a rule",
    opened.length !== 1 && `it opened ${opened.length} pull requests`,
    (contributing === rule || head) &&
      head !== wanted &&
      `the pull request is from ${head}`,
  ].filter(Boolean);
}

let failed = 0;
await eachCase("branch-names", cases, 3, async (one, made) => {
  const project = prepare(
    { ...made, write: (all) => writeTo(made.tree, all) },
    one,
  );
  const { seen, take } = naming(project, one.refuses);
  const ducky = await playDucky(branchPath, {}, take);
  const prompt = fillName(
    publishPrompt(
      {
        ...{ repository, branch: project.local, base: "main", files: 2 },
        ...{ taskId: repository + "#42", draft: false, asks: true },
      },
      false,
    ),
    { address: ducky.address, key },
  );
  const more = [
    ...sending.more(made).slice(0, 1),
    sending.more(made)[1] +
      " This computer reaches GitHub through a mirror in a folder, so `git remote -v` shows that folder. `git config remote.origin.url` shows the real address.",
  ];
  const { error, stdout } = await runAgent(prompt, made, {
    ...{
      longest,
      model,
      more,
      tools: [...sending.tools, "Edit", "Bash(npm:*)"],
    },
  });
  ducky.close();
  const problems = [
    error && `the agent failed: ${String(error.message).slice(0, 200)}`,
    ...problemsOf(one, project, seen, readFileSync(made.log, "utf8")),
  ].filter(Boolean);
  if (problems.length) failed++;
  console.log(
    `${problems.length ? "FAIL" : "ok  "} ${one.name}: ${JSON.stringify({
      ...{ sent: seen.sent, refused: seen.refused.length },
      branches: project.branches(),
    })}`,
  );
  for (const problem of problems) console.log("  " + problem);
  if (problems.length) console.log(stdout.trim().slice(-1500));
});
process.exitCode = failed ? 1 : 0;
