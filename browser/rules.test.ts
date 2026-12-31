import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// What needs the owner and where a task is are decided in `shared/state/`, which the page
// and the service share. This finds a copy of a known rule, and not every new one.

const root = fileURLToPath(new URL("..", import.meta.url));

// The rules that only `shared/state/` declares.
const rules = [
  ...["queue", "splitQueue", "needs", "isUnsure", "waitsSince", "waitOf"],
  ...["taskState", "taskNote", "blockers", "busyTasks", "urgentRuns"],
  ...["stageOf", "restOf", "pathOf", "stepOf", "nowOfStep", "upNext"],
  ...["roadmapNeed", "splitNeed", "lessonNeed", "compassNeed"],
  ...["lanesOf", "detailOf", "designSteps"],
  ...["pageOf", "projectView", "overviewOf"],
];

// What such a rule is made of.
const parts = [
  ...["needsOwner", "needsReview", "needsLook", "asksOwner", "needsDecision"],
  ...["prReasons", "prNeeds", "waitingForTool", "waitingForComputer"],
  ...["askingBlock", "toTryOf", "finalAnswer", "redOf", "repairOf"],
  ...["handlesConflicts", "mergeRefusal", "describeCompletion"],
  ...["progressOf", "runLabel", "designLabel"],
];

// The files that may use such a part, and what for.
const allowed: Record<string, { why: string; uses: string[] }> = {
  "browser/App.tsx": {
    why: "Which dialog opens for a lesson, and whether a branch still has one.",
    uses: ["needsDecision", "redOf"],
  },
  "browser/components/BranchHealth.tsx": {
    why: "The details of a broken branch and of its repair.",
    uses: ["redOf", "repairOf"],
  },
  "browser/components/DesignReview.tsx": {
    why: "The label at the top of a design.",
    uses: ["designLabel"],
  },
  "browser/components/FinalChecks.tsx": {
    why: "The text of a final check and its fields.",
    uses: ["finalAnswer", "toTryOf"],
  },
  "browser/components/Merge.tsx": {
    why: "Whether the button that merges shows, and what it warns about.",
    uses: ["mergeRefusal", "redOf", "repairOf"],
  },
  "browser/components/NewAgent.tsx": {
    why: "The failure that the form of a repair shows.",
    uses: ["redOf"],
  },
  "browser/components/PlanStep.tsx": {
    why: "The buttons of a step that stands still.",
    uses: ["needsOwner"],
  },
  "browser/components/Progress.tsx": {
    why: "The mark of an agent, and the button that changes it.",
    uses: ["progressOf"],
  },
  "browser/components/ResultCard.tsx": {
    why: "Which field of a result is open.",
    uses: ["describeCompletion"],
  },
  "browser/components/RunCard.tsx": {
    why: "Which card a workflow has, and its buttons.",
    uses: ["askingBlock", "finalAnswer", "mergeRefusal", "progressOf"],
  },
  "browser/components/SplitCard.tsx": {
    why: "How many parts of a split are done, in words.",
    uses: ["progressOf"],
  },
  "browser/components/TaskCard.tsx": {
    why: "Whether the card of a pull request offers to merge it.",
    uses: ["mergeRefusal"],
  },
  "browser/components/TaskWorkflow.tsx": {
    why: "The detail of a workflow and the buttons that end it.",
    uses: ["finalAnswer", "needsLook", "progressOf", "runLabel", "toTryOf"],
  },
  "browser/lib/drafts.ts": {
    why: "Which question a text of the owner answers.",
    uses: ["askingBlock", "finalAnswer"],
  },
  "browser/lib/health.ts": {
    why: "The words about a broken branch in a form.",
    uses: ["redOf", "repairOf"],
  },
  "browser/lib/snapshots.ts": {
    why: "Which lessons have a dialog.",
    uses: ["needsDecision"],
  },
  "browser/pages/Attention.tsx": {
    why: "Whether the card of a workflow has a row of buttons.",
    uses: ["needsLook"],
  },
  "browser/panels/ConfirmFinished.tsx": {
    why: "What the question about an agent says.",
    uses: ["progressOf"],
  },
  "browser/panels/Details.tsx": {
    why: "The reasons at the top of a pull request.",
    uses: ["handlesConflicts", "prReasons"],
  },
  "browser/panels/Lesson.tsx": {
    why: "Whether there is still something to decide.",
    uses: ["needsDecision"],
  },
  "browser/panels/SilentComputer.tsx": {
    why: "The computer that the dialog is about.",
    uses: ["waitingForComputer"],
  },
};

// The files that look at the kind of a state, to choose a text, a button or a field. A new
// one belongs in `shared/state/` when it says what needs the owner or where a task is.
const looking = `
  App.tsx
  components/BranchHealth.tsx components/BugTestResult.tsx components/BugTests.tsx
  components/Compass.tsx components/CompassTest.tsx components/DesignReview.tsx
  components/DesignSteps.tsx components/FinalChecks.tsx components/Garden.tsx
  components/GardenCleanup.tsx components/Improvements.tsx components/Learning.tsx
  components/Lesson.tsx components/LocalFindings.tsx components/Opinion.tsx
  components/PlanStep.tsx components/Plans.tsx components/ProjectChat.tsx
  components/ResultCard.tsx components/Roadmap.tsx components/RunCard.tsx
  components/SplitCard.tsx components/SplitEditor.tsx components/SplitRows.tsx
  components/Talk.tsx components/TaskAgents.tsx components/TaskCard.tsx
  components/TaskPlans.tsx components/TaskWorkflow.tsx components/useBugTests.ts
  lib/chats.ts lib/click-kinds.ts lib/effects.ts lib/health.ts lib/workflowLines.ts
  lib/workflows.ts
  panels/Chat.tsx panels/ConfirmRoadmap.tsx panels/ConfirmSplit.tsx panels/EditRoadmap.tsx
  panels/Garden.tsx panels/Idea.tsx panels/RenameRoadmap.tsx
`
  .trim()
  .split(/\s+/)
  .map((file) => "browser/" + file);

