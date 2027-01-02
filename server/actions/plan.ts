// What the owner changes about planned work: the switch of the planned starts, a design before
// its code, a planned agent, a split and a plan of the Chief of Staff.
import { z } from "zod";
import { challengerJob } from "../../shared/designs.ts";
import { pausedNote } from "../../shared/plans.ts";
import { nameOf } from "../../shared/roadmaps.ts";
import { resourceId, text } from "../../shared/schema/basics.ts";
import { type DesignRequest } from "../../shared/schema/designs.ts";
import { hasUse } from "../../shared/schema/kinds.ts";
import { type PlanRequest } from "../../shared/schema/plans.ts";
import {
  changedSteps,
  planName,
  type RoadmapRequest,
  type ShownRoadmap,
} from "../../shared/schema/roadmaps.ts";
import { pausable, type Pausable } from "../../shared/schema/services.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import {
  partChange,
  type ShownSplit,
  type SplitRequest,
} from "../../shared/schema/splits.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import { neighbourOf, splitOf } from "../../shared/splits.ts";
import {
  callOf,
  offeredBots,
  promptFor,
  requestOf,
} from "../../shared/start-build.ts";
import { toolProblem } from "../../shared/state/computers.ts";
import { maybeRunning, startsAgain } from "../../shared/state/follow-notes.ts";
import { losers } from "../../shared/state/plans-between.ts";
import { agentsAtWork, waitingFor } from "../../shared/state/steps.ts";
import { asPlan, numberIn } from "../../shared/state/splits.ts";
import { projectProblem } from "../../shared/state/work.ts";
import { define } from "../confirmations.ts";
import { type Context } from "../context.ts";
import { startFacts } from "../start-facts.ts";
import { type Confirmation } from "../storage/confirmations.ts";
import { named, taskRef } from "./common.ts";
import {
  botName,
  byTask,
  checkOn,
  doing,
  doneIf,
  idIn,
  madeDraft,
  ofProject,
  ofSplit,
  ofTask,
  oneOf,
  quoted,
  wrong,
  type Place,
} from "./doing.ts";
import { setupOf } from "./start-setup.ts";
import { launchEnd, ofWork } from "./work-of.ts";

const ofDesigns = doing<DesignRequest>("/api/designs");
const ofPlans = doing<PlanRequest>("/api/plans");
const ofSplits = doing<SplitRequest>("/api/splits");
const ofRoadmaps = doing<RoadmapRequest>("/api/roadmaps");

const pauseInput = z.strictObject({
  // One service of the project, in place of every planned start.
  service: z.union([z.literal(true), pausable]).optional(),
});

const serviceNames: Record<Pausable, string> = {
  code: "the code service",
  tasks: "the task list",
};

// Two switches with the same two words. Nothing is lost, so they need no code.
const switching = (name: "pause" | "continue", about: string) =>
  define<z.infer<typeof pauseInput>>({
    ...{ name, about, command: name, values: [], needsCode: false },
    path: ["/api/plans", "/api/projects/pause"],
    input: pauseInput,
    async draft(ducky, project, { service }) {
      const paused = name === "pause";
      if (!service)
        return madeDraft("/api/plans", {
          request: { type: "pause", paused },
          title: paused ? "Pauses the planned starts." : "Resumes them.",
          target: "plans",
          done: paused
            ? "Planned starts paused, in every project"
            : "Planned starts resumed, in every project. Planned agents can start now.",
        });
      const overview = await startFacts(ducky).overview();
      const known = overview.projects?.find((p) => p.id === project.id);
      const roles = pausable.options.filter((role) => {
        const service = known?.services?.[role];
        return service && !!service.pausedAt !== paused;
      });
      const role =
        service === true
          ? roles.length === 1
            ? roles[0]
            : undefined
          : service;
      if (!role)
        throw wrong(
          roles.length
            ? `Say which service of ${project.name}: ${roles.map((r) => `ducky ${name} ${r}`).join(", ")}, with --project.`
            : `No service of ${project.name} is ${paused ? "on" : "paused"}. Its agents cannot be paused.`,
        );
      return madeDraft("/api/projects/pause", {
        request: { projectId: project.id, role, paused },
        title: `${paused ? "Pauses" : "Turns on"} ${serviceNames[role]} of ${project.name}.`,
        target: `service ${project.id} ${role}`,
        done: paused
          ? `${project.name} does not use ${serviceNames[role]} now`
          : `${project.name} uses ${serviceNames[role]} again. Planned agents can start now.`,
      });
    },
  });

