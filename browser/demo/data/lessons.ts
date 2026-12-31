import { assistant } from "../../../shared/chat.ts";
import { type Bot } from "../../../shared/schema/bots.ts";
import {
  mostPulls,
  type Lesson,
  type LessonRule,
} from "../../../shared/schema/lessons.ts";
import { days } from "./basics.ts";
import { returned } from "./learned-rules.ts";
import { modelOf, used, type Work } from "./costs.ts";
import { results } from "./results.ts";
import { gardener, project } from "./roadmaps.ts";

const learner: Bot = {
  ...gardener,
  ...assistant,
  id: crypto.randomUUID(),
  picture: "duck",
  kind: "assistant",
};

export const bots = [learner];

// It learned twice, and once in the 30 days before.
export const works = [4, 11, 40].map((count): Work => ({
  ...{ projectId: project.id, botId: learner.id, step: "lesson-finder" },
  ...{ agentId: "demo-lessons-" + count, at: days(count) },
  ...{ model: modelOf.claude, cost: used(modelOf.claude, 1.2) },
}));

// The pull requests of a project that were merged after `read`, the latest first.
export const mergedSince = (projectId: string, read = "") =>
  (results[projectId]?.pulls ?? [])
    .flatMap(({ mergedAt, number, state }) =>
      state === "merged" && mergedAt && mergedAt > read
        ? [{ number, mergedAt }]
        : [],
    )
    .sort((a, b) => b.mergedAt.localeCompare(a.mergedAt))
    .slice(0, mostPulls);

const at = days(4);
const pulls = mergedSince(project.id)
  .filter((p) => p.mergedAt < at)
  .slice(0, 24);

const fixed = results[project.id].findings
  .filter(
    (f) => f.fate === "fixed" && pulls.some(({ number }) => number === f.pull),
  )
  .map((f) => ({ id: Number(f.id), pull: f.pull }));

const rules: LessonRule[] = [
  {
    ...{ id: crypto.randomUUID(), type: "add", how: "test" },
    text: "Each date in a test has a time zone. A test finds the ones without it.",
    file: "tests/dates.test.ts",
    // A stronger way for the rule that comes back.
    ...{ changes: returned.id, today: returned.today },
    replaces: { file: returned.today.file, text: returned.today.quote },
    comments: returned.comments,
  },
  {
    ...{ id: crypto.randomUUID(), type: "add", how: "text", again: true },
    text: "Give each photo a text for people who cannot see it.",
    file: "AGENTS.md",
    comments: fixed.filter((_, i) => i % 6 === 0),
  },
  {
    ...{ id: crypto.randomUUID(), type: "remove" },
    text: "Write each amount of water in liters.",
    file: "AGENTS.md",
    reason:
      "It contradicts “Show the unit that the person chose”, which is newer.",
  },
];

export const lessons: Lesson[] = [
  {
    ...{ id: crypto.randomUUID(), projectId: project.id, createdAt: at },
    ...{ pulls, rules, read: pulls[0].mergedAt },
    state: { kind: "proposed", at },
  },
];
