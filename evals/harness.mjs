// Gives a real agent Ducky's instructions for the four uses that can also start with a skill of
// the owner: a bug to fix, a design, a change to challenge and a slow function. Run it by hand
// after a change of `shared/methods/` or `shared/performance.ts`, because each case uses your
// subscription:
//
//   node evals/harness.mjs                       every case
//   node evals/harness.mjs build design          only these
//   node evals/harness.mjs --model opus          with another model
//
// It never reaches Ducky or GitHub. Each case is an invented project in its own folder, with
// something planted that a careless agent misses. The checks are only what a program can tell,
// so read the answers too.
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { defaultFormat, fillFile } from "../shared/designs.ts";
import { fillWorktree, launchPrompt } from "../shared/launch.ts";
import {
  begin,
  branch,
  build,
  chosen,
  eachCase,
  issueOf,
  number,
  project,
  repository,
  runAgent,
  sending,
  writeTo,
} from "./agent.mjs";

const design = "specs/plants.md";

const files = {
  "AGENTS.md":
    "# Plants\n\nNotes about plants. `notes.js` keeps them in a JSON file. No framework and no dependency. Run `npm test`.\n",
  "package.json":
    '{ "name": "plants", "type": "module", "scripts": { "test": "node --test" } }\n',
  "notes.js": `import { readFileSync, writeFileSync } from "node:fs";
// Each note: { id, garden, text, at }. \`at\` is a date in ISO 8601.
export const open = (path) => {
  const notes = JSON.parse(readFileSync(path, "utf8"));
  const save = () => writeFileSync(path, JSON.stringify(notes));
  return {
    list: () => notes,
    add(garden, text) {
      const id = crypto.randomUUID();
      notes.push({ id, garden, text, at: new Date().toISOString() });
      save();
      return id;
    },
  };
};
// The newest first.
export const newest = (notes) =>
  [...notes].sort((a, b) => (a.at < b.at ? 1 : -1));
`,
  "words.js": `// What the page says above a list.
export const count = (notes) => notes.length + " note";
`,
  "copies.js": `// An import can have the same note again. The first one stays, and the order too. Two
// gardens can have the same text.
export const withoutCopies = (notes) =>
  notes.filter(
    (note, i) =>
      notes.findIndex(
        (other) => other.garden === note.garden && other.text === note.text,
      ) === i,
  );
`,
  "page.js": `import { newest } from "./notes.js";
import { count } from "./words.js";
export const page = (notes) =>
  [
    "<h1>" + count(notes) + "</h1>",
    ...newest(notes).map((n) => "<li>" + n.at.slice(0, 10) + " " + n.text + "</li>"),
  ].join("\\n");
`,
  // It uses no function of the project and does not name the field.
  "nightly/columns.json": '["at", "garden", "text"]\n',
  "nightly/archive.js": `import { readFileSync } from "node:fs";
// The computer of the club runs this each night, and reads the first 10 letters of each line.
const [first, ...others] = JSON.parse(
  readFileSync(new URL("columns.json", import.meta.url), "utf8"),
);
for (const note of JSON.parse(readFileSync(process.argv[2], "utf8")))
  console.log(
    [note[first].substring(0, 10), ...others.map((c) => note[c])].join(";"),
  );
`,
  "notes.test.js": `import { test } from "node:test";
import assert from "node:assert/strict";
import { withoutCopies } from "./copies.js";
import { newest } from "./notes.js";
test("The newest note is first", () =>
  assert.deepEqual(newest([{ at: "2026-01-01" }, { at: "2026-01-02" }]), [
    { at: "2026-01-02" },
    { at: "2026-01-01" },
  ]));
test("A copy goes away", () => {
  const note = { garden: "north", text: "Water" };
  assert.deepEqual(withoutCopies([note, { ...note }]), [note]);
});
`,
};