export const pause = switching(
  "pause",
  "Pauses the planned starts of every project, or a service of one project.",
);

export const goOn = switching("continue", "Turns on again what pause stopped.");

const designIn = ({ overview, project }: Place, task: string) =>
  byTask(
    ofProject(overview.designs, project).filter((d) =>
      ["review", "missing"].includes(d.state.kind),
    ),
    ...([task, "design that waits"] as const),
  );

const designRows = [
  ofDesigns({
    name: "design-skip",
    about: "Starts the builder of a task without a design.",
    input: { task: taskRef },
    async make({ ducky, input, ...place }) {
      const design = designIn(place, input.task);
      if (design.state.kind !== "missing")
        throw wrong("This task has a design. Approve it, or stop it.");
      checkOn(place.project.id, place.overview);
      const { blocked } = await ducky.designEngine.read(design.id);
      if (blocked) throw wrong(blocked);
      const next = botName(
        ...([place.overview, design.builder.botId, "the builder"] as const),
      );
      return {
        request: { type: "skip", id: design.id },
        title: `Starts ${next} without a design.`,
        lines: [
          `Work: ${design.title}`,
          `There is no design: ${design.state.reason}`,
          `${next} works from the task.`,
        ],
        ...{ seen: { task: design.taskId }, target: "design " + design.id },
        done: `${next} starts without a design`,
      };
    },
    happened: async ({ designs }, record) =>
      designs.get(idIn(record))?.end?.kind === "skipped" ? "done" : undefined,
    result: ofWork,
  }),
  ofDesigns({
    name: "design-challenge",
    about: "Asks a teammate for a second opinion about a design.",
    input: { task: taskRef, bot: text.min(1).max(200).optional() },
    async make({ ducky, id, input, ...place }) {
      const { overview, project } = place;
      const design = designIn(place, input.task);
      if (design.state.kind !== "review")
        throw wrong("There is no design to read yet.");
      const off = projectProblem(project, overview);
      if (off) throw wrong(off);
      const { blocked, now } = await ducky.designEngine.read(design.id);
      if (!now || blocked)
        throw wrong(blocked ?? "Ducky cannot read the file of this design.");
      const { opinion } = design;
      if (
        opinion?.state?.kind === "ready" &&
        !opinion.state.failed &&
        opinion.version === now.version
      )
        throw wrong("This version has a second opinion already.");
      const offered = offeredBots(overview, project.sourceId, {
        project,
      }).filter((b) => hasUse(b.kind, challengerJob));
      const bot = input.bot
        ? named(offered, input.bot, "bot that challenges a design")
        : offered.length === 1
          ? offered[0]
          : undefined;
      if (!bot)
        throw wrong(
          offered.length
            ? `Choose who gives it, after the task: ${offered.map((b) => b.name).join(", ")}.`
            : "This project has no bot that challenges a design.",
        );
      const reads = startFacts(ducky);
      const view = await reads.project(project.id, overview);
      // No list has the task of each design.
      const task =
        view.tasks.find((t) => t.id === design.taskId) ??
        ({ id: design.taskId, title: design.title, url: "" } as Task);
      // It works in the worktree of the design.
      const { computer } = ducky.designs.get(design.id)!.build;
      const { line, value } = await setupOf(
        ...([reads, project, bot, {}, computer] as const),
      );
      const request = requestOf(
        {
          ...{ requestId: id("message"), profile: challengerJob, computer },
          ...{ setup: value, instructions: "", includeRelated: false },
          bot: { id: bot.id, instructions: bot.instructions },
          design: { version: now.version },
        },
        { project, task },
      );
      const prompt = promptFor(request, {
        ...{ overview, project, prs: [] },
        view: {
          ...view,
          tasks: [...view.tasks.filter((t) => t.id !== task.id), task],
        },
      });
      const call = callOf({ ...request, prompt }, { challenges: design.id });
      return {
        request: call.request as DesignRequest,
        title: `Asks ${bot.name} for a second opinion about this design.`,
        lines: [`Work: ${design.title}`, "Tool: " + line],
        prompts: [{ name: bot.name, text: prompt }],
        ...{ seen: { task: design.taskId }, target: "design " + design.id },
        done: "Second opinion started",
      };
    },
    happened: async ({ projects }, { ids }) =>
      launchEnd(projects.assignment(ids.message)),
    result: ofWork,
  }),
];

