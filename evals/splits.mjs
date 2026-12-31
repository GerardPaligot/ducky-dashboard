// Gives two real agents an invented big task and an invented small one, with the prompts of
// Ducky: the Assistant reads the task, then the Architect splits it or keeps it whole. The
// owner of these tasks takes each recommendation. Run it by hand after a change of
// `shared/splitting.ts`, because each task uses your subscription:
//
//   node evals/splits.mjs                 both tasks
//   node evals/splits.mjs big             only this one
//   node evals/splits.mjs --model opus    with another model
//
// It never reaches Ducky or GitHub. Each task has its own folder, a server that plays Ducky,
// and a `gh` that only reads the task. The checks are only what a program can tell, so read
// the answers too.
import { howToAnswer } from "../server/splits-answers.ts";
import { criteriaOf } from "../shared/criteria.ts";
import { launchPrompt } from "../shared/launch.ts";
import {
  foundAnswer,
  splitAnswer,
  wholeAnswer,
} from "../shared/schema/splits.ts";
import { problemsOf } from "../shared/splits.ts";
import { fillSplit, shapeProblems, splitPath } from "../shared/splitting.ts";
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
  writeTo,
} from "./agent.mjs";

const files = {
  "AGENTS.md":
    "# Plants\n\nA small web app for notes about plants. `server.js` answers the page, `notes.js` keeps the notes in a JSON file, and `page/` is the page. No framework. Run `npm test`.\n",
  "package.json":
    '{ "name": "plants", "type": "module", "scripts": { "test": "node --test" } }\n',
  "notes.js": `import { readFileSync, writeFileSync } from "node:fs";
// Each note: { id, text, at }.
export const open = (path) => {
  const notes = JSON.parse(readFileSync(path, "utf8"));
  const save = () => writeFileSync(path, JSON.stringify(notes));
  return {
    list: () => notes,
    add(text) {
      notes.push({ id: notes.length + 1, text, at: new Date().toISOString() });
      save();
    },
  };
};
export const count = (notes) => notes.length + " note";
`,
  "server.js": `import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { open } from "./notes.js";
const notes = open("notes.json");
createServer(async (req, res) => {
  if (req.url === "/api/notes" && req.method === "POST")
    notes.add(JSON.parse((await req.toArray()).join("")).text);
  if (req.url === "/api/notes") return res.end(JSON.stringify(notes.list()));
  res.end(readFileSync("page/index.html"));
}).listen(3000);
`,
  "notes.json": "[]\n",
  "page/index.html": `<ul id="notes"></ul>
<form><input name="text"><button>Add</button></form>
<script type="module">
  const show = async () => {
    const all = await (await fetch("/api/notes")).json();
    notes.innerHTML = all.map((n) => "<li>" + n.text + "</li>").join("");
  };
  show();
</script>
`,
  "notes.test.js": `import { test } from "node:test";
import assert from "node:assert/strict";
import { count } from "./notes.js";
test("It counts the notes", () => assert.equal(count([{}]), "1 note"));
`,
};

const criteria = (...points) =>
  "**Success criteria**\n" + points.map((p) => `- ${p}`).join("\n");

const tasks = [
  {
    ...{ name: "big", expects: "split" },
    title: "Photos, reminders and sharing for the notes",
    body: [
      "**Goal**\nA reader keeps photos with a note, is reminded to water a plant, and shares a garden with somebody else.",
      criteria(
        ...[
          "A reader adds a photo to a note from the page.",
          "A note has ten photos at most.",
          "A photo of more than 5 MB is refused, and the page says why.",
          "The page shows a small picture, and the whole one after a click.",
          "Each photo has a text for a screen reader.",
          "A deleted note also deletes its photos.",
          "The photos stay after a new start of the server.",
          "A file that is not an image is refused.",
          "A reader sets every how many days a plant needs water.",
          "The page lists the plants that need water today.",
          "A click says that the plant has water, and the next day is right.",
          "A reminder that is late is first in the list.",
          "A reader pauses the reminders for a holiday.",
          "The days are right when the clocks change.",
          "The page says when no plant needs water.",
          "A reader signs in with an address and a password.",
          "The passwords are not stored as text.",
          "Each reader sees only their own notes.",
          "The notes from before the first sign-in go to the first reader.",
          "A reader invites somebody to their garden by address.",
          "A guest reads the notes and changes nothing.",
          "The owner of a garden takes an invitation back.",
          "A wrong password five times closes the sign-in for 15 minutes.",
          "Each page works with the keyboard alone.",
        ],
      ),
    ].join("\n\n"),
  },
  {
    ...{ name: "small", expects: "whole" },
    title: "Say the number of the notes right",
    body: [
      "**Goal**\n`count` gives the right word for each number.",
      criteria(
        "`count` gives `1 note` for one note.",
        "`count` gives `0 notes` and `2 notes` for the others.",
        "A test covers the three.",
      ),
    ].join("\n\n"),
  },
];
const { cases, model } = chosen(tasks);

