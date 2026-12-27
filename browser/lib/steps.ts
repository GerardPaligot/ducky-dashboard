import { botsOf } from "../../shared/bots.ts";
import { leadJob, talkOf } from "../../shared/chat.ts";
import {
  circle,
  hasStarted,
  inOrder,
  isOver,
  mergesFirst,
} from "../../shared/roadmaps.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import {
  type After,
  type ShownRoadmap,
  type ShownStep,
  until,
  type Until,
} from "../../shared/schema/roadmaps.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { agentsOf } from "../../shared/workflows.ts";

// What the page says about the steps of a plan.

const listed = (parts: string[]) => new Intl.ListFormat("en").format(parts);

const counted = (count: number) => (count === 1 ? "1 step" : `${count} steps`);

// Nobody reads a sentence with more names than this.
const nameLimit = 5;

const shortened = (names: string[]) =>
  names.length > nameLimit ? [counted(names.length)] : names;

// The approved plan whose waiting steps this one takes the place of.
export const revisedBy = ({ state }: ShownRoadmap, data: Snapshot) =>
  state.kind === "proposed" && state.revises
    ? data.roadmaps?.find((r) => r.id === state.revises)
    : undefined;

// The steps of the approved plan that this one can wait for, and those that it already
// waits for, also when they are done.
export const earlierSteps = (plan: ShownRoadmap, data: Snapshot) =>
  (revisedBy(plan, data)?.steps ?? []).filter(
    ({ key, state }) =>
      !plan.steps.some((s) => s.key === key) &&
      ((hasStarted(state) && !isOver(state)) ||
        plan.steps.some((s) => s.after.some((a) => a.step === key))),
  );

// A step of this plan has a number. One of the plan that it changes has only a title.
export function namesOf(
  steps: Pick<ShownStep, "key">[],
  earlier: Pick<ShownStep, "key" | "title">[] = [],
) {
  return (key: string) => {
    const at = steps.findIndex((s) => s.key === key);
    if (at >= 0) return "step " + (at + 1);
    const step = earlier.find((s) => s.key === key);
    return step ? `“${step.title}”` : "a step that is gone";
  };
}

export type Names = ReturnType<typeof namesOf>;

const events: Record<Until, (name: string) => string> = {
  finished: (name) => `the agent of ${name} finishes`,
  merged: (name) => `the pull request of ${name} is merged`,
};

const manyEvents: typeof events = {
  finished: (name) => `the agents of ${name} finish`,
  merged: (name) => `the pull requests of ${name} are merged`,
};

export function waitsUntil(after: After, names: Names) {
  if (after.length <= nameLimit)
    return listed(after.map((a) => events[a.until](names(a.step))));
  // It repeats no event, but names each step, because the owner approves this.
  return listed(
    until.options.flatMap((event) => {
      const own = after.filter((a) => a.until === event);
      const named = listed(own.map((a) => names(a.step)));
      return own.length
        ? [(own.length > 1 ? manyEvents : events)[event](named)]
        : [];
    }),
  );
}

export const startsWhen = (after: After, names: Names) =>
  after.length ? `Starts when ${waitsUntil(after, names)}` : "Starts at once";

// The line that folds the steps that are over.
export function overNote(over: ShownStep[]) {
  const left = over.filter((s) => s.state.kind === "left").length;
  const done = over.length - left;
  if (!done) return `${counted(left)} left out`;
  return `${counted(done)} done${left ? `, ${left} left out` : ""}`;
}

