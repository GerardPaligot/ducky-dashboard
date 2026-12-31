import { reviewsArchitecture } from "./architecture.ts";
import { botsOf } from "./bots.ts";
import { designJob, formatOf } from "./designs.ts";
import { taskWriters } from "./launch.ts";
import { partsFor } from "./parts.ts";
import { type Bot } from "./schema/bots.ts";
import {
  aKind,
  hasUse,
  kindOf,
  kindsWith,
  usesOf,
  type KindId,
} from "./schema/kinds.ts";
import { reviewersName } from "./limits.ts";
import { mostReviewers, type LaunchRequest } from "./schema/launch.ts";
import { canPost, profiles, type ProfileId } from "./schema/profiles.ts";
import { orchestratorNames, type OrchestratorId } from "./schema/tools.ts";
import {
  author,
  type TriggerId,
  type Worker,
  type Workflow,
} from "./schema/workflows.ts";

export type Trigger = {
  id: TriggerId;
  // Its line on the page.
  title: string;
  // What it asks for. A bot fits if its kind has one of them.
  uses: ProfileId[];
  // The agent that wrote the code can do it too.
  author: boolean;
  // It takes several bots, as many as the limits of the project say.
  several?: true;
};

// What starts a bot, in the order of the work. Conflicts can come at any time. A new
// trigger is a new line.
export const triggers: Trigger[] = [
  {
    // Before the code. The approval of its design starts the bot that writes it.
    id: "design",
    title: "Design",
    uses: [designJob],
    author: false,
  },
  {
    id: "review",
    title: "Review",
    // The next trigger needs its comments.
    uses: profiles.map((p) => p.id).filter(canPost),
    author: false,
    several: true,
  },
  {
    id: "fix",
    title: "Findings",
    uses: ["review-fixer"],
    author: true,
  },
  {
    // It reads the finished work, and changes nothing.
    id: "final",
    title: "Final check",
    uses: ["final-checker"],
    author: false,
  },
  {
    id: "conflicts",
    title: "Conflicts",
    uses: ["conflict-fixer"],
    author: true,
  },
];

// What a project has before the owner changes it.
export const firstWorkflow = (sourceId: string): Workflow => ({
  sourceId,
  on: false,
  openPR: false,
  fix: author,
});

export const workflowOf = (workflows: Workflow[] = [], sourceId: string) =>
  workflows.find((w) => w.sourceId === sourceId) ?? firstWorkflow(sourceId);

const triggerOf = (id: TriggerId) => triggers.find((t) => t.id === id)!;

export const titleAt = (id: TriggerId) => triggerOf(id).title;

// Without a code service, nothing has conflicts on a pull request.
export const triggersFor = (stays: boolean) =>
  triggers.filter((t) => !stays || t.id !== "conflicts");

// What a trigger asks of a bot of this kind. Undefined when it does not fit.
export const useAt = (id: TriggerId, kind: KindId) =>
  triggerOf(id).uses.find((use) => hasUse(kind, use));

// The reviews that a bot of this kind can do, the usual first.
export const reviewsOf = (kind: KindId) => usesOf(kind).filter(canPost);

// What each reviewer does that does not do the usual review of its kind. One that changed its
// kind since does the usual one again.
export function usesIn(
  { uses = {} }: Pick<Workflow, "uses">,
  reviewers: Pick<Bot, "id" | "kind">[],
): Workflow["uses"] {
  const chosen = reviewers.flatMap(({ id, kind }) => {
    const use = uses[id];
    return use && reviewsOf(kind).indexOf(use) > 0 ? [[id, use] as const] : [];
  });
  return chosen.length ? Object.fromEntries(chosen) : undefined;
}

// What this reviewer does in the workflow. It has one review there.
export const reviewUse = (
  workflow: Pick<Workflow, "uses">,
  bot: Pick<Bot, "id" | "kind">,
): ProfileId => usesIn(workflow, [bot])?.[bot.id] ?? reviewsOf(bot.kind)[0];

// Whether a reviewer of this kind compares the change with its design.
export const comparesDesign = (kind: KindId) =>
  reviewsArchitecture(useAt("review", kind));

