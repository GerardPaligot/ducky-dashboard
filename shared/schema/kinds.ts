import { type Picture } from "./pictures.ts";
import { canPost, profileOf, type ProfileId } from "./profiles.ts";

type Kind = {
  id: string;
  // Only the name of the kind.
  name: string;
  // The name of its first bot. Another one gets a number.
  firstName: string;
  // The first picture of its first bot.
  picture: Picture;
  // What it can do on a task and on a pull request, the most useful first.
  task: readonly ProfileId[];
  pull: readonly ProfileId[];
  // What has a place of its own: a conversation of the project, the findings of a pull
  // request, or a step of a workflow. No form offers it.
  own: readonly ProfileId[];
};

// Who a bot is. What it is asked to do is a use, a `ProfileId`, and comes from the place
// where it starts. The rights come from the use, never from the kind.
export const kinds = [
  {
    ...{ id: "implementer", name: "Implementer", picture: "bird" },
    firstName: "Executor",
    task: ["auto", "investigator"],
    pull: ["conflict-fixer", "ci-fixer", "review-fixer"],
    own: ["findings-fixer", "final-fixer", "block-fixer"],
  },
  {
    ...{ id: "architect", name: "Architect", picture: "turtle" },
    firstName: "Formalizer",
    task: ["architect"],
    pull: ["architecture-reviewer"],
    own: ["task-splitter"],
  },
  {
    ...{ id: "optimizer", name: "Optimizer", picture: "panda" },
    firstName: "Perf Demon",
    task: ["perf-improver"],
    pull: ["perf-reviewer", "perf-improver"],
    own: [],
  },
  {
    ...{ id: "simplifier", name: "Simplifier", picture: "worm" },
    firstName: "Deleter",
    task: ["code-simplifier"],
    pull: ["simplifier"],
    own: [],
  },
  {
    ...{ id: "reviewer", name: "Reviewer", picture: "cat" },
    firstName: "Bug Hunter",
    task: [],
    pull: ["reviewer"],
    own: [],
  },
  {
    ...{ id: "tester", name: "Tester", picture: "rat" },
    firstName: "Breaker",
    task: [],
    pull: ["tester", "test-checker"],
    own: [],
  },
  {
    // It looks at screens. The code also says "designer" for the bot that writes the
    // technical design of a task, which is an Architect.
    ...{ id: "designer", name: "Designer", picture: "snail" },
    firstName: "Pixel Peeper",
    task: [],
    pull: ["interface-reviewer"],
    own: [],
  },
  {
    ...{ id: "documenter", name: "Documenter", picture: "rabbit" },
    firstName: "Scribe",
    task: ["docs-writer"],
    pull: ["docs-reviewer", "docs-updater"],
    own: [],
  },
  {
    ...{ id: "guardian", name: "Guardian", picture: "shell" },
    firstName: "Red Teamer",
    task: ["security-fixer", "security-finder"],
    pull: ["security-reviewer"],
    own: [],
  },
  {
    // It looks at the whole project. The Simplifier looks at one change or one task.
    ...{ id: "gardener", name: "Gardener", picture: "squirrel" },
    firstName: "Gardener",
    task: [],
    pull: [],
    own: ["cleanup-finder"],
  },
  {
    ...{ id: "challenger", name: "Challenger", picture: "dog" },
    firstName: "Gatekeeper",
    task: ["challenger", "idea-evaluator"],
    pull: ["challenger"],
    own: [],
  },
  {
    ...{ id: "assistant", name: "Assistant", picture: "duck" },
    firstName: "Researcher",
    task: [],
    pull: [],
    own: [
      ...(["project-chat", "lesson-finder"] as const),
      ...(["compass-finder", "compass-writer", "compass-tester"] as const),
      ...(["commit-reviewer", "finding-matcher"] as const),
      "task-researcher",
    ],
  },
  {
    // Not spread, because `requestNames` finds its uses by the type of this ID.
    id: "chief",
    ...{ name: "Chief of Staff", picture: "duck" },
    firstName: "Chief of Staff",
    task: [],
    pull: [],
    own: [
      ...(["project-lead", "task-lead", "final-checker"] as const),
      ...(["block-checker", "design-checker", "result-checker"] as const),
      "start-chooser",
    ],
  },
  {
    // The owner writes its job. `rightsOf` in `own-bots.ts` chooses its use.
    ...{ id: "own-job", name: "Job of your own", picture: "shrimp" },
    firstName: "Specialist",
    task: [],
    pull: [],
    own: ["own-reader", "own-writer"],
  },
] as const satisfies Kind[];

export type KindId = (typeof kinds)[number]["id"];

export type Place = "task" | "pull";

const find = (id: KindId): Kind => kinds.find((k) => k.id === id)!;

export const kindOf = (id: KindId) => kinds.find((k) => k.id === id)!;

export const usesAt = (id: KindId, place: Place) => find(id)[place];

// Each once, the most useful first.
export const usesOf = (id: KindId): ProfileId[] => {
  const { task, pull, own } = find(id);
  return [...new Set([...task, ...pull, ...own])];
};

export const hasUse = (id: KindId, use: ProfileId) => usesOf(id).includes(use);

// The kind that does this. The bots that only followed their instructions wrote code.
export const kindFor = (use: ProfileId): KindId =>
  use === "custom"
    ? "implementer"
    : kinds.find(({ id }) => hasUse(id, use))!.id;

// Whether a use can start on a pull request without a task.
export const startsOnPull = (use: ProfileId) =>
  kinds.some(({ id }) => usesAt(id, "pull").includes(use));

// Whether one of its uses can post its findings on the code service.
export const canReview = (id: KindId) => usesOf(id).some(canPost);

const listed = (names: string[]) => {
  const last = names.splice(-2).join(" or ");
  return [...names, last].join(", ");
};

const article = (name: string) => (/^[aeiou]/i.test(name) ? "an " : "a ");

export const aKind = (id: KindId) => article(kindOf(id).name) + kindOf(id).name;

// Who can do one of these, such as "an Architect or Reviewer".
export function kindsWith(uses: readonly ProfileId[]) {
  const names = kinds
    .filter(({ id }) => uses.some((use) => hasUse(id, use)))
    .map((k) => k.name);
  return article(names[0]) + listed(names);
}

// What a bot does here, such as "Optimizer · Review performance".
export const botUse = (bot: { name: string } | undefined, use: ProfileId) =>
  [bot?.name, profileOf(use).use].filter(Boolean).join(" · ");
