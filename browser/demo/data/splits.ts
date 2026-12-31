import { workId } from "../../../services/none/index.ts";
import { agentName } from "../../../shared/names.ts";
import { type Agent } from "../../../shared/schema/agents.ts";
import { type Bot } from "../../../shared/schema/bots.ts";
import { type Assignment } from "../../../shared/schema/launch.ts";
import {
  type DuckyProject,
  type SourceProject,
} from "../../../shared/schema/projects.ts";
import {
  type ProposedPart,
  type ShownPart,
  type ShownSplit,
} from "../../../shared/schema/splits.ts";
import { type Task } from "../../../shared/schema/tasks.ts";
import { author, type Workflow } from "../../../shared/schema/workflows.ts";
import { withServices } from "../../../shared/services.ts";
import { afterOf, textOf } from "../../../shared/splits.ts";
import { toTask } from "../../../shared/written.ts";
import { ago } from "./basics.ts";
import { work } from "./folders.ts";

// A project with big tasks: one whose split waits for the owner, one with 2 of its 4 sub
// tasks done, and one with so many criteria that the form suggests to read it first.
const repository = "example/letters";

export const source: SourceProject = {
  orchestrators: ["paseo"],
  id: work + "/letters",
  name: "Letters",
  repository,
  workspaceCount: 1,
  workspaces: [{ id: "ws-30", name: "Main" }],
};

export const project: DuckyProject = withServices({
  id: "letters",
  sourceId: source.id,
  workspaceId: "ws-30",
  workspaceName: "Main",
  tasks: { tracker: "github" },
  name: "letters",
  repository,
});

const bot = (name: string, more: Partial<Bot>): Bot => ({
  id: crypto.randomUUID(),
  ...{ sourceId: source.id, name, picture: "bird", kind: "implementer" },
  settings: { orchestrator: "paseo", account: "claude", provider: "claude" },
  ...{ instructions: "", comments: false },
  ...more,
});

export const writer = bot("Writer", { picture: "duck" });
const proof = bot("Proofreader", { picture: "cat", kind: "reviewer" });
export const assistant = bot("Assistant", {
  ...{ picture: "shell", kind: "assistant" },
});
export const architect = bot("Formalizer", {
  ...{ picture: "rabbit", kind: "architect" },
});

export const bots = [writer, proof, assistant, architect];

export const workflow: Workflow = {
  ...{ sourceId: source.id, on: true, openPR: true },
  ...{ review: [proof.id], fix: author },
};

const none = { tasks: [], unchecked: 0 };

const task = (number: number, title: string, criteria: string[]): Task => ({
  id: repository + "#" + number,
  ...{ title, criteria, url: "", project: project.name },
  projects: [{ id: repository, name: project.name }],
  relations: { blockedBy: none, blocking: none },
});

const together = task(41, "Write one letter with several people", [
  "The writer of a letter invites a person by their address.",
  "An invited person reads the letter without an account.",
  "An invited person who has an account changes the letter.",
  "The writer takes an invitation back.",
  "The page shows who can read the letter.",
  "The page shows who can change the letter.",
  "Two people write in the same letter at the same time.",
  "Nobody loses a sentence when both change the same line.",
  "The page shows where the others write.",
  "Each person has their own color.",
  "The color is not the only sign of a person.",
  "A person without a network goes on with the letter.",
  "Their changes join the letter once the network is back.",
  "A person writes a note beside a sentence.",
  "Another person answers a note.",
  "The writer closes a note that is done.",
  "A closed note is still in the history of the letter.",
  "The page shows each earlier version of the letter.",
  "The writer brings an earlier version back.",
  "The page says who changed what in a version.",
  "A person gets one message a day about new notes.",
  "A person turns these messages off.",
  "The keyboard alone is enough for everything here.",
  "A letter with 50 pages opens in one second.",
]);