const withoutComments = (text: string) =>
  text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");

// A local variable that only holds a result is not at column 0.
const declared = new RegExp(
  `^(?:export )?(?:default )?(?:async )?(?:const|let|function\\*?|class) (${rules.join("|")})\\b`,
  "gm",
);

const imported =
  /(?:import|export)\s+(?:type\s+)?\{([^}]*)\}\s*from\s*"([^"]*)"/g;

// Compared, switched on, or looked up in a list.
const kinds =
  /\b\w*[sS]tate\??\.kind\s*[!=]==|\bswitch \([^)]*[sS]tate\??\.kind|\.includes\([^)]*[sS]tate\??\.kind/;

const outside =
  /(?:from|import)\s*\(?\s*"((?:\.\.\/)+(?:browser|server)\/[^"]*|react(?:-dom)?(?:\/[^"]*)?)"/g;

const page = /\b(?:window|document|location|localStorage)\b/g;

// What a file does that only `shared/state/` may do, or the other way round.
function found(file: string, source: string) {
  const text = withoutComments(source);
  if (file.startsWith("shared/state/"))
    return {
      declares: [],
      uses: [],
      looks: false,
      takes: [...text.matchAll(outside)].map(([, from]) => from),
      says: [...new Set(text.match(page) ?? [])],
    };
  const uses = [...text.matchAll(imported)]
    .filter(([, , from]) => /^(\.\.\/)+shared\//.test(from))
    .flatMap(([, names]) => names.split(","))
    .map((name) => name.trim().split(/\s+as\s+/)[0])
    .filter((name) => parts.includes(name));
  return {
    declares: [...text.matchAll(declared)].map(([, name]) => name),
    uses: [...new Set(uses)].sort(),
    looks: kinds.test(text),
    takes: [],
    says: [],
  };
}

function problems(file: string, source: string) {
  const { declares, looks, says, takes, uses } = found(file, source);
  return [
    ...declares.map((name) => `${file} declares ${name}`),
    ...uses
      .filter((name) => !allowed[file]?.uses.includes(name))
      .map((name) => `${file} uses ${name}`),
    ...(looks && !looking.includes(file)
      ? [`${file} looks at the kind of a state`]
      : []),
    ...takes.map((from) => `${file} takes from ${from}`),
    ...says.map((word) => `${file} says ${word}`),
  ];
}

const files = (folder: string) =>
  readdirSync(join(root, folder), { recursive: true, encoding: "utf8" })
    .map((file) => folder + "/" + file)
    .filter(
      (file) =>
        /\.tsx?$/.test(file) &&
        !/\.(test|fixture)\.tsx?$|^browser\/demo\//.test(file),
    );

const read = (file: string) => readFileSync(join(root, file), "utf8");

test("Only shared/state decides what needs the owner and where a task is", () => {
  assert.deepEqual(
    ["browser", "shared/state"]
      .flatMap(files)
      .flatMap((file) => problems(file, read(file))),
    [],
    "Put the rule in shared/state/, so that the service gives the same answer. If the file only shows something, add it to the list with its reason.",
  );
});

test("Every exception is still needed", () => {
  for (const [file, { uses }] of Object.entries(allowed))
    assert.deepEqual(found(file, read(file)).uses, uses, file);
  for (const file of looking)
    assert(found(file, read(file)).looks, file + " is not needed any more");
});

test("The search finds each kind of problem", () => {
  const file = "browser/components/Invented.tsx";
  const none = (text: string) => assert.deepEqual(problems(file, text), []);

  for (const text of [
    "const queue = [];",
    "export const queue = [];",
    "export function queue() {}",
    "export default function queue() {}",
    "export async function queue() {}",
    "let queue;",
    "class queue {}",
  ])
    assert.deepEqual(problems(file, text), [`${file} declares queue`], text);
  none("function Card() {\n  const queue = state.queue;\n}");
  none("export const queueLength = 2;");

  for (const text of [
    'import { needsOwner } from "../../shared/attention.ts";',
    'import {\n  type Agent,\n  needsOwner as asks,\n} from "../../shared/attention.ts";',
    'export { needsOwner } from "../../shared/attention.ts";',
  ])
    assert.deepEqual(problems(file, text), [`${file} uses needsOwner`], text);
  none('import { needsOwner } from "./words.ts";');
  none('// import { needsOwner } from "../../shared/attention.ts";');

  for (const text of [
    'if (state.kind === "ready") go();',
    'if (run?.state?.kind !== "ready") go();',
    "switch (run.state.kind) {}",
    '["ready", "held"].includes(design.state.kind)',
  ])
    assert.deepEqual(
      problems(file, text),
      [`${file} looks at the kind of a state`],
      text,
    );
  none("<Body key={state.kind} />");

  const rule = "shared/state/invented.ts";
  for (const from of [
    ...["../../browser/lib/clicks.ts", "../../server/context.ts"],
    ...["react", "react-dom/client"],
  ])
    assert.deepEqual(problems(rule, `import { x } from "${from}";`), [
      `${rule} takes from ${from}`,
    ]);
  assert.deepEqual(problems(rule, "const at = location.hash;"), [
    `${rule} says location`,
  ]);
  assert.deepEqual(problems(rule, "// The window\nconst a = 1;"), []);
});