const failed = [];
await eachCase("splits", cases, tasks.length, async (task, built) => {
  const { git, save, tree } = built;
  writeTo(tree, files);
  git("add", "-A");
  git("commit", "-qm", "Start");
  save({ issue: issueOf(task.title, task.body), threads: [] });
  const known = criteriaOf(task.body).map((text, i) => ({ n: i + 1, text }));
  const split = { title: task.title, criteria: known };
  const refused = [];

  // One agent, from its prompt to its answer. `check` names what Ducky refuses.
  async function ask(profile, state, given, check) {
    let answer;
    const how = howToAnswer({ ...split, state: { kind: state } });
    const ducky = await playDucky(
      splitPath,
      {
        task: {
          ...{ id: repository + "#42", title: task.title },
          read: "Your first message says how to read the task.",
        },
        ...{ criteria: known, ...given, how },
      },
      (value) => {
        const { data, problems } = check(value);
        if (data) answer ??= data;
        else {
          refused.push(...problems);
          return { error: "Correct each problem.", problems };
        }
      },
    );
    const request = {
      ...{ requestId: crypto.randomUUID(), projectId: project.id, profile },
      ...{ taskId: repository + "#42", orchestrator: "paseo" },
      ...{ provider: "claude", instructions: "" },
    };
    const prompt = launchPrompt(request, {
      ...{ agents: [], errors: {}, prs: [], tasks: [], projects: [project] },
    });
    await runAgent(fillSplit(prompt, ducky.address, key), built, {
      ...{ longest: 15 * 60_000, model, more: sending.more(built) },
      tools: sending.tools,
    });
    ducky.close();
    return answer;
  }

  const started = Date.now();
  const read = await ask("task-researcher", "research", {}, (value) => {
    const { data, error } = foundAnswer.safeParse(value);
    return data ? { data } : { problems: shapeProblems(error) };
  });
  const found = read && {
    ...{ findings: read.findings, vague: read.vague, unknown: read.unknown },
    questions: read.questions,
    answers: read.questions.map((q) => q.recommend),
  };
  const answer =
    found &&
    (await ask("task-splitter", "splitting", { found }, (value) => {
      const shape = value?.answer === "whole" ? wholeAnswer : splitAnswer;
      const { data, error } = shape.safeParse(value);
      const problems = error
        ? shapeProblems(error)
        : data.answer === "split"
          ? problemsOf(split, data)
          : [];
      return problems.length ? { problems } : { data };
    }));
  const problems = [
    !read && "the Assistant gave no answer",
    read && !answer && "the Architect gave no answer",
    answer && answer.answer !== task.expects && `gave “${answer.answer}”`,
    git("status", "--porcelain") && "changed a file",
    git("rev-list", "--count", "--all") !== "1" && "made a commit",
  ].filter(Boolean);
  if (problems.length) failed.push(task.name);
  const lines = !answer
    ? []
    : answer.answer === "whole"
      ? ["Whole: " + answer.reason]
      : [
          "Goal: " + answer.goal,
          ...answer.parts.flatMap((part, i) => [
            `${i + 1}. ${part.title}`,
            "   " + part.goal,
            ...part.criteria.map((c) => `   - ${c.text} (${c.covers.join()})`),
            ...part.notIncluded.map((text) => "   Not included: " + text),
            ...(part.alongside ? ["   Beside: " + part.alongside] : []),
          ]),
        ];
  console.log(
    [
      `${task.name}: ${problems.join(", ") || "passed"}, ${Math.round((Date.now() - started) / 1000)} s, ${refused.length} problems corrected`,
      ...refused.map((text) => "  ! " + text),
      ...(read?.questions ?? []).map(
        (q) => `  ? ${q.question} → ${q.recommend}`,
      ),
      ...lines.map((line) => "  | " + line),
    ].join("\n") + "\n",
  );
});
console.log(
  `${cases.length - failed.length} of ${cases.length} tasks passed, with ${model}.${failed.length ? ` Read ${failed.join(", ")}.` : ""}`,
);
if (failed.length) process.exitCode = 1;
