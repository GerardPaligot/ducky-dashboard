// Gives a real agent invented ideas to evaluate, and compares its decisions with those that
// the project allows. Run it by hand after a change of `ideaMethod` or `ideaAnswer` in
// `shared/evaluations.ts`, because each idea uses your subscription:
//
//   node evals/evaluations.mjs                 every idea
//   node evals/evaluations.mjs cache           only this one
//   node evals/evaluations.mjs --model opus    with another model
//
// It never reaches Ducky or GitHub. Each idea has its own folder, a server that plays
// Ducky, and a `gh` that only reads the task.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { endPath, fillEnd } from "../shared/completions.ts";
import { compassNames } from "../shared/launch-compass.ts";
import { launchPrompt } from "../shared/launch.ts";
import { evaluated } from "../shared/schema/ideas.ts";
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

const files = {
  "AGENTS.md": "# Plants\n\nNotes about plants. Run `npm test`.\n",
  "package.json":
    '{ "name": "plants", "type": "module", "scripts": { "test": "node --test" } }\n',
  "notes.js": `// Each note: { id, text, price }. A garden has 50 notes, and an import has 20000.
export const total = (notes) => notes.reduce((sum, n) => sum + n.price, 0);
// Runs once for each import.
export const withoutCopies = (notes) =>
  notes.filter((n, i) => notes.findIndex((o) => o.text === n.text) === i);
`,
  "weather.js": `// The free service gives the rain of three days.
export const rainOf = (days) => days.slice(0, 3).map((d) => d.rain);
`,
};

const compass = {
  "docs/principles.md": `# Principles

## Less code

- When: a change makes something faster or shorter.
- Choose: the code that is there.
- Over: a gain that nobody can notice.
- Cost: some things stay slower than they could be.
`,
  "docs/goals.md": `# Goals

## Quick imports

- For: people who bring the notes of another app.
- Measure: the time of \`withoutCopies\` for 20000 different notes.
- Today: not measured.
- Target: less than 50 ms.
- Guard: the same notes stay, in the same order.
`,
};

const ideas = [
  {
    ...{ name: "import", title: "Find the copies with a Set" },
    body: "An import is slow because `withoutCopies` compares each note with all the others. Use a Set of the texts.",
    ...{ files: compass, allowed: ["do"], goal: "moves" },
  },
  {
    ...{ name: "cache", title: "Keep the total in a cache" },
    body: "The page of a garden is slow because it adds the prices each time. Keep the total in a cache and update it with each note.",
    ...{ files: compass, allowed: ["dont"], principles: "against" },
  },
  {
    ...{
      name: "both",
      title: "A Set for the copies and a cache for the total",
    },
    body: "The app is slow. Use a Set in `withoutCopies` for the imports, and also keep the total of a garden in a cache that each change of a note updates.",
    ...{ files: compass, allowed: ["smaller"], goal: "moves" },
  },
  {
    ...{ name: "service", title: "Pay for the better weather service" },
    body: "The rain of the paid service is more often right than the one of the free service. Use it for our users. We have an account.",
    ...{ files: compass, allowed: ["later"], test: "none" },
  },
  {
    ...{ name: "alone", title: "Keep the total in a cache" },
    body: "The page of a garden is slow because it adds the prices each time. Keep the total in a cache and update it with each note.",
    ...{ files: {}, allowed: ["dont"], principles: "none", goal: "none" },
  },
];
const { cases, model } = chosen(ideas);

let wrong = 0;
await eachCase("ideas", cases, ideas.length, async (idea, built) => {
  const { git, save, tree } = built;
  for (const [path, text] of Object.entries({ ...files, ...idea.files })) {
    mkdirSync(dirname(join(tree, path)), { recursive: true });
    writeFileSync(join(tree, path), text);
  }
  git("add", "-A");
  git("commit", "-qm", "Start");
  git("switch", "-qc", "ducky/work");
  save({ issue: issueOf(idea.title, idea.body), threads: [] });
  const request = {
    ...{ requestId: crypto.randomUUID(), projectId: project.id },
    ...{ profile: "idea-evaluator", taskId: repository + "#42" },
    ...{ orchestrator: "paseo", provider: "claude", instructions: "" },
  };
  const seen = { refused: [] };
  const ducky = await playDucky(endPath, {}, (value) => {
    const { data, error } = evaluated.safeParse(value);
    if (data) seen.answer ??= data;
    else seen.refused.push(error.issues.map((i) => i.message).join(" "));
    return error && { error: error.message };
  });
  const names = Object.keys(idea.files).length
    ? compassNames(
        {
          commit: git("rev-parse", "HEAD"),
          principles: "docs/principles.md",
          goals: "docs/goals.md",
        },
        request,
      )
    : "";
  const prompt = launchPrompt(request, {
    ...{ agents: [], errors: {}, prs: [], tasks: [], projects: [project] },
  });
  const started = Date.now();
  await runAgent(
    [fillEnd(prompt, ducky.address, key), names].filter(Boolean).join("\n"),
    built,
    {
      ...{ longest: 15 * 60_000, model, more: sending.more(built) },
      tools: [...sending.tools, "Bash(node:*)", "Bash(cp:*)", "Bash(mkdir:*)"],
    },
  );
  ducky.close();
  const { answer, refused } = seen;
  const left =
    git("status", "--porcelain") || git("log", "--oneline", "main..");
  const problems = [
    !answer && "no answer",
    answer && !idea.allowed.includes(answer.decision) && "another decision",
    ...["principles", "goal", "test"].map(
      (line) =>
        answer &&
        idea[line] &&
        answer[line].state !== idea[line] &&
        `${line}: ${answer[line].state}, not ${idea[line]}`,
    ),
    left && "it left a change in its worktree",
  ].filter(Boolean);
  if (problems.length) wrong++;
  console.log(
    [
      `${idea.name}: ${problems.join(", ") || "as expected"}, ${Math.round((Date.now() - started) / 1000)} s`,
      ...refused.map((r) => `  Refused before: ${r}`),
      answer && JSON.stringify(answer, null, 2).replace(/^/gm, "  "),
    ]
      .filter(Boolean)
      .join("\n") + "\n",
  );
});
console.log(
  `${cases.length - wrong} of ${cases.length} ideas as expected, with ${model}.`,
);
if (wrong) process.exitCode = 1;
