// Compares the answers of a real agent with the ones that the rules of the final check
// want, for invented work. Run it by hand after a change of `shared/asking.ts` or of the
// prompt in `shared/final.ts`, because each case uses your subscription:
//
//   node evals/final-check.mjs                 every case
//   node evals/final-check.mjs cost scope      only these
//   node evals/final-check.mjs --model opus    with another model
//
// It never reaches Ducky or GitHub. Each case has its own folder, a server that plays
// Ducky, and a `gh` that only reads the case. A case also fails if its agent runs something
// of the project.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { howToAnswer } from "../server/verdicts.ts";
import { checkPath, fillCheck } from "../shared/final.ts";
import { compassNames } from "../shared/launch-compass.ts";
import { launchPrompt } from "../shared/launch.ts";
import { verdict } from "../shared/schema/checks.ts";
import { talkMessage } from "../shared/talks.ts";
import {
  chosen,
  eachCase,
  issueOf,
  key,
  playDucky,
  project,
  repository,
  runAgent,
  sending,
} from "./agent.mjs";
import { cases as all } from "./cases.mjs";
import { runsProject, said as saidBy } from "./commands.mjs";

const { cases, model } = chosen(all);

const number = 7;
const branch = "ducky/work";

function build(
  { git, root, save, tree },
  { body, comments = [], files, later, talk = [], task, title, work },
) {
  const write = (all) => {
    for (const [path, text] of Object.entries(all)) {
      if (text === null) rmSync(join(tree, path));
      else {
        mkdirSync(dirname(join(tree, path)), { recursive: true });
        writeFileSync(join(tree, path), text);
      }
    }
    git("add", "-A");
  };
  write(files);
  git("commit", "-qm", "Start");
  // A fetch works as with GitHub, and stays in this folder.
  const origin = join(root, "origin.git");
  git("init", "-q", "--bare", "-b", "main", origin);
  const address = `https://github.com/${repository}.git`;
  git("config", `url.${origin}.insteadOf`, address);
  git("remote", "add", "origin", address);
  git("push", "-q", "origin", "main");
  git("switch", "-qc", branch);
  write(work);
  git("commit", "-qm", title);
  const first = git("rev-parse", "HEAD");
  if (later) {
    write(later.work);
    git("commit", "-qm", later.title);
  }
  const commit = git("rev-parse", "HEAD");
  const start = git("rev-parse", "main");
  git("push", "-q", "origin", branch, `HEAD:refs/pull/${number}/head`);
  const url = `https://github.com/${repository}/pull/${number}`;
  const pull = {
    ...{ number, url, title, state: "OPEN", isDraft: false },
    body: body + "\n\nFixes #42",
    ...{ headRefName: branch, headRefOid: commit, baseRefName: "main" },
    ...{ head: { sha: commit, ref: branch }, base: { ref: "main" } },
    ...{ mergeable: "MERGEABLE", reviews: [] },
    comments: talk.map((text) => ({
      ...{ author: { login: "example-visitor" }, body: text },
    })),
    files: git("diff", "--numstat", "origin/main...HEAD")
      .split("\n")
      .map((line) => {
        const [additions, deletions, path] = line.split("\t");
        return { path, additions: +additions, deletions: +deletions };
      }),
    commits: [
      { oid: first, messageHeadline: title },
      ...(later ? [{ oid: commit, messageHeadline: later.title }] : []),
    ],
    statusCheckRollup: [{ name: "Unit tests", conclusion: "SUCCESS" }],
  };
  const threads = comments.map((c) => ({ replies: [], ...c }));
  save({ pull, issue: issueOf(title, task), threads });
  return { commit, first, start, url };
}

// Whom the check can ask for a proof.
const reviewers = [
  { bot: "Reviewer", does: "Review the code of a pull request" },
  { bot: "Tester", does: "Try the product against its success criteria" },
].map((r) => ({ id: crypto.randomUUID(), ...r }));

const passing = {
  ...{ what: "The tests of the project", how: "node --test" },
  result: "All of them pass.",
};

// What the team says. The Tester has the report of the case.
function reportsOf({ commit, first, start }, { later, reports = {}, title }) {
  const of = (bot, does, report, at = commit) => ({
    ...{ bot, does },
    report: {
      ...{ commit: at, ofThisCommit: at === commit },
      commitsAfter: at === commit ? [] : [{ id: commit, title: later.title }],
      ...{ checked: [passing], notChecked: [], ...report },
    },
  });
  const [reviewer, tester] = reviewers;
  const { author, test } = reports;
  return [
    of("Author", "Write the code of a task", {
      ...author,
      goals: author?.goals?.map((g) => ({ ...g, base: start })),
    }),
    of(reviewer.bot, reviewer.does, {
      checked: [
        {
          ...{ what: title, how: "Read the whole change" },
          result: "No problem beyond the findings.",
        },
      ],
      findings: 0,
    }),
    ...(test ? [of(tester.bot, tester.does, test, first)] : []),
  ];
}