// The steps that wait for a merge, and who does it. `byDucky` when the project lets
// Ducky merge after the final check.
export function mergeNote(steps: ShownStep[], names: Names, byDucky = false) {
  // A step still names what it waited for once that is merged.
  const over = new Set(steps.filter((s) => isOver(s.state)).map((s) => s.key));
  const waiting = steps.filter(
    (s) =>
      !hasStarted(s.state) &&
      !over.has(s.key) &&
      s.after.some((a) => a.until === "merged" && !over.has(a.step)),
  );
  if (!waiting.length) return;
  const merged = mergesFirst(waiting);
  const own = steps.map((s) => s.key).filter((key) => merged.has(key));
  const first = [...new Set([...own, ...merged])]
    .filter((key) => !over.has(key))
    .map(names);
  const pull =
    first.length > nameLimit
      ? `${first.length} pull requests`
      : `the pull request of ${listed(first)}`;
  const subject = listed(shortened(waiting.map((s) => names(s.key))));
  const waits = `${subject[0].toUpperCase()}${subject.slice(1)} ${waiting.length > 1 ? "wait" : "waits"}`;
  return byDucky
    ? `${waits} for the merge of ${pull}. Ducky merges after the final check, or asks you.`
    : `${waits} until you merge ${pull}. Only you can merge.`;
}

// Why the owner cannot approve it as it is.
export function approvalProblem(
  { steps, message }: Pick<ShownRoadmap, "steps" | "message">,
  names: Names,
) {
  const wrong = steps.filter((s) => s.problem).map((s) => names(s.key));
  const parts = [
    ...shortened(wrong),
    ...(message?.problem ? ["the message"] : []),
  ];
  return (
    parts.length > 0 &&
    `Change or remove ${listed(parts)} first. The reason is above.`
  );
}

// The agent that a step started.
export function agentOfStep({ launchId }: ShownStep, data: Snapshot) {
  const id = data.assignments?.find((a) => a.requestId === launchId)?.agentId;
  return data.agents.find((a) => a.id === id || a.launchId === launchId);
}

// The agents of a plan that work or wait for an answer, with those of its workflows.
export function agentsAtWork({ steps }: ShownRoadmap, data: Snapshot): Agent[] {
  const own = steps.flatMap((s) => agentOfStep(s, data)?.id ?? []);
  const later = (data.workflows?.runs ?? [])
    .filter((run) => steps.some((s) => s.launchId === run.id))
    .flatMap((run) => [...agentsOf(run, data.assignments)]);
  const ids = new Set([...own, ...later]);
  return data.agents.filter(
    (a) => ids.has(a.id) && (a.status === "running" || a.status === "waiting"),
  );
}

// The steps that start without the work of this one when the owner leaves it out.
export const waitingFor = (key: string, { steps }: ShownRoadmap) =>
  steps.filter(
    (s) => !hasStarted(s.state) && s.after.some((a) => a.step === key),
  );

// The steps that this one can still wait for, without a circle.
export const awaitable = <T extends { key: string; after: After }>(
  { key, after }: T,
  steps: T[],
) =>
  steps.filter(
    (s) =>
      s.key !== key &&
      !after.some((a) => a.step === s.key) &&
      !circle(
        steps.map((x) =>
          x.key === key
            ? {
                key,
                after: [...after, { step: s.key, until: "finished" as const }],
              }
            : x,
        ),
      ),
  );

// The plans of a project, each with its steps in their order. The one that waits for an
// answer is first.
export const roadmapsOf = (projectId: string, { roadmaps = [] }: Snapshot) =>
  roadmaps
    .filter((r) => r.projectId === projectId)
    .map((r) => ({ ...r, steps: inOrder(r.steps) }))
    .sort((a, b) => rank(a) - rank(b));

const rank = ({ state }: ShownRoadmap) => (state.kind === "proposed" ? 0 : 1);

// The name of the teammate that leads the work of a project.
export function leadName(projectId: string, data: Snapshot) {
  const sourceId = data.projects?.find((p) => p.id === projectId)?.sourceId;
  const leads = botsOf(data.bots, sourceId ?? "").filter(
    (b) => talkOf(b) === leadJob,
  );
  const talks = leads.find((b) =>
    data.chats?.some((c) => c.projectId === projectId && c.botId === b.id),
  );
  return (talks ?? leads[0])?.name ?? "The Chief of Staff";
}
