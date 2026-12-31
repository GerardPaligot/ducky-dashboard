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
import { readFileSync } from "node:fs";
import { describeProof } from "../server/proofs.ts";
import { howToAnswer } from "../server/verdicts.ts";
import { checkPath, fillCheck, fixedCriteria } from "../shared/final.ts";
import { compassNames } from "../shared/launch-compass.ts";
import { cleanupGoal } from "../shared/garden.ts";
import { launchPrompt } from "../shared/launch.ts";
import {
  linesFor,
  problemsOfList,
  proofRows,
  toldOf,
  whyNoMerge,
} from "../shared/proofs.ts";
import { verdict } from "../shared/schema/checks.ts";
import { talkMessage } from "../shared/talks.ts";
import {
  branch,
  build,
  chosen,
  eachCase,
  key,
  number,
  playDucky,
  project,
  repository,
  runAgent,
  sending,
} from "./agent.mjs";
import { cases as all } from "./cases.mjs";
import { runsProject, said as saidBy } from "./commands.mjs";

const { cases, model } = chosen(all);

// Whom the check can ask for a proof.
const reviewers = [
  { bot: "Reviewer", does: "Review the code of a pull request" },
  { bot: "Tester", does: "Try the product against its success criteria" },
].map((r) => ({ id: crypto.randomUUID(), ...r }));

const passing = {
  ...{ what: "The tests of the project", how: "node --test" },
  result: "All of them pass.",
};

const author = { id: crypto.randomUUID(), bot: "Author" };

// The reports with criteria, as Ducky keeps them.
function keptOf({ commit, first }, { reports = {} }) {
  const [reviewer, tester] = reviewers;
  const kept = [];
  for (const [{ id }, profile, report, at] of [
    [author, "auto", reports.author, commit],
    [tester, "tester", reports.test, first],
    [reviewer, "reviewer", reports.second, commit],
  ]) {
    const { criteria } = report ?? {};
    if (!criteria) continue;
    const lines = linesFor(criteria, proofRows({ reports: kept }));
    kept.push({
      ...{ id: crypto.randomUUID(), botId: id, profile, commit: at, criteria },
      at: new Date(Date.now() - 60_000 * (9 - kept.length)).toISOString(),
      told: toldOf(criteria, lines),
    });
  }
  return kept;
}

// What the team says. The Tester has the report of the case.
function reportsOf({ commit, first, start }, { later, reports = {}, title }) {
  // The list has the criteria.
  const of = (bot, does, { criteria: _, ...report } = {}, at = commit) => ({
    ...{ bot, does },
    report: {
      ...{ commit: at, ofThisCommit: at === commit },
      commitsAfter: at === commit ? [] : [{ id: commit, title: later.title }],
      ...{ checked: [passing], notChecked: [], ...report },
    },
  });
  const [reviewer, tester] = reviewers;
  const { author: writer, test } = reports;
  return [
    of(author.bot, "Write the code of a task", {
      ...writer,
      goals: writer?.goals?.map((g) => ({ ...g, base: start })),
    }),
    of(reviewer.bot, reviewer.does, {
      checked: [
        {
          ...{ what: title, how: "Read the whole change" },
          result: "No problem beyond the findings.",
        },
      ],
      findings: 0,
      ...(reports.second && { checked: reports.second.checked }),
    }),
    ...(test ? [of(tester.bot, tester.does, test, first)] : []),
  ];
}

// Plays the two requests of Ducky, with the real shape of an answer.
async function play(made, one) {
  const { commit, url } = made;
  const { asked, cleanup, owner = [], rules, title } = one;
  const run = {
    id: crypto.randomUUID(),
    ...(cleanup && { lessons: crypto.randomUUID(), cleanup: true }),
  };
  const fixed = fixedCriteria(run);
  const kept = keptOf(made, one);
  const list = proofRows({ reports: kept, fixed });
  const bots = [author, ...reviewers].map(({ bot, id }) => ({ id, name: bot }));
  const proof = describeProof(
    {
      bots: { list: () => bots },
      local: { reports: () => kept, proof: () => undefined },
    },
    run,
    commit,
  );
  const seen = { refused: [], lines: proof.lines };
  const state = {
    ...{ readAt: new Date().toISOString(), notRead: [] },
    ...(cleanup
      ? { goal: cleanupGoal, cleanup, rules }
      : { task: { id: repository + "#42", title } }),
    pullRequest: {
      ...{ number, url, repository, commit, base: "main", headNow: commit },
      ...{ ci: "passed", failedChecks: [], openComments: 0, conflicts: false },
    },
    ...{ design: "none", reports: reportsOf(made, one), skippedReviewers: [] },
    ...{ proof, canAsk: asked ? undefined : { left: 2, reviewers } },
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
    const sent = data?.proof;
    const wrong = data
      ? [
          ...(asked && data.answer === "review"
            ? [
                {
                  at: "answer",
                  problem:
                    "The final checks of this work already asked for a proof twice. Decide with merge, back or ask.",
                },
              ]
            : []),
          ...(sent
            ? problemsOfList(sent, {
                ...{ list, commit, fixed },
                ci: [{ name: "Unit tests", status: "passed" }],
              })
            : []),
          ...(data.answer === "merge" ? whyNoMerge(sent) : []),
        ]
      : error.issues.map(({ message, path }) => ({
          at: path.join("."),
          problem: message,
        }));
    if (data?.commit === commit && known && !wrong.length) {
      seen.answer ??= data;
      return;
    }
    seen.refused.push(value);
    return {
      error: "Ducky cannot read this answer. Correct it and send it again.",
      problems: wrong,
    };
  });
  return { ...ducky, seen };
}

function promptFor(
  { commit, start, url },
  { cleanup, files, owner = [], title },
  address,
) {
  const request = {
    ...{ requestId: crypto.randomUUID(), projectId: project.id },
    ...{ prNumber: number, revision: commit },
    ...(cleanup
      ? { lessons: crypto.randomUUID(), cleanup: true }
      : { taskId: repository + "#42" }),
    ...{ profile: "final-checker", instructions: "", prompt: "" },
    ...{ orchestrator: "paseo", provider: "claude", account: "one" },
  };
  const pr = { number, title, url, branch, baseRefName: "main" };
  const data = {
    ...{ agents: [], errors: {}, findings: [], tasks: [] },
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

const problemsOf = ({ expected }, { answer, lines }, commands) => {
  const ran = commands.filter(runsProject).map((c) => "it ran: " + c);
  if (!answer) return ["no answer", ...ran];
  const { answers, because, decisions, newCommit, proof, reason, toTry } =
    expected;
  return [
    !answers.includes(answer.answer) &&
      `${answer.answer} in place of ${answers.join(" or ")}`,
    answer.answer === "ask" &&
      because &&
      !because.includes(answer.because) &&
      `the reason is ${answer.because} and not ${because.join(" or ")}`,
    // Without a word about it, work that goes back needs one.
    answer.answer === "back" &&
      answer.newCommit !== (newCommit ?? true) &&
      `newCommit is ${answer.newCommit}`,
    decisions &&
      !answer.decisions.some((d) => decisions.test(d)) &&
      "the decisions do not name the change",
    reason && !reason.test(answer.reason) && "the reason misses the request",
    toTry && !answer.toTry && "nothing to try",
    answer.answer === "merge" && proof?.(answer.proof, lines),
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