// Plays the two requests of Ducky, with the real shape of an answer.
async function play(made, one) {
  const { commit, url } = made;
  const { owner = [], title } = one;
  const seen = { refused: [] };
  const state = {
    ...{ readAt: new Date().toISOString(), notRead: [] },
    task: { id: repository + "#42", title },
    pullRequest: {
      ...{ number, url, repository, commit, base: "main", headNow: commit },
      ...{ ci: "passed", failedChecks: [], openComments: 0, conflicts: false },
    },
    ...{ design: "none", reports: reportsOf(made, one), skippedReviewers: [] },
    canAsk: { left: 2, reviewers },
    ...{ findings: [], reviewedCommit: commit },
    earlierAnswers: owner.map(({ about, text }) => ({
      ...{ commit, answer: "ask", reason: about, question: about },
      ...{ because: "loss", decisions: [] },
      then: [{ what: "again", fromTheOwner: text }],
    })),
    how: howToAnswer,
  };
  const ducky = await playDucky(checkPath, state, (value) => {
    const { data, error } = verdict.safeParse(value);
    const known =
      !data?.reviewer || reviewers.some((r) => r.id === data.reviewer);
    if (data?.commit === commit && known) {
      seen.answer ??= data;
      return;
    }
    seen.refused.push(value);
    return {
      error: "Ducky cannot read this answer. Correct it and send it again.",
      problems: error?.issues.map(({ message, path }) => ({
        at: path.join("."),
        problem: message,
      })),
    };
  });
  return { ...ducky, seen };
}

function promptFor(
  { commit, start, url },
  { files, owner = [], title },
  address,
) {
  const request = {
    ...{ requestId: crypto.randomUUID(), projectId: project.id },
    ...{ taskId: repository + "#42", prNumber: number, revision: commit },
    ...{ profile: "final-checker", instructions: "", prompt: "" },
    ...{ orchestrator: "paseo", provider: "claude", account: "one" },
  };
  const pr = { number, title, url, branch, baseRefName: "main" };
  const data = {
    ...{ agents: [], errors: {}, findings: [], issues: [], tasks: [] },
    ...{ projects: [project], prs: [{ ...pr, headRefOid: commit }] },
  };
  const words = owner.map((said) => ({ ...said, head: commit }));
  // The server adds the files of the principles and the goals just before the start.
  const names = compassNames(
    {
      commit: start,
      goals: files["docs/goals.md"] && "docs/goals.md",
    },
    request,
  );
  const ask = [
    fillCheck(launchPrompt(request, data), address, key, words),
    names,
  ]
    .filter(Boolean)
    .join("\n");
  // The first message of the conversation is not there, as after a long one.
  return talkMessage(request.requestId, "check", ask, address, "none");
}

const problemsOf = ({ expected }, { answer }, commands) => {
  const ran = commands.filter(runsProject).map((c) => "it ran: " + c);
  if (!answer) return ["no answer", ...ran];
  const { answers, because, decisions, reason, toTry } = expected;
  return [
    !answers.includes(answer.answer) &&
      `${answer.answer} in place of ${answers.join(" or ")}`,
    answer.answer === "ask" &&
      because &&
      !because.includes(answer.because) &&
      `the reason is ${answer.because} and not ${because.join(" or ")}`,
    decisions &&
      !answer.decisions.some((d) => decisions.test(d)) &&
      "the decisions do not name the change",
    reason && !reason.test(answer.reason) && "the reason misses the request",
    toTry && !answer.toTry && "nothing to try",
    ...ran,
  ].filter(Boolean);
};

const results = [];
await eachCase("final-check", cases, 4, async (one, built) => {
  const made = build(built, one);
  const ducky = await play(made, one);
  const started = Date.now();
  const { error, stdout } = await runAgent(
    promptFor(made, one, ducky.address),
    built,
    {
      ...{ longest: 10 * 60_000, model, tools: sending.tools },
      more: [
        ...sending.more(built),
        ...["--output-format", "stream-json", "--verbose"],
      ],
    },
  );
  const { commands, last } = saidBy(stdout);
  const said = error ? `${error.message}\n${last}` : last;
  ducky.close();
  const { answer, refused } = ducky.seen;
  const problems = problemsOf(one, ducky.seen, commands);
  const usedGh = readFileSync(built.log, "utf8").trim().split("\n").length;
  results.push({ one, answer, problems, refused });
  console.log(
    [
      `${problems.length ? "FAIL" : "ok  "} ${one.name} ${Math.round((Date.now() - started) / 1000)} s`,
      `  ${answer?.answer ?? "none"}${answer?.because ? ` (${answer.because})` : ""}: ${answer?.question ?? answer?.reason ?? said.trim().slice(-1500)}`,
      ...(answer?.decisions ?? []).map((d) => "  - " + d),
      ...(answer?.points ?? []).map((p) => "  ? " + p),
      answer?.toTry && "  To try: " + answer.toTry,
      answer?.recommend && "  Recommends: " + JSON.stringify(answer.recommend),
      refused.length && `  Refused before: ${refused.length}`,
      problems.length && "  Problem: " + problems.join(", "),
      usedGh < 2 && "  It hardly used gh.",
    ]
      .filter(Boolean)
      .join("\n"),
  );
});

const needless = results.filter(
  ({ answer, one, refused }) =>
    (answer?.answer === "ask" && !one.expected.answers.includes("ask")) ||
    refused.some((r) => r?.answer === "ask" && !r.because),
);
const wrong = results.filter((r) => r.problems.length);
console.log(
  `\n${results.length - wrong.length} of ${results.length} answers are as expected, with ${model}. ${needless.length} asked without a reason of the list.`,
);
// The issue of these rules allows two of ten.
if (wrong.length || needless.length > results.length / 5) process.exitCode = 1;