const planIn = ({ overview, project }: Place, wanted: string) => {
  const all = (overview.plans?.list ?? [])
    .filter((p) => p.request.projectId === project.id)
    .map((plan) => ({ plan, id: plan.id, taskId: plan.request.taskId }));
  return byTask(all, wanted, "planned agent").plan;
};

const planRows = [
  ofPlans({
    name: "plan-start",
    about: "Starts a planned agent now.",
    input: { task: taskRef },
    make({ input, ...place }) {
      const { overview, project } = place;
      const { awaited, id, request, state, title } = planIn(place, input.task);
      if (state.kind === "unconfirmed") throw wrong(state.reason);
      const problem =
        projectProblem(project, overview) ??
        toolProblem(request.orchestrator, overview, request.computer);
      if (problem) throw wrong(problem);
      const asks = state.kind === "stopped" && !!state.asks;
      return {
        request: { type: "start", id },
        title: asks
          ? "Starts this planned agent anyway."
          : "Starts this planned agent now.",
        lines: [
          `Work: ${title}`,
          `Bot: ${botName(overview, request.bot?.id, "none")}`,
          `It waited for: ${awaited}`,
        ],
        warnings: state.kind === "stopped" ? [state.reason] : [],
        prompts: [{ name: "Prompt", text: request.prompt }],
        seen: ofTask(request),
        ...{ target: "planned " + id, done: "Agent started" },
      };
    },
    happened: async ({ designs, projects }, record) => {
      const id = idIn(record);
      const launch =
        projects.assignment(id) ??
        projects.assignment(designs.ofWork(id)?.id ?? "");
      return launch && launchEnd(launch);
    },
    result: ofWork,
  }),
  ofPlans({
    name: "plan-cancel",
    about: "Cancels a planned agent.",
    input: { task: taskRef },
    make({ input, ...place }) {
      const { awaited, id, request, state, title } = planIn(place, input.task);
      return {
        request: { type: "cancel", id },
        title: "Cancels this planned agent.",
        lines: [`Work: ${title}`, `It waits for: ${awaited}`],
        // It can have started.
        warnings: state.kind === "unconfirmed" ? [state.reason] : [],
        seen: ofTask(request),
        ...{ target: "planned " + id, done: "Plan removed" },
      };
    },
    happened: async ({ plans, projects }, record) => {
      const id = idIn(record);
      return !plans.get(id) && !projects.assignment(id) ? "done" : undefined;
    },
    result: ofWork,
  }),
  ofPlans({
    name: "plan-wait",
    about: "Lets a planned agent wait until nobody works on its task.",
    needsCode: false,
    input: { task: taskRef },
    make({ input, ...place }) {
      const { id, state } = planIn(place, input.task);
      if (state.kind !== "stopped" || !state.asks)
        throw wrong("This planned agent does not ask you anything.");
      return {
        request: { type: "wait", id },
        title: "Waits until nobody works on this task.",
        target: "planned " + id,
        done: `It starts when nobody works on this task any more.${place.overview.plans?.paused ? " " + pausedNote : ""}`,
      };
    },
  }),
];