const post = task(42, "Send a letter by post", [
  "The writer enters an address with a street, a town and a country.",
  "The page says which part of an address is missing.",
  "The page remembers the last ten addresses.",
  "The writer sees each page as the printer makes it.",
  "A page that is too long goes on to the next one.",
  "The price is on the page before the writer pays.",
  "The price changes with the pages and the country.",
  "The writer pays with the account of the app.",
  "A payment that fails sends no letter.",
  "The page shows where the letter is.",
  "The writer stops a letter that is not printed yet.",
]);

const folders = task(43, "Keep the old letters in folders", [
  "The writer makes a folder and gives it a name.",
  "A letter goes into a folder with one click.",
  "A letter is in one folder at most.",
  "The search also finds the letters in a folder.",
  "The writer sorts the letters of a folder by their date.",
  "A folder that is deleted leaves its letters in the list.",
  "The writer shares a folder with another person.",
]);

const step = (key: string, { id, title }: Task, launchId?: string) => ({
  ...{ key, taskId: id, title, after: [], state: { kind: "waiting" as const } },
  ...{ since: ago(60), launchId: launchId ?? crypto.randomUUID() },
});

export const partOf = (
  proposed: ProposedPart,
  id: string = crypto.randomUUID(),
): ShownPart => ({
  ...{ ...proposed, key: "part-" + id.slice(0, 8), taskId: workId(id) },
  ...{ after: [], state: { kind: "waiting" }, since: ago(0) },
  ...{ launchId: crypto.randomUUID(), botId: writer.id },
});

export const splitFor = (
  task: Task,
  minutes: number,
  parts: ShownPart[],
  more: Pick<ShownSplit, "state"> & Partial<ShownSplit>,
): ShownSplit => ({
  id: crypto.randomUUID(),
  ...{ projectId: project.id, taskId: task.id, title: task.title, version: 1 },
  createdAt: ago(minutes),
  criteria: (task.criteria ?? []).map((text, i) => ({ n: i + 1, text })),
  build: { ...step("build", task), botId: writer.id },
  research: { ...step("research", task), botId: assistant.id },
  propose: { ...step("propose", task), botId: architect.id },
  parts: afterOf(parts),
  ...more,
});

const toApprove = splitFor(
  post,
  25,
  [
    partOf({
      title: "Ask for the address of a letter",
      goal: "A letter has an address that the post accepts.",
      criteria: [
        {
          text: "The form has a street, a town and a country.",
          covers: [1],
        },
        { text: "The form names each part that is missing.", covers: [2] },
        { text: "The form offers the last ten addresses.", covers: [3] },
      ],
      notIncluded: ["A list of all contacts."],
    }),
    partOf({
      title: "Show the printed pages",
      goal: "The writer sees what the printer makes before anybody pays.",
      criteria: [
        { text: "Each page looks as it does on paper.", covers: [4] },
        { text: "A long text goes on to the next page.", covers: [5] },
      ],
      notIncluded: [],
    }),
    partOf({
      title: "Say the price of a letter",
      goal: "The writer knows the price before they decide.",
      criteria: [
        { text: "The page shows the price of this letter.", covers: [6] },
        {
          text: "More pages and another country change the price.",
          covers: [7],
        },
      ],
      notIncluded: ["The payment."],
      alongside: "It changes only the price, and the pages stay as they are.",
    }),
    partOf({
      title: "Pay for a letter and follow it",
      goal: "A paid letter goes to the post, and the writer sees where it is.",
      criteria: [
        { text: "The account of the app pays the price.", covers: [8] },
        { text: "Nothing is sent when the payment fails.", covers: [9] },
        { text: "The page shows the last place of the letter.", covers: [10] },
        { text: "A letter that is not printed can be stopped.", covers: [11] },
      ],
      notIncluded: ["Money back for a printed letter."],
    }),
  ],
  {
    goal: "The writer sends a letter by post from the app, and always knows its price and its place.",
    found: {
      findings:
        "The app already makes a file with the pages of a letter, in app/print. Nothing knows an address or a price. The account of the app can pay, because app/account does it for the storage.",
      vague: ["It is not clear for how long a letter can be stopped."],
      unknown: ["Nobody measured how long a page with many images takes."],
      questions: [
        {
          question: "To which countries does the app send letters?",
          choices: ["Only to France", "To the whole European Union"],
          recommend: "To the whole European Union",
        },
      ],
      answers: ["To the whole European Union"],
    },
    state: { kind: "proposed", at: ago(9) },
  },
);

