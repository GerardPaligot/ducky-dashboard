import { createHash, randomUUID } from "node:crypto";
import { firstOf } from "../shared/launch.ts";
import { circle, isOver, stepUse } from "../shared/roadmaps.ts";
import { type Bot } from "../shared/schema/bots.ts";
import {
  approvedLaunch,
  type ApprovedLaunch,
} from "../shared/schema/launch.ts";
import { hasUse, kindFor } from "../shared/schema/kinds.ts";
import { profileOf } from "../shared/schema/profiles.ts";
import {
  stepLimit,
  type ProposedStep,
  type Step,
} from "../shared/schema/roadmaps.ts";
import { tasksOf } from "../services/index.ts";
import { twoTools } from "../shared/workflows-bots.ts";
import { type Stores } from "./storage/index.ts";

export type Problem = { step?: string; problem: string };

export const digest = (value: unknown) =>
  createHash("sha256")
    .update(JSON.stringify(value ?? null))
    .digest("hex");

// A step that a new version of the plan cannot change, because an agent has it or can
// have it.
export const isFixed = (
  { launch, state }: Step,
  { projects }: Pick<Stores, "projects">,
) =>
  !["waiting", "stopped"].includes(state.kind) ||
  !!projects.assignment(firstOf(launch).requestId);

const stepIdsOf = ({ designer, requestId, workflow }: ApprovedLaunch) => [
  requestId,
  ...(designer ? [designer.requestId] : []),
  ...[workflow?.open, workflow?.fix].flatMap((s) => s?.requestId ?? []),
  ...(workflow?.review ?? []).map((r) => r.requestId),
  ...(workflow?.conflicts?.requestIds ?? []),
];

// The same approved launch, for a second agent. Its prompts name its branch, which has
// its ID.
export const withNewIds = (value: ApprovedLaunch): ApprovedLaunch =>
  approvedLaunch.parse(
    JSON.parse(
      stepIdsOf(value).reduce(
        (json, id) => json.replaceAll(id, randomUUID()),
        JSON.stringify(value),
      ),
    ),
  );

// What a step asks for now. The same teammate keeps doing the same.
export const wantedOf = (
  { key, taskId, botId, direction, reason, after, launch, without }: Step,
  teammate = botId,
): ProposedStep => ({
  ...{ key, taskId, botId, direction, reason, after, without },
  use: teammate === botId ? launch.profile : undefined,
});

// Whether a step goes on with a use that its teammate had before bots got a kind. No other
// step can get it.
export const keepsOldUse = (bot: Bot, { use }: ProposedStep, known?: Step) =>
  !!use &&
  !hasUse(bot.kind, use) &&
  kindFor(use) === bot.kind &&
  known?.botId === bot.id &&
  known.launch.profile === use;

// Why this teammate cannot build what the Architect of the project designs.
export const apart = (designer: Bot, bot: Bot) => {
  const userOf = ({ name, settings }: Bot) => ({
    ...{ name, orchestrator: settings.orchestrator },
  });
  const reason = twoTools(userOf(designer), userOf(bot));
  return (
    reason &&
    `${reason} Leave out the design of this step, with a reason, or choose another teammate.`
  );
};

type Waiting = Pick<ProposedStep, "key" | "after">;

// Whether a step comes after another one, also through others.
const comesAfter = (steps: Waiting[], key: string, other: string) => {
  const seen = new Set<string>();
  const walk = (at: string): boolean =>
    (steps.find((s) => s.key === at)?.after ?? []).some(({ step }) => {
      if (step === other) return true;
      if (seen.has(step)) return false;
      seen.add(step);
      return walk(step);
    });
  return walk(key);
};

// The same, when one of the waits in between is for the merge of the other one.
const comesAfterMerge = (steps: Waiting[], key: string, other: string) =>
  steps.some(
    (s) =>
      s.after.some((a) => a.step === other && a.until === "merged") &&
      (s.key === key || comesAfter(steps, key, s.key)),
  );

// What cannot work in a plan, whatever its tasks are. `fixed` are the steps of the running
// plan that stay.
export function misshaped(
  steps: ProposedStep[],
  fixed: Pick<
    Step,
    "key" | "after" | "botId" | "launch" | "state" | "taskId"
  >[],
  bots: Bot[],
): Problem[] {
  const count =
    steps.length + fixed.filter(({ state }) => !isOver(state)).length;
  // Alone, because the other checks are slow on a very long list.
  if (count > stepLimit)
    return [
      {
        problem: `A plan has at most ${stepLimit} steps that are not over. This one has ${count}. Remove ${count - stepLimit}.`,
      },
    ];
  const problems: Problem[] = [];
  const add = (step: string | undefined, problem: string) =>
    problems.push({ step, problem });
  const workOf = (key: string) => {
    const known = fixed.find((s) => s.key === key);
    if (known) return profileOf(known.launch.profile);
    const step = steps.find((s) => s.key === key);
    const bot = bots.find((b) => b.id === step?.botId);
    const use = bot && stepUse(bot.kind, step?.use);
    return use && profileOf(use);
  };
  // One that the owner tried again still waits.
  const waiting = [
    ...steps,
    ...fixed.filter((s) => s.state.kind === "waiting"),
  ];
  steps.forEach(({ key, after, taskId }, place) => {
    if (steps.findIndex((s) => s.key === key) !== place)
      add(key, "Two steps have this key.");
    if (fixed.some((s) => s.key === key))
      add(
        key,
        "This step already started, or the owner tried it again, so a new version cannot change it. Leave it out of the new version.",
      );
    for (const { step, until } of after) {
      const work = workOf(step);
      if (step === key) add(key, "It waits for itself.");
      else if (![...steps, ...fixed].some((s) => s.key === step))
        add(key, `It waits for “${step}”, which is not a step of the plan.`);
      else if (until === "merged" && work && !work.edits)
        add(
          key,
          `It waits for the merge of “${step}”, whose teammate writes no code.`,
        );
    }
    for (const other of [
      // The owner left it out, so another one can do its task.
      ...fixed.filter((s) => s.state.kind !== "left"),
      ...steps.slice(0, place),
    ]) {
      if (other.taskId !== taskId || other.key === key) continue;
      if (workOf(key)?.edits && workOf(other.key)?.edits)
        add(key, `“${other.key}” already writes the code of this task.`);
      else if (
        !comesAfter(waiting, key, other.key) &&
        !comesAfter(waiting, other.key, key)
      )
        add(
          key,
          `“${other.key}” is for the same task, so one of the two must wait for the other.`,
        );
      // Some services close a task with its pull request, and no step starts on a closed one.
      else if (tasksOf(taskId).closedByMerge)
        for (const [late, early] of [
          [key, other.key],
          [other.key, key],
        ])
          if (comesAfterMerge(waiting, late, early))
            add(
              late,
              `The merge of “${early}” closes this ${tasksOf(taskId).words.noun}, so this step could not start. Wait for the end of its agent instead.`,
            );
    }
  });
  const loop = circle(waiting);
  if (loop && loop.length > 1)
    add(
      loop.find((key) => steps.some((s) => s.key === key)),
      `These steps wait for each other: ${[...loop, loop[0]].join(" → ")}.`,
    );
  return problems;
}