const splitIn = ({ overview, project }: Place, wanted: string) => {
  const all = ofProject(overview.splits, project);
  const open = all.filter((s) => splitOf(s.taskId, all)?.id === s.id);
  return byTask(open, wanted, "split");
};

// A sub task by its number on the page, its name in the split or the ID of its own task.
function partIn(split: ShownSplit, wanted: string) {
  const { parts } = split;
  const found = parts.find(
    (p) =>
      p.key === wanted ||
      p.taskId === wanted ||
      String(numberIn(split, p.key)) === wanted,
  );
  if (found) return found;
  throw wrong(
    parts.length
      ? `Give the number of one sub task: ${parts.map((p) => `${numberIn(split, p.key)} ${p.title}`).join(", ")}.`
      : "This split has no sub task yet.",
  );
}

const part = text.min(1).max(300);

const splitDone = {
  happened: async ({ splits }: Context, record: Confirmation) =>
    splits.get(idIn(record))?.clicked === record.seen.clicked
      ? ("done" as const)
      : undefined,
  result: ofWork,
};

const aboutPart = (
  split: ShownSplit,
  { key, title }: ShownSplit["parts"][0],
) => [`Work: ${split.title}`, `Sub task ${numberIn(split, key)}: ${title}`];

const hasLeft = (
  steps: { launch: { requestId: string }; state: { kind: string } }[] = [],
  { seen }: Confirmation,
) =>
  doneIf(
    steps.some(
      (s) => s.launch.requestId === seen.launch && s.state.kind === "left",
    ),
  );

