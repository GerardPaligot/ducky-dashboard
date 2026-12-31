import { createHash, randomUUID } from "node:crypto";
import { firstOf } from "../shared/launch.ts";
import {
  circle,
  isOver,
  joinedSteps,
  nameOf,
  stepUse,
  topicOf,
} from "../shared/roadmaps.ts";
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
import { type DuckyProject } from "../shared/schema/projects.ts";
import { whyNoCodeWait } from "../shared/workflows-steps.ts";
import { twoTools } from "../shared/workflows-bots.ts";
import { type Others, unstarted } from "./roadmaps-between.ts";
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
  ...[workflow?.local, workflow?.open, workflow?.fix].flatMap(
    (s) => s?.requestId ?? [],
  ),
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
export const wantedOf = (step: Step, teammate = step.botId): ProposedStep => {
  const { key, taskId, botId, direction, reason, after, launch } = step;
  const { afterPlans, files, without } = step;
  return {
    ...{ key, taskId, botId, direction, reason, after, without },
    ...{ afterPlans, files },
    use: teammate === botId ? launch.profile : undefined,
  };
};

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

// Why no step of this project can wait for code that is not merged yet.
export const notEarlyIn = (
  project: Pick<DuckyProject, "repository" | "sourceId">,
  { bots, workflows }: Pick<Stores, "bots" | "workflows">,
) =>
  whyNoCodeWait(project, {
    ...{ bots: bots.list(), workflows: workflows.list() },
    inDucky: workflows.placeOf(project.sourceId).in === "ducky",
  });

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

// The same, when one of the waits in between can end with the merge of the other one.
const comesAfterMerge = (steps: Waiting[], key: string, other: string) =>
  steps.some(
    (s) =>
      s.after.some((a) => a.step === other && a.until !== "finished") &&
      (s.key === key || comesAfter(steps, key, s.key)),
  );

// What cannot work in a plan, whatever its tasks are. `fixed` are the steps of the running
// plan that stay.
export function misshaped(
  steps: ProposedStep[],
  fixed: Pick<
    Step,
    "key" | "after" | "afterPlans" | "botId" | "launch" | "state" | "taskId"
  >[],
  bots: Bot[],
  // Why no step of this project can wait for code that is not merged yet.
  notEarly?: string,
  others?: Others,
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
  const fixedAt = (key: string) => fixed.find((s) => s.key === key);
  const workOf = (key: string, known = fixedAt(key)) => {
    if (known) return profileOf(known.launch.profile);
    const step = steps.find((s) => s.key === key);
    const bot = bots.find((b) => b.id === step?.botId);
    const use = bot && stepUse(bot.kind, step?.use);
    return use && profileOf(use);
  };
  const whyNotCode = (key: string, before: string, known = fixedAt(before)) => {
    if (notEarly) return notEarly;
    if (workOf(before, known)?.edits === false)
      return `It waits for the code of “${before}”, whose teammate writes no code.`;
    // Nothing would bring the merged code into its worktree later.
    if (workOf(key)?.edits === false)
      return `Its teammate writes no code, so it cannot start from the code of “${before}”. Wait for the merge instead.`;
    if (known && !known.launch.workflow?.local)
      return `The bots do not review “${before}” in Ducky, so Ducky does not know when its code is ready. Wait for the merge instead.`;
  };
  const noMerge = (step: string) =>
    `It waits for the merge of “${step}”, whose teammate writes no code.`;
  // Why it cannot wait for these steps of other plans.
  function checkOthers({ afterPlans = [], key, taskId }: ProposedStep) {
    if (!others) return;
    const { awaited, earlier, plans, topic } = others;
    for (const wait of afterPlans) {
      const { plan, step, until } = wait;
      if (plan === topic) {
        add(key, `“${step}” is in this same plan. Name it in "after" instead.`);
        continue;
      }
      const { kind, step: known } = awaited(wait);
      const other = plans.find((r) => topicOf(r) === plan);
      if (kind === "lost" || !known)
        add(
          key,
          other
            ? `It waits for “${step}”, which is not a step of the plan “${nameOf(other)}”, or was left out.`
            : `It waits for “${step}” in a plan that does not run.`,
        );
      else if (until === "merged" && workOf(step, known)?.edits === false)
        add(key, noMerge(step));
      else if (until === "code") {
        const problem = whyNotCode(key, step, known);
        if (problem) add(key, problem);
      }
    }
    const before = earlier.flatMap((r) => r.steps).find((s) => s.key === key);
    if (
      before &&
      before.taskId !== taskId &&
      plans.some((r) =>
        unstarted(r).some((s) =>
          s.afterPlans?.some((a) => a.plan === topic && a.step === key),
        ),
      )
    )
      add(
        key,
        "A step of another plan waits for this one. Keep its task, or give the new step another key.",
      );
  }
  // One that the owner tried again still waits.
  const waiting = [
    ...steps,
    ...fixed.filter((s) => s.state.kind === "waiting"),
  ];
  steps.forEach((step, place) => {
    const { key, after, taskId } = step;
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
        add(key, noMerge(step));
      else if (until === "code") {
        const problem = whyNotCode(key, step);
        if (problem) add(key, problem);
      }
    }
    checkOthers(step);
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
  const loop = circle(
    joinedSteps(
      others?.topic ?? "",
      waiting,
      (others?.plans ?? []).map((r) => ({
        ...{ topic: topicOf(r), steps: unstarted(r) },
      })),
    ),
  );
  // A step of another plan has the ID of its plan in front of its key.
  const named = (key: string) => {
    const [step, topic] = key.split("/").reverse();
    const plan = others?.plans.find((r) => topicOf(r) === topic);
    return plan ? `${step} (plan “${nameOf(plan)}”)` : step;
  };
  if (loop && loop.length > 1)
    add(
      loop.find((key) => steps.some((s) => s.key === key)),
      `These steps wait for each other: ${[...loop, loop[0]].map(named).join(" → ")}.`,
    );
  return problems;
}
