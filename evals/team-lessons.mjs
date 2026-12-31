// Gives a real agent one followed rule of an invented project, and two rules of other
// projects of its team: the same mistake in other words, and one that only looks like it.
// Run it by hand after a change of `teamHow` in `server/team-lessons.ts` or of `lessonMethod`
// in `shared/lessons.ts`, because it uses your subscription:
//
//   node evals/team-lessons.mjs                 with sonnet
//   node evals/team-lessons.mjs --model opus    with another model
//
// It never reaches Ducky or GitHub. Its server plays Ducky.
import { howToTeach } from "../server/lessons.ts";
import { hasWords } from "../server/lessons-rules.ts";
import { teamHow } from "../server/team-lessons.ts";
import { launchPrompt } from "../shared/launch.ts";
import { copiedWords, lessonMethod, lessonPath } from "../shared/lessons.ts";
import { lessonAnswer } from "../shared/schema/lessons.ts";
import { leakInLesson, namesOf } from "../shared/team-lessons.ts";
import {
  chosen,
  eachCase,
  key,
  playDucky,
  project,
  repository,
  runAgent,
  sending,
  writeTo,
} from "./agent.mjs";
import { base } from "./plants.mjs";

const rule =
  "When a command changes, correct the examples of the README in the same change.";
const files = {
  ...base,
  "AGENTS.md": `# Plants

Run \`node --test\` before a push.

- ${rule}
- Keep the names of the plants as the person wrote them.
`,
};

const theirs = {
  same: "After a new option, read the manual again and correct what it says.",
  like: "Start each page of the manual with one example that a person can copy.",
};
const ids = { same: crypto.randomUUID(), like: crypto.randomUUID() };
const followed = crypto.randomUUID();

// A new mistake in three pull requests, so the agent also writes a rule of its own.
const comments = [
  "This `fetch` of the photo has no limit of time. When the service hangs, the page waits forever.",
  "The call of the seed shop can wait without an end. Give it a limit.",
  "Nothing stops this request when the map does not answer, so the button stays busy. Add a time limit.",
].map((text, i) => ({ id: crypto.randomUUID() + ".1", pull: 31 + i, text }));

const state = {
  readAt: new Date().toISOString(),
  repository,
  read: "Each comment here has its text already. There is nothing more to read.",
  inDucky:
    "A comment with a `text` here is from a review in Ducky. GitHub does not have it, so read it here.",
  pullRequests: comments.map(({ id, pull, text }) => ({
    number: pull,
    url: `https://github.com/${repository}/pull/${pull}`,
    comments: [
      {
        ...{ id, kind: "bug", result: "fixed", fixed: true, text },
        ...{ file: "src/plants.js", line: 2 },
      },
    ],
  })),
  withoutComments: [34, 35],
  ...{ corrections: [], refusedRules: [] },
  followedRules: [
    {
      ...{ id: followed, text: rule, how: "text", file: "AGENTS.md" },
      ...{ state: "early", cameBack: [] },
      ...{ since: { count: 0, of: 0 }, before: { count: 4, of: 12 } },
    },
  ],
  teamRules: {
    rules: Object.entries(theirs).map(([name, text]) => ({
      ...{ id: ids[name], text, how: "text" },
    })),
    ...{ lessons: [], how: teamHow },
  },
  how: howToTeach,
};

const names = namesOf(project);

// The words of a proposed rule.
const wordsOf = (r) =>
  r.type === "add" ? [r.text, r.why, r.misses, r.replaces?.text] : [];

// What Ducky refuses in the answer. A small part of what the server checks.
function refusal(value) {
  const { data, error } = lessonAnswer.safeParse(value);
  if (error)
    return error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
  const problems = [];
  const own = data.followed?.find((f) => f.rule === followed);
  if (!own) problems.push(`followed: The rule ${followed} has no entry.`);
  if (own?.place && !hasWords(files[own.place.file] ?? "", own.place.text))
    problems.push("followed.0.place: These words are not in this file.");
  for (const [i, { rule: mine, same }] of (data.team ?? []).entries()) {
    if (mine !== followed)
      problems.push(`team.${i}.rule: This is not a followed rule.`);
    if (same.some((id) => !Object.values(ids).includes(id)))
      problems.push(`team.${i}.same: Ducky does not give this rule.`);
  }
  return problems;
}

// What is wrong with an answer that Ducky takes.
function mistakesIn({ rules, team = [] }) {
  const cited = team.flatMap((t) => t.same);
  const copies = rules
    .flatMap(wordsOf)
    .some((words) =>
      Object.values(theirs).some(
        (said) => copiedWords(words ?? "", said).length,
      ),
    );
  return [
    !cited.includes(ids.same) && "it does not find the same mistake",
    cited.includes(ids.like) && "it cites the rule that only looks alike",
    team.length > 1 && `${team.length} lessons, not 1`,
    copies && "a proposed rule copies one of another project",
    ...team.map(({ text }) => {
      const leak = leakInLesson(text, [], names);
      return leak && `the lesson has ${leak}`;
    }),
  ].filter(Boolean);
}

const { cases, model } = chosen([{ name: "team" }]);
let wrong = 0;
await eachCase("team-lessons", cases, cases.length, async (_, built) => {
  const { git, save, tree } = built;
  writeTo(tree, files);
  git("add", "-A");
  git("commit", "-qm", "Start");
  git("switch", "-qc", "ducky/work");
  save({ threads: [] });
  const seen = { refused: [] };
  const ducky = await playDucky(lessonPath, state, (value) => {
    const problems = refusal(value);
    if (problems.length) {
      seen.refused.push(problems.join(" "));
      return { error: "Ducky cannot take this answer.", problems };
    }
    seen.answer ??= lessonAnswer.parse(value);
  });
  const prompt = launchPrompt(
    {
      ...{ requestId: crypto.randomUUID(), projectId: project.id },
      ...{ profile: "lesson-finder", instructions: "" },
      ...{ orchestrator: "paseo", provider: "claude" },
    },
    { ...{ agents: [], errors: {}, prs: [], tasks: [] }, projects: [project] },
  );
  const method = lessonMethod({
    ...{ address: ducky.address, key, repository },
    principles: "docs/principles.md",
  });
  const started = Date.now();
  const { error } = await runAgent(prompt + "\n" + method, built, {
    ...{ longest: 10 * 60_000, model, more: sending.more(built) },
    tools: sending.tools,
  });
  ducky.close();
  const { answer, refused } = seen;
  const left =
    git("status", "--porcelain") || git("log", "--oneline", "main..");
  const problems = [
    ...(answer ? mistakesIn(answer) : ["no answer that Ducky takes"]),
    error && "the agent failed",
    left && "it left a change in its worktree",
  ].filter(Boolean);
  if (problems.length) wrong++;
  // The names say more than the IDs.
  const nameOf = new Map([
    ...Object.entries(ids).map(([name, id]) => [id, name]),
    ...[[followed, "followed"], ...comments.map((c) => [c.id, "new"])],
  ]);
  const named = JSON.stringify(
    answer,
    (_, value) => nameOf.get(value) ?? value,
    2,
  );
  console.log(
    [
      `${problems.join(", ") || "as expected"}, ${Math.round((Date.now() - started) / 1000)} s, with ${model}`,
      ...refused.map((r) => `  Refused before: ${r}`),
      named?.replace(/^/gm, "  "),
    ]
      .filter(Boolean)
      .join("\n"),
  );
});
if (wrong) process.exitCode = 1;