const splitRows = [
  ofSplits({
    ...{ name: "split-goal", about: "Changes the goal of a split." },
    input: { task: taskRef, goal: partChange.goal },
    make({ input, ...place }) {
      const split = splitIn(place, input.task);
      const { goal, id, version } = split;
      return {
        ...ofSplit(split, { type: "goal", id, version, goal: input.goal }),
        title: "Changes the goal that every agent of a sub task reads.",
        lines: [
          `Work: ${split.title}`,
          ...(goal ? ["Now: " + goal] : []),
          "New: " + input.goal,
        ],
        done: "Split changed",
      };
    },
    ...splitDone,
  }),
  ofSplits({
    name: "split-edit",
    about:
      "Changes a sub task. JSON with any of title, goal, criteria [{text, covers}], notIncluded and design.",
    input: { task: taskRef, part, ...z.object(partChange).partial().shape },
    values: ["task", "part"],
    make({ input: { part: wanted, task, ...change }, ...place }) {
      const split = splitIn(place, task);
      const known = partIn(split, wanted);
      const { id, version } = split;
      const { criteria, goal, key, notIncluded, title } = known;
      const next = {
        ...{ title, goal, criteria, notIncluded, design: !!known.design },
        ...Object.fromEntries(
          Object.entries(change).filter(([, value]) => value !== undefined),
        ),
      };
      return {
        ...ofSplit(split, { type: "edit", id, version, key, ...next }),
        title: "Changes this sub task.",
        lines: [
          ...aboutPart(split, known),
          "Title: " + next.title,
          "Goal: " + next.goal,
          "Done when: " + next.criteria.map((c) => c.text).join("; "),
          ...(next.notIncluded.length
            ? ["Not included: " + next.notIncluded.join("; ")]
            : []),
          ...(next.design ? ["An Architect designs it before the code."] : []),
        ],
        done: "Split changed",
      };
    },
    ...splitDone,
  }),
  ofSplits({
    name: "split-merge",
    about: "Makes one sub task of this one and the next one.",
    input: { task: taskRef, part },
    make({ input, ...place }) {
      const split = splitIn(place, input.task);
      const first = partIn(split, input.part);
      const second = neighbourOf(split, first.key, 1);
      if (!second) throw wrong("No sub task comes after this one.");
      const { id, version } = split;
      return {
        ...ofSplit(split, { type: "merge", id, version, key: first.key }),
        title: "Makes one sub task of these two.",
        lines: [...aboutPart(split, first), aboutPart(split, second)[1]],
        done: "Two sub tasks are one now",
      };
    },
    ...splitDone,
  }),
  ofSplits({
    ...{ name: "split-remove", about: "Removes a sub task." },
    input: { task: taskRef, part },
    make({ input, ...place }) {
      const split = splitIn(place, input.task);
      const gone = partIn(split, input.part);
      const { id, version } = split;
      return {
        ...ofSplit(split, { type: "remove", id, version, key: gone.key }),
        title: "Removes this sub task.",
        lines: aboutPart(split, gone),
        done: "Sub task removed",
      };
    },
    ...splitDone,
  }),
  ofSplits({
    ...{ name: "split-move", about: "Moves a sub task up or down." },
    input: { task: taskRef, part, to: z.enum(["up", "down"]) },
    make({ input, ...place }) {
      const split = splitIn(place, input.task);
      const moved = partIn(split, input.part);
      const { id, version } = split;
      const { to } = input;
      const other = neighbourOf(split, moved.key, to === "up" ? -1 : 1);
      if (!other)
        throw wrong(
          `This sub task is already the ${to === "up" ? "first" : "last"} one.`,
        );
      return {
        ...ofSplit(split, { type: "move", id, version, key: moved.key, to }),
        title: `Moves this sub task ${to}, ${to === "up" ? "before" : "after"} ${quoted(other.title)}.`,
        lines: aboutPart(split, moved),
        done: "Order changed",
      };
    },
    ...splitDone,
  }),
  ofSplits({
    name: "split-whole",
    about: "Does the task as one task, without a split.",
    input: { task: taskRef },
    make({ input, ...place }) {
      checkOn(place.project.id, place.overview);
      const split = splitIn(place, input.task);
      const { id, version } = split;
      return {
        ...ofSplit(split, { type: "whole", id, version }),
        title: "Starts this work as one task, without a split.",
        lines: [
          `Work: ${split.title}`,
          "One agent does the whole task, with what the Assistant found.",
        ],
        done: "The whole task starts soon",
      };
    },
    ...splitDone,
  }),
  ofSplits({
    name: "split-go-on",
    about: "Goes on with a split after its task changed.",
    input: { task: taskRef },
    make({ input, ...place }) {
      const split = splitIn(place, input.task);
      const { changed, id, version } = split;
      if (!changed) throw wrong("The task of this split did not change.");
      return {
        ...ofSplit(split, { type: "goOn", id, version, digest: changed }),
        title: "Goes on with this split as planned.",
        lines: [
          `Work: ${split.title}`,
          "The task changed. The sub tasks keep their text.",
        ],
        done: "The split goes on",
      };
    },
    ...splitDone,
  }),
  ofSplits({
    name: "split-leave",
    about: "Leaves out a sub task that could not go on.",
    input: { task: taskRef, part },
    make({ input, ...place }) {
      const split = splitIn(place, input.task);
      const left = partIn(split, input.part);
      const next = waitingFor(left.key, asPlan(split));
      return {
        request: { type: "leave", id: split.id, launchId: left.launchId },
        title: "Leaves this sub task out. Nothing takes this back.",
        lines: [
          ...aboutPart(split, left),
          next.length
            ? `These then start without its work: ${next.map((s) => s.title).join(", ")}.`
            : "No other sub task waits for it.",
        ],
        seen: { task: split.taskId, launch: left.launchId },
        ...{ target: "split " + split.id, done: "Sub task left out" },
      };
    },
    happened: async ({ splits }, record) =>
      hasLeft(splits.get(idIn(record))?.parts, record),
    result: ofWork,
  }),
];

const roadmapIn = ({ overview, project }: Place, wanted?: string) =>
  oneOf(ofProject(overview.roadmaps, project), wanted, {
    ...{ nameOf, what: "plan" },
  });

