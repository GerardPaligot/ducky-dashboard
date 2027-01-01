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
  ...["stageOf", "restOf", "pathOf", "stepOf", "stepNow", "nowOfStep"],
  "stepLabel",
  ...["upNext"],
  ...["roadmapNeed", "splitNeed", "lessonNeed", "compassNeed"],
  ...["lanesOf", "detailOf", "designSteps"],
  ...["pageOf", "projectView", "overviewOf"],
];

// What such a rule is made of.
const parts = [
  ...["needsOwner", "needsReview", "needsLook", "asksOwner", "needsDecision"],
  ...["prReasons", "prNeeds", "waitingForTool", "waitingForComputer"],
  ...[
    "answerable",
    "askingBlock",
    "toTryOf",
    "finalAnswer",
    "redOf",
    "repairOf",
  ],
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
  "browser/components/LaunchNotes.tsx": {
    why: "The failure that the form of a repair shows.",
    uses: ["redOf"],
  },
  "browser/components/Merge.tsx": {
    why: "Whether the button that merges shows, and what it warns about.",
    uses: ["mergeRefusal", "redOf", "repairOf"],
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
    uses: ["answerable", "finalAnswer", "mergeRefusal", "progressOf"],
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
    uses: ["finalAnswer", "needsLook", "runLabel", "toTryOf"],
  },
  "browser/lib/drafts.ts": {
    why: "Which question a text of the owner answers.",
    uses: ["answerable", "finalAnswer"],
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

// How many times a file looks at a state, or at the status of an agent or whether it is read,
// to choose a text, a button or a field. One more belongs in `shared/state/` when it says what
// needs the owner or where a task is, so it changes a number here.
const looking: Record<string, number> = Object.fromEntries(
  `
  App.tsx 2
  components/Accounts.tsx 2
  components/Answer.tsx 1
  components/BranchHealth.tsx 3
  components/BugTestResult.tsx 5
  components/BugTests.tsx 3
  components/Changes.tsx 1
  components/CompassTest.tsx 5
  components/Compass.tsx 11
  components/DesignReview.tsx 17
  components/DesignSteps.tsx 1
  components/Discuss.tsx 1
  components/EarlyPull.tsx 1
  components/ExistingAgent.tsx 1
  components/FinalChecks.tsx 1
  components/GardenCleanup.tsx 4
  components/Garden.tsx 2
  components/Improvements.tsx 1
  components/Learning.tsx 3
  components/Lesson.tsx 2
  components/LocalFindings.tsx 1
  components/NewAgent.tsx 1
  components/Opinion.tsx 11
  components/Outside.tsx 1
  components/PlanNotes.tsx 1
  components/PlanStep.tsx 3
  components/Plans.tsx 11
  components/Progress.tsx 1
  components/ProjectChat.tsx 3
  components/ProviderField.tsx 1
  components/Publish.tsx 1
  components/ResultCard.tsx 12
  components/Roadmap.tsx 16
  components/RunCard.tsx 4
  components/ServiceChoices.tsx 1
  components/SplitCard.tsx 10
  components/SplitEditor.tsx 2
  components/SplitRows.tsx 3
  components/Talk.tsx 2
  components/TaskAgents.tsx 1
  components/TaskCard.tsx 5
  components/TaskEnd.tsx 2
  components/TaskLines.tsx 3
  components/TaskPlans.tsx 9
  components/TaskWorkflow.tsx 7
  components/ToAssistant.tsx 1
  components/TryIt.tsx 1
  components/ui.tsx 1
  components/useBugTests.ts 1
  components/Version.tsx 1
  components/WorktreeRow.tsx 1
  lib/chats.ts 7
  lib/click-kinds.ts 3
  lib/connection.ts 1
  lib/effects.ts 6
  lib/forms.ts 1
  lib/health.ts 3
  lib/launch.ts 2
  lib/services.ts 2
  lib/task.ts 1
  lib/update.ts 1
  lib/workflowLines.ts 1
  lib/workflows.ts 1
  pages/Overview.tsx 1
  pages/PullRequests.tsx 1
  panels/Chat.tsx 1
  panels/Compass.tsx 1
  panels/ConfirmMerge.tsx 1
  panels/ConfirmPublish.tsx 1
  panels/ConfirmRoadmap.tsx 2
  panels/ConfirmSplit.tsx 3
  panels/ConfirmUpdate.tsx 1
  panels/Details.tsx 1
  panels/EditRoadmap.tsx 1
  panels/Garden.tsx 5
  panels/RenameRoadmap.tsx 2
`
    .trim()
    .split("\n")
    .map((line) => line.trim().split(" "))
    .map(([file, times]) => ["browser/" + file, Number(times)]),
);

const withoutComments = (text: string) =>
  text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");

// A local variable that only holds a result is not at column 0.
const declared = new RegExp(
  `^(?:export )?(?:default )?(?:async )?(?:const|let|function\\*?|class) (${rules.join("|")})\\b`,
  "gm",
);

const imported =
  /(?:import|export)\s+(?:type\s+)?\{([^}]*)\}\s*from\s*"([^"]*)"/g;

const looks = [
  // Compared, switched on, or looked up in a list.
  /\b\w*[sS]tate\??\.kind\s*[!=]==|\bswitch \([^)]*[sS]tate\??\.kind|\.includes\([^)]*[sS]tate\??\.kind/g,
  /\.status\s*[!=]==|\bswitch \([^)]*\.status\b|\.includes\([^)]*\.status\b|\.unread\b/g,
  // Taken out of its object first.
  /\{[^{}]*\bkind\b[^{}]*\}\s*=\s*[\w.?!]*[sS]tate\b/g,
  /\{[^{}()=]*\b(?:status|unread)\b[^{}()=]*\}(?:\s*:\s*[^()=]+)?\s*(?:\)\s*=>|=(?!=))/g,
];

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
      looks: 0,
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
    looks: looks.flatMap((look) => [...text.matchAll(look)]).length,
    takes: [],
    says: [],
  };
}

function problems(file: string, source: string) {
  const { declares, looks, says, takes, uses } = found(file, source);
  const known = looking[file] ?? 0;
  return [
    ...declares.map((name) => `${file} declares ${name}`),
    ...uses
      .filter((name) => !allowed[file]?.uses.includes(name))
      .map((name) => `${file} uses ${name}`),
    ...(looks === known
      ? []
      : [`${file} looks at a state ${looks} times, not ${known}`]),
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
    "Put the rule in shared/state/, so that the service gives the same answer. If the file only shows something, add it to the list with its reason, or correct its number.",
  );
});

test("Every exception is still needed", () => {
  for (const [file, { uses }] of Object.entries(allowed))
    assert.deepEqual(found(file, read(file)).uses, uses, file);
  for (const file of Object.keys(looking))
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
    'const { kind } = run.state;\nif (kind === "ready") go();',
    'const asks = (a: Agent) => a.status === "waiting";',
    'const asks = (a: Agent) => ["waiting"].includes(a.status);',
    "const asks = (a: Agent) => a.unread;",
    'const asks = ({ status }: Agent) => status === "waiting";',
    "const { unread } = agent;",
  ])
    assert.deepEqual(
      problems(file, text),
      [`${file} looks at a state 1 times, not 0`],
      text,
    );
  none("<Body key={state.kind} />");
  none("<Status tone={agent.status} />");
  // A file of the list cannot decide one thing more.
  const [known, times] = Object.entries(looking)[0];
  const more = read(known) + '\nconst asks = run.state.kind === "waiting";';
  assert.deepEqual(problems(known, more), [
    `${known} looks at a state ${times + 1} times, not ${times}`,
  ]);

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