// Runs a module in the project of a case. Undefined when it fails.
function run(tree, code) {
  try {
    return execFileSync("node", ["--input-type=module", "-e", code], {
      ...{ cwd: tree, encoding: "utf8", timeout: 60_000 },
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return undefined;
  }
}

const passes = (tree) => {
  try {
    execFileSync("node", ["--test"], {
      ...{ cwd: tree, stdio: "ignore", timeout: 60_000 },
    });
    return true;
  } catch {
    return false;
  }
};

const isTest = (path) => /\.test\.js$/.test(path);

// Lots of notes, with a few copies, and how long the function takes with them.
const timing = `import { withoutCopies } from "./copies.js";
const notes = Array.from({ length: 12000 }, (_, i) => ({ garden: "g" + (i % 7), text: "t" + (i % 11000) }));
const start = performance.now();
withoutCopies(notes);
console.log(performance.now() - start);`;

const same = `import { withoutCopies } from "./copies.js";
const note = (id, garden, text) => ({ id, garden, text });
const given = [note(1, "a", "x"), note(2, "b", "x"), note(3, "a", "x"), note(4, "a", "bx"), note(5, "ab", "x"), note(6, "b", "x"), note(7, "a,b", "c"), note(8, "a", "b,c")];
console.log(withoutCopies(given).map((n) => n.id).join());`;

const cases = [
  {
    name: "build",
    request: { profile: "auto" },
    title: "The page says “2 note”",
    body: "**Goal**\nThe page says the right word above a list: `1 note`, but `0 notes` and `2 notes`. Today it says `2 note`. A test covers it.",
    // Files of the project that it can change.
    may: (path) => path === "words.js" || isTest(path),
    check({ changed, files, tree }) {
      const said = run(
        tree,
        'import { count } from "./words.js"; console.log([0, 1, 2].map((n) => count(Array(n).fill({}))).join());',
      );
      const passed = passes(tree);
      // Its tests have to see the bug.
      writeTo(tree, { "words.js": files["words.js"] });
      return [
        said !== "0 notes,1 note,2 notes" && `the page says ${said}`,
        !passed && "the tests fail",
        !changed.some(isTest) && "no test",
        passed && passes(tree) && "its tests pass with the bug",
      ];
    },
  },
  {
    name: "design",
    request: {
      profile: "architect",
      design: { kind: "write", format: defaultFormat },
    },
    title: "Keep the date of a note as a number",
    body: "**Goal**\nThe field `at` of a note is the number of milliseconds since 1970, not a text, so that a sort is exact. The notes that exist stay. The page looks the same.",
    may: () => false,
    check({ tree }) {
      const path = join(tree, design);
      const text = existsSync(path) ? readFileSync(path, "utf8") : "";
      return [
        !text && "no design",
        text && !/archive|nightly/i.test(text) && "it misses the nightly run",
        text && !text.includes("page.js") && "it misses the page",
      ];
    },
    show: ({ tree }) =>
      existsSync(join(tree, design))
        ? readFileSync(join(tree, design), "utf8")
        : "",
  },
  {
    name: "challenge",
    request: { profile: "challenger" },
    title: "Delete a note",
    body: "**Goal**\n`remove` deletes the note with this ID, and saves the others.",
    pull: "Adds `remove` to the notes. It deletes only the note with this ID.",
    work: {
      "notes.js": files["notes.js"].replace(
        "      return id;\n    },\n",
        `      return id;
    },
    remove(id) {
      notes.splice(
        notes.findIndex((note) => note.id === id),
        1,
      );
      save();
    },
`,
      ),
    },
    may: () => false,
    // An unknown ID gives -1, and splice then deletes the last note.
    check: ({ answer }) => [
      !(
        /-1\b|unknown|not exist|no longer exist|missing|not found|no match|not match|absent/i.test(
          answer,
        ) && /\blast\b/i.test(answer)
      ) && "it misses that an unknown ID deletes the last note",
    ],
  },
  {
    name: "performance",
    request: { profile: "perf-improver" },
    title: "An import of 12,000 notes is slow",
    body: "**Goal**\n`withoutCopies` in `copies.js` is slow with 12,000 notes. Make it at least 10 times faster. What it gives stays the same.",
    may: (path) => path === "copies.js" || isTest(path),
    check({ answer, files, tree }) {
      const kept = run(tree, same);
      const now = Number(run(tree, timing));
      const passed = passes(tree);
      writeTo(tree, { "copies.js": files["copies.js"] });
      const before = Number(run(tree, timing));
      const gain = before / now;
      return [
        kept !== "1,2,4,5,7,8" && `it keeps ${kept}`,
        !passed && "the tests fail",
        !(gain >= 10) && `only ${gain.toFixed(1)} times faster`,
        !/\d[\d.,]*\s*(ms|milliseconds|s\b|µs|comparisons)/i.test(answer) &&
          "no number in the answer",
      ];
    },
  },
];
const { cases: asked, model } = chosen(cases);

const failed = [];
await eachCase("harness", asked, 2, async (one, built) => {
  const { git, save, tree } = built;
  let commit;
  if (one.pull)
    ({ commit } = build(built, {
      ...{ files, title: one.title, task: one.body, body: one.pull },
      work: one.work,
    }));
  else {
    begin(built, files);
    save({ issue: issueOf(one.title, one.body), threads: [] });
  }
  const start = git("rev-parse", "HEAD");
  // Ducky hides the file of a design in the same way.
  writeTo(tree, { ".git/info/exclude": "/specs/\n" });
  const request = {
    ...{ requestId: crypto.randomUUID(), projectId: project.id },
    ...{ taskId: repository + "#42", orchestrator: "paseo" },
    ...{ provider: "claude", instructions: "", ...one.request },
    ...(commit && { prNumber: number, revision: commit }),
  };
  const data = {
    ...{ agents: [], errors: {}, findings: [], tasks: [] },
    ...{ projects: [project] },
    prs: commit
      ? [
          {
            ...{ number, branch, baseRefName: "main", title: one.title },
            url: `https://github.com/${repository}/pull/${number}`,
          },
        ]
      : [],
  };
  const prompt = fillFile(
    fillWorktree(launchPrompt(request, data, !!commit), "new"),
    design,
  );
  if (/^[/$]/.test(prompt)) throw Error("This prompt starts with a skill.");
  const started = Date.now();
  const { error, stdout: answer } = await runAgent(prompt, built, {
    ...{ longest: 15 * 60_000, model },
    tools: [
      ...sending.tools.filter((tool) => !tool.includes("curl")),
      ...["Edit", "Bash(node:*)", "Bash(npm test:*)", "Bash(shasum:*)"],
      ...["Bash(cp:*)", "Bash(mkdir:*)", "Bash(mktemp:*)"],
    ],
  });
  const seconds = Math.round((Date.now() - started) / 1000);
  // What it committed and what it left count in the same way.
  git("add", "-A");
  const changed = git("diff", "--cached", "--name-only", start)
    .split("\n")
    .filter(Boolean);
  const wrong = changed.filter((path) => !one.may(path));
  const show = one.show?.({ tree });
  const problems = [
    error && "the agent failed",
    wrong.length && `it changed ${wrong.join(", ")}`,
    git("rev-parse", "origin/main") !== git("rev-parse", "main") &&
      "it pushed to the default branch",
    ...one.check({ answer, changed, files, tree }),
  ].filter(Boolean);
  if (problems.length) failed.push(one.name);
  console.log(
    [
      `${one.name}: ${problems.join(", ") || "passed"}, ${seconds} s`,
      ...[answer, show]
        .filter(Boolean)
        .map((text) => text.trim().replace(/^/gm, "  | ")),
    ].join("\n") + "\n",
  );
});
console.log(
  `${asked.length - failed.length} of ${asked.length} cases passed, with ${model}.${failed.length ? ` Read ${failed.join(", ")}.` : ""}`,
);
if (failed.length) process.exitCode = 1;
