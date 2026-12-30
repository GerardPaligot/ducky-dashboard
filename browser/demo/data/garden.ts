import { type Bot } from "../../../shared/schema/bots.ts";
import { type OwnCorrection } from "../../../shared/schema/choices.ts";
import {
  type GardenCleanup,
  type GardenLook,
  type OpenWork,
} from "../../../shared/schema/garden.ts";
import { ago, commitId, days } from "./basics.ts";
import { modelOf, used, type Work } from "./costs.ts";
import { runs } from "./checks.ts";
import { mergedSince } from "./lessons.ts";
import { gardener, project } from "./roadmaps.ts";

// It looks at the plants. `gardener` is already the name of a bot that writes code there.
const cleaner: Bot = {
  ...gardener,
  ...{ id: crypto.randomUUID(), name: "Moss", picture: "squirrel" },
  ...{ kind: "gardener", instructions: "" },
};

export const bots = [cleaner];

export const works: Work[] = [
  {
    ...{ projectId: project.id, botId: cleaner.id, step: "cleanup-finder" },
    ...{ agentId: "demo-garden", at: ago(150) },
    ...{ model: modelOf.claude, cost: used(modelOf.claude, 1.6) },
  },
];

const at = ago(150);

export const look: GardenLook = {
  ...{ id: crypto.randomUUID(), projectId: project.id, createdAt: ago(170) },
  pulls: mergedSince(project.id).slice(0, 20),
  ...{ from: commitId("a0c1"), commit: commitId("a0c2") },
  read: mergedSince(project.id)[0].mergedAt,
  state: { kind: "proposed", at },
};

const cleanup = {
  ...{ projectId: project.id, look: look.id, createdAt: at },
  state: { kind: "proposed", at },
} as const;

const screens = ["list", "detail", "calendar", "search", "photos"];

export const cleanups: GardenCleanup[] = [
  {
    ...{ ...cleanup, id: crypto.randomUUID(), kind: "duplicate" },
    title: "One place that writes an amount of water",
    wrong:
      "Ten files turn milliliters into a text by themselves, and two of them round in another way.",
    what: "Keep the function in src/water/amount.ts, and call it from the nine other files. Remove their own versions.",
    gain: "A new unit is one change, and each screen shows the same amount.",
    risk: "The two files that round in another way show an amount without decimals.",
    places: [
      { file: "src/water/amount.ts", line: 12 },
      ...screens.map((name, i) => ({
        file: `src/screens/${name}.tsx`,
        line: 31 + i * 17,
      })),
      ...["reminder", "widget", "export", "share"].map((name, i) => ({
        file: `src/${name}.ts`,
        line: 8 + i * 5,
      })),
    ],
    rule: {
      ...{ how: "check", file: "scripts/check-amounts.mjs" },
      text: "Only src/water/amount.ts turns milliliters into a text. The check names the function to call.",
      replaces: {
        file: "AGENTS.md",
        text: "Write each amount of water in the same way.",
      },
    },
  },
  {
    ...{ ...cleanup, id: crypto.randomUUID(), kind: "enforced" },
    title: "A sentence about dates that the types enforce",
    wrong:
      "AGENTS.md says to give each date a time zone, and nobody can forget it any more.",
    what: "Remove this sentence from AGENTS.md. Change nothing of the type.",
    gain: "Every agent reads one sentence less.",
    risk: "Nothing, as long as the type stays.",
    places: [{ file: "AGENTS.md", line: 24 }],
    enforced: {
      ...{ how: "type", name: "PlantDate in src/dates.ts" },
      proof: "Argument of type 'Date' is not assignable to 'PlantDate'.",
    },
  },
];

const [first] = runs.filter((r) => r.pull?.number === 97);

// The agent of this pull request changes a file of the first cleanup.
export const openWork: OpenWork = {
  work: [
    {
      ...{ pull: 97, branch: "remove-photos" },
      files: ["src/screens/photos.tsx", "src/photos/store.ts"],
    },
  ],
  unread: 0,
};

export const corrections: Record<string, OwnCorrection[]> = {
  [project.id]: [
    {
      ...{ id: "check:demo:1", at: ago(75), kind: "check", runId: first.id },
      ...{ never: false, used: false },
      said: "The text of the button still says “Delete”. Use “Remove”, as the rest of the app does.",
    },
    {
      ...{ id: "check:demo:2", at: days(3), kind: "check" },
      ...{ never: true, used: false },
      said: "This photo has no text for people who cannot see it. I asked for it last week too.",
    },
  ],
};