// By its number in the plan, or its name there.
function stepIn({ steps }: ShownRoadmap, wanted: string) {
  const found =
    steps[Number(wanted) - 1] ?? steps.find((s) => s.key === wanted);
  if (found) return found;
  throw wrong(
    `Give the number of one step: ${steps.map((s, i) => `${i + 1} ${s.title}`).join(", ")}.`,
  );
}

const planId = resourceId;

const whoDoes = (steps: { key: string; botId: string }[]) =>
  JSON.stringify(steps.map(({ botId, key }) => [key, botId]));

const lostSteps = (plan: ShownRoadmap, data: Snapshot, key?: string) =>
  losers(plan, data, key).map(
    ({ plan: other, step }) =>
      `${step.title} (${nameOf(other)}) then needs you, because it waits for work that does not come.`,
  );

const roadmapRows = [
  ofRoadmaps({
    name: "roadmap-edit",
    about:
      "Changes the steps of a plan. JSON with steps [{key, botId, direction, after}] and message, false to remove it. A step that is missing is removed.",
    input: {
      plan: planId,
      steps: changedSteps,
      message: z.boolean().optional(),
    },
    values: ["plan"],
    make({ input, ...place }) {
      const plan = roadmapIn(place, input.plan);
      const { id, message, steps, version } = plan;
      const keeps = input.message ?? !!message;
      const titleOf = (key: string) =>
        steps.find((s) => s.key === key)?.title ?? key;
      const removed = steps.filter(
        (s) => !input.steps.some((next) => next.key === s.key),
      );
      return {
        request: {
          ...{ type: "edit", id, version },
          ...{ steps: input.steps, message: keeps },
        },
        title: "Changes this plan. Then it waits for your approval.",
        lines: [
          `Plan: ${nameOf(plan)}`,
          ...input.steps.map(
            (s, i) =>
              `${i + 1}. ${titleOf(s.key)}: ${botName(place.overview, s.botId, "a bot")}${s.direction ? ". " + s.direction : ""}`,
          ),
        ],
        warnings: [
          ...removed.map((s) => `${quoted(s.title)} is removed.`),
          ...(message && !keeps
            ? [`The message to ${message.title} is removed.`]
            : []),
        ],
        seen: { version: String(version), steps: whoDoes(input.steps) },
        target: "plan " + id,
        done: "Plan changed. It waits for your approval.",
      };
    },
    happened: async ({ roadmaps }, record) => {
      const now = roadmaps.get(idIn(record));
      return doneIf(
        now &&
          String(now.version) !== record.seen.version &&
          whoDoes(now.steps) === record.seen.steps,
      );
    },
  }),
  ofRoadmaps({
    ...{ name: "roadmap-stop", about: "Stops a plan." },
    input: { plan: planId },
    make({ input, ...place }) {
      const plan = roadmapIn(place, input.plan);
      const count = agentsAtWork(plan, place.overview).length;
      return {
        request: { type: "stop", id: plan.id },
        title: "Stops this plan.",
        lines: [
          `Plan: ${nameOf(plan)}`,
          "Ducky starts no other step, and you cannot start this plan again.",
          count === 0
            ? "None of its agents works now."
            : count === 1
              ? "1 agent works now. It goes on."
              : `${count} agents work now. They go on.`,
        ],
        warnings: lostSteps(plan, place.overview),
        target: "plan " + plan.id,
        done: "Plan stopped. Nothing new starts.",
      };
    },
    happened: async ({ roadmaps }, record) =>
      roadmaps.get(idIn(record))?.state.kind === "stopped" ? "done" : undefined,
  }),
  ofRoadmaps({
    ...{ name: "roadmap-retry", about: "Starts a step of a plan again." },
    input: { plan: planId, step: part },
    make({ input, ...place }) {
      checkOn(place.project.id, place.overview);
      const plan = roadmapIn(place, input.plan);
      const { launchId, state, title } = stepIn(plan, input.step);
      return {
        request: { type: "retry", id: plan.id, launchId },
        title: `Tries ${quoted(title)} again.`,
        lines: [
          `Plan: ${nameOf(plan)}`,
          ...("reason" in state && state.reason ? [state.reason] : []),
          startsAgain(state.kind === "held"),
        ],
        warnings: state.kind === "unconfirmed" ? [maybeRunning()] : [],
        ...{ seen: { launch: launchId }, target: "plan " + plan.id },
        done: "Ducky starts this step again",
      };
    },
    // A new try has a new launch.
    happened: async ({ roadmaps }, record) => {
      const plan = roadmaps.get(idIn(record));
      return plan &&
        !plan.steps.some((s) => s.launch.requestId === record.seen.launch)
        ? "done"
        : undefined;
    },
  }),
  ofRoadmaps({
    name: "roadmap-without",
    about: "Lets a step go on without the other plan that it waited for.",
    input: { plan: planId, step: part },
    make({ input, ...place }) {
      const plan = roadmapIn(place, input.plan);
      const { launchId, state, title } = stepIn(plan, input.step);
      if (state.kind !== "stopped" || !state.lost)
        throw wrong("This step does not wait for a lost step of another plan.");
      return {
        request: { type: "without", id: plan.id, launchId },
        title: `Goes on with ${quoted(title)} without the other plan.`,
        lines: [`Plan: ${nameOf(plan)}`, state.reason],
        ...{ seen: { launch: launchId }, target: "plan " + plan.id },
        done: "The step goes on without the other plan",
      };
    },
    happened: async ({ roadmaps }, record) => {
      const state = roadmaps
        .get(idIn(record))
        ?.steps.find((s) => s.launch.requestId === record.seen.launch)?.state;
      return doneIf(state && !(state.kind === "stopped" && state.lost));
    },
  }),
  ofRoadmaps({
    ...{ name: "roadmap-leave", about: "Leaves a step of a plan out." },
    input: { plan: planId, step: part },
    make({ input, ...place }) {
      const plan = roadmapIn(place, input.plan);
      const { key, launchId, title } = stepIn(plan, input.step);
      const next = waitingFor(key, plan);
      return {
        request: { type: "leave", id: plan.id, launchId },
        title: "Leaves this step out. Nothing takes this back.",
        lines: [
          `Plan: ${nameOf(plan)}`,
          "Step: " + title,
          next.length
            ? `These steps start without its work: ${next.map((s) => s.title).join(", ")}.`
            : "No step of this plan waits for it.",
        ],
        warnings: lostSteps(plan, place.overview, key),
        seen: { launch: launchId },
        ...{ target: "plan " + plan.id, done: "Step left out" },
      };
    },
    happened: async ({ roadmaps }, record) =>
      hasLeft(roadmaps.get(idIn(record))?.steps, record),
  }),
  ofRoadmaps({
    ...{ name: "roadmap-rename", about: "Gives a plan another name." },
    needsCode: false,
    input: { plan: planId, name: planName },
    make: ({ input, ...place }) => {
      const { id } = roadmapIn(place, input.plan);
      return {
        request: { type: "rename", id, name: input.name },
        title: "Renames this plan.",
        ...{ target: "plan " + id, done: "Plan renamed" },
      };
    },
  }),
  ofRoadmaps({
    name: "roadmap-dismiss",
    about: "Takes a plan that is over off the page.",
    needsCode: false,
    input: { plan: planId },
    make({ input, ...place }) {
      const { id, state } = roadmapIn(place, input.plan);
      if (["proposed", "running"].includes(state.kind))
        throw wrong("This plan is not over. Refuse it or stop it first.");
      return {
        request: { type: "dismiss", id },
        title: "Takes this plan off the page.",
        ...{ target: "plan " + id, done: "Plan removed from the page" },
      };
    },
  }),
];

export const planActions = [
  ...[...designRows, ...planRows, ...splitRows, ...roadmapRows],
];