// Whether a reviewer of this kind has nothing to do without a design, beside reviewers with
// these uses. One that also reviews simplicity or documentation reviews every task.
export const onlyWithDesign = (
  kind: KindId,
  uses: readonly (ProfileId | undefined)[],
) => comparesDesign(kind) && partsFor(uses).length === 1;

// Why a trigger refuses a bot.
export function misfit(id: TriggerId, bot: Pick<Bot, "name" | "kind">) {
  const { uses } = triggerOf(id);
  if (useAt(id, bot.kind)) return;
  const needs = `“${titleAt(id)}” needs ${kindsWith(uses)}.`;
  return bot.name === kindOf(bot.kind).name
    ? needs
    : `${needs} ${bot.name} is ${aKind(bot.kind)}.`;
}

// Whom a trigger names, in the order of the owner.
export const workersAt = (id: TriggerId, workflow: Workflow): Worker[] =>
  [workflow[id] ?? []].flat();

// The bots of a trigger. One that was deleted or got another kind starts nothing.
export const botsAt = (id: TriggerId, workflow: Workflow, bots: Bot[] = []) =>
  workersAt(id, workflow).flatMap(
    (worker) =>
      bots.find(
        (b) =>
          b.id === worker &&
          !b.deleted &&
          b.sourceId === workflow.sourceId &&
          !misfit(id, b),
      ) ?? [],
  );

// The bot that gets a failed CI back from the final check.
export const healerOf = ({ ci, sourceId }: Workflow, bots: Bot[] = []) =>
  botsOf(bots, sourceId).find((b) => b.id === ci && hasUse(b.kind, "ci-fixer"));

// The Architect that the tasks of a project start with. Undefined when they start with the
// code.
export const designerAt = (workflow: Workflow, bots?: Bot[]) =>
  workflow.on ? botsAt("design", workflow, bots).at(0) : undefined;

type User = { name: string; orchestrator: OrchestratorId };

// Why two bots cannot share the worktree of a design.
export const twoTools = (first: User, second: User) =>
  first.orchestrator === second.orchestrator
    ? undefined
    : `${first.name} uses ${orchestratorNames[first.orchestrator]} and ${second.name} uses ${orchestratorNames[second.orchestrator]}. They work in the same worktree, so both need the same tool.`;

// The first bot of the project that writes code and cannot build what its Architect
// designs, and why.
export function apartFrom(
  { design, sourceId }: Pick<Workflow, "design" | "sourceId">,
  bots: Bot[] = [],
) {
  const own = botsOf(bots, sourceId);
  const designer = own.find((b) => b.id === design);
  if (!designer) return;
  const userOf = ({ name, settings }: Bot) => ({
    ...{ name, orchestrator: settings.orchestrator },
  });
  for (const bot of own) {
    if (!taskWriters.some((p) => hasUse(bot.kind, p.id))) continue;
    const reason = twoTools(userOf(designer), userOf(bot));
    if (reason) return reason;
  }
}

// What the designer of a task gets. The builder works on the same task after it.
export const designRequest = (
  { computer, includeRelated, projectId, taskId }: LaunchRequest,
  {
    format,
    id,
    instructions: own,
    settings,
  }: Pick<Bot, "format" | "id" | "instructions"> & {
    settings: Pick<
      LaunchRequest,
      "orchestrator" | "provider" | "model" | "reasoning" | "account"
    >;
  },
  instructions: string,
  requestId: string,
): LaunchRequest => ({
  ...{ requestId, projectId, taskId, includeRelated, instructions },
  ...(computer && { computer }),
  ...{ ...settings, profile: designJob },
  bot: { id, instructions: own },
  design: { kind: "write", format: formatOf({ format }) },
});

// Why a trigger that takes several bots refuses one more.
export function noPlace(id: TriggerId, bot: Bot, chosen: Bot[], most: number) {
  const title = titleAt(id);
  if (chosen.some((b) => b.id === bot.id))
    return `${bot.name} is already in “${title}”.`;
  if (chosen.length >= most) {
    const higher = most < mostReviewers ? ", or choose a higher number" : "";
    return `“${title}” is full, because “${reviewersName}” is ${most}. Remove a bot first${higher}.`;
  }
}

// Why a number of reviewers is too low for the bots that review now.
export const removeFirst = (bots: number, most: number) =>
  `“${titleAt("review")}” has ${bots} bots. Remove ${bots - most} first.`;