const pullUrl = (number: number) =>
  `https://github.com/${repository}/pull/${number}`;

const merged = (
  number: number,
  minutes: number,
  part: ShownPart,
): ShownPart => ({
  ...{ ...part, state: { kind: "done" }, stateAt: ago(minutes) },
  ...{ finished: true, pull: { number, url: pullUrl(number) } },
});

const working = "b0000000-0000-4000-8000-000000000003";

const atWork = splitFor(
  folders,
  400,
  [
    merged(
      51,
      230,
      partOf({
        title: "Make a folder and put letters in it",
        goal: "The writer orders the old letters in folders.",
        criteria: [
          { text: "The writer makes a folder with a name.", covers: [1] },
          { text: "One click puts a letter into a folder.", covers: [2] },
          { text: "A letter has one folder at most.", covers: [3] },
        ],
        notIncluded: [],
      }),
    ),
    merged(
      52,
      70,
      partOf({
        title: "Find and sort the letters of a folder",
        goal: "A letter in a folder is as easy to find as before.",
        criteria: [
          { text: "The search also looks in the folders.", covers: [4] },
          { text: "The letters of a folder have an order.", covers: [5] },
        ],
        notIncluded: [],
      }),
    ),
    {
      ...partOf(
        {
          title: "Delete a folder without its letters",
          goal: "Nobody loses a letter with its folder.",
          criteria: [
            {
              text: "The letters go back to the list when their folder is deleted.",
              covers: [6],
            },
          ],
          notIncluded: ["A bin for the deleted folders."],
        },
        working,
      ),
      ...{ state: { kind: "working" }, stateAt: ago(6) },
      launchId: working,
    },
    partOf({
      title: "Share a folder",
      goal: "Another person reads the letters of a folder.",
      criteria: [
        {
          text: "The writer shares a folder with one person or more.",
          covers: [7],
        },
      ],
      notIncluded: ["Letters that several people write."],
    }),
  ],
  {
    goal: "The writer finds an old letter in its folder, and never loses one.",
    found: {
      findings: "The letters are one long list in app/list, without an order.",
      ...{ vague: [], unknown: [], questions: [] },
    },
    state: { kind: "running", at: ago(380), approved: 1 },
    version: 4,
  },
);

export const splits = [toApprove, atWork];

// What the agent of a sub task has as its task.
export const taskOf = (split: ShownSplit, part: ShownPart): Task =>
  toTask({
    ...{ id: part.taskId, title: part.title, text: textOf(split, part) },
    ...{ projectId: project.id, sourceId: source.id, parent: split.taskId },
    ...(part.state.kind === "done" && { doneAt: ago(0) }),
  });

export const tasks = [
  ...[together, post, folders],
  ...atWork.parts
    .filter((p) => p.state.kind !== "waiting")
    .map((p) => taskOf(atWork, p)),
];

const part = atWork.parts[2];

export const agents: Agent[] = [
  {
    id: "demo-" + working,
    ...{ orchestrator: "paseo", canStop: true, canOpen: false },
    ...{ launchId: working, taskId: part.taskId, updatedAt: ago(1) },
    title: agentName({
      ...{ taskId: part.taskId, title: part.title },
      ...{ bot: writer, profile: "auto" },
    }),
    ...{ provider: "claude", account: "claude", status: "running" },
    workspace: { id: working, name: part.title },
    taskLinks: [{ taskId: part.taskId, via: "agent" }],
  },
];

// Without `planned`, so that it takes no place from the samples of the limits.
export const assignments: Assignment[] = [
  {
    ...{ requestId: working, projectId: project.id, botId: writer.id },
    ...{ taskId: part.taskId, workspaceId: working, profile: "auto" },
    ...{ agentId: "demo-" + working, orchestrator: "paseo" },
    ...{ provider: "claude", status: "started", createdAt: ago(6) },
  },
];
