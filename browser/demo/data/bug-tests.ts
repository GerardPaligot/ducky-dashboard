import {
  type BugTestResult,
  type KnownBug,
  type ShownBugTest,
} from "../../../shared/schema/bug-tests.ts";
import { type Cost } from "../../../shared/schema/costs.ts";
import { days, pullUrl } from "./basics.ts";
import { bots } from "./bots.ts";

// The known bugs of the Android project, and one finished test of its Reviewer. All of
// them are invented.
const at = (name: string) => bots.find((b) => b.name === name)!;
export const reviewer = at("Reviewer");
const architect = at("Architect");
const guardian = at("Guardian");

export const projectId = "browser";

const link = (pull: number, comment: number) =>
  `${pullUrl(pull)}#discussion_r${comment}`;

const bug = (
  pull: number,
  n: number,
  foundBy = [reviewer.id],
  more?: Partial<KnownBug>,
): KnownBug => ({
  ...{ pull, url: link(pull, pull * 10 + n), foundBy },
  findings: foundBy.map((_, i) => String(pull * 10 + n + i)),
  ...{ takenOut: false, usable: true },
  ...more,
});

export const bugs: KnownBug[] = [
  bug(8398, 1),
  bug(8398, 3, [reviewer.id, guardian.id]),
  bug(8391, 1, [architect.id]),
  bug(8384, 1),
  bug(8384, 4, [guardian.id]),
  bug(8377, 1),
  bug(8369, 1, [reviewer.id, architect.id]),
  bug(8362, 1),
  bug(8350, 1, [guardian.id]),
  bug(8350, 2),
  bug(8341, 1),
  bug(8333, 1, [architect.id]),
  bug(8320, 1, [reviewer.id], {
    ...{ usable: false, reason: "Its commit cannot be read any more." },
  }),
];

const minute = 60_000;

const spent = (amount: number): Cost => ({
  amount,
  tokens: {
    ...{ input: 48_000, output: amount * 9000 },
    ...{ cacheRead: amount * 900_000, cacheWrite: amount * 60_000 },
  },
});

const { settings, instructions } = reviewer;

const result: BugTestResult = {
  ...{ bugs: 11, unread: 1, clear: true, old: false },
  versions: [
    {
      ...{ found: 6, others: 2, cost: spent(9.4), time: 84 * minute },
      only: [
        {
          ...{ pull: 8377, findings: ["83771"], url: link(8377, 83771) },
          ...{ file: "app/tabs/TabStore.kt", line: 48, type: "bug" },
        },
      ],
    },
    {
      ...{ found: 9, others: 3, cost: spent(11.2), time: 97 * minute },
      only: [
        {
          ...{ pull: 8398, findings: ["83983"], url: link(8398, 83983) },
          ...{ file: "app/sync/SyncWorker.kt", line: 112, type: "bug" },
        },
        {
          ...{ pull: 8391, findings: ["83911"], url: link(8391, 83911) },
          ...{ file: "app/history/HistoryDao.kt", line: 31, type: "bug" },
          text: "Two entries with the same time replace each other.",
        },
        {
          ...{ pull: 8350, findings: ["83501"], url: link(8350, 83501) },
          ...{ file: "app/export/Exporter.kt", line: 77, type: "security" },
        },
        {
          ...{ pull: 8333, findings: ["83331"], url: link(8333, 83331) },
          textRemoved: true,
        },
      ],
    },
  ],
  others: [
    {
      ...{ pull: 8398, label: "f-1a2b3c4d", versions: [0, 1], marked: false },
      ...{ file: "app/sync/SyncWorker.kt", line: 140, type: "bug" },
      text: "The second retry starts before the first one ends, so an item can be sent twice.",
    },
    {
      ...{ pull: 8384, label: "f-2b3c4d5e", versions: [1], marked: false },
      ...{ file: "app/widget/SearchWidget.kt", line: 22, type: "bug" },
      text: "The widget keeps the old search engine until the phone starts again.",
    },
    {
      ...{ pull: 8369, label: "f-3c4d5e6f", versions: [0], marked: false },
      ...{ file: "app/tabs/TabList.kt", line: 65, type: "test" },
      text: "No test covers a list without a tab.",
    },
    {
      ...{ pull: 8341, label: "f-4d5e6f70", versions: [1], marked: false },
      ...{ file: "app/settings/Theme.kt", line: 9, type: "bug" },
      text: "**Dark** is saved before the <b>choice</b> is confirmed.",
    },
  ],
  leftOut: [{ pull: 8362, reason: "Its agent ended without an answer." }],
};

export const tests: ShownBugTest[] = [
  {
    ...{ id: crypto.randomUUID(), createdAt: days(2) },
    versions: [
      { settings, instructions },
      {
        settings: { ...settings, model: "demo-claude", reasoning: "high" },
        instructions:
          "Follow each value from where it is read to where it is written. Ask what happens when two of them come at the same time.",
      },
    ],
    state: { kind: "done", at: days(1.9) },
    ...{ pulls: 9, compared: 9, working: 0, result },
  },
];

export const price = { review: 1.12, comparison: 0.4 };
