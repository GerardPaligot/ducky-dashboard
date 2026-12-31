import { botsOf } from "../bots.ts";
import { leadJob, talkOf } from "../chat.ts";
import {
  circle,
  counted,
  hasStarted,
  inOrder,
  awaitedIn,
  isMet,
  isOver,
  nameOf,
  stepLabel,
  type StepLabel,
  topicOf,
} from "../roadmaps.ts";
import { type Agent } from "../schema/agents.ts";
import { type PR } from "../schema/pulls.ts";
import {
  type After,
  type AfterPlans,
  type ShownRoadmap,
  type ShownStep,
  until,
  type Until,
} from "../schema/roadmaps.ts";
import { type Snapshot } from "../schema/snapshot.ts";
import { agentsOf } from "../workflows-runs.ts";
import { designerOf } from "./designs.ts";

// What the page says about the steps of a plan.

const listed = (parts: string[]) => new Intl.ListFormat("en").format(parts);

// Nobody reads a sentence with more names than this.
const nameLimit = 5;

const shortened = (names: string[]) =>
  names.length > nameLimit ? [counted(names.length)] : names;

// The approved plan whose waiting steps this one takes the place of.
export const revisedBy = ({ state }: ShownRoadmap, data: Snapshot) =>
  state.kind === "proposed" && state.revises
    ? data.roadmaps?.find((r) => r.id === state.revises)
    : undefined;

// A plan that nobody named keeps the title of before a project had several.
export const withName = (
  { name }: Pick<ShownRoadmap, "name">,
  title: string,
) => (name ? `${name} · ${title}` : title);

const titles: Record<ShownRoadmap["state"]["kind"], [string, tone: string]> = {
  proposed: ["Plan to approve", "waiting"],
  refused: ["Refused plan", "idle"],
  running: ["Plan at work", "running"],
  stopped: ["Stopped plan", "idle"],
  done: ["Finished plan", "passed"],
};

export function planLabel(plan: ShownRoadmap, data: Snapshot) {
  const [label, tone] = titles[plan.state.kind];
  return {
    label: revisedBy(plan, data) ? "New version of the plan" : label,
    tone,
  };
}

export function planTitle(plan: ShownRoadmap, data: Snapshot) {
  const { label, tone } = planLabel(plan, data);
  return { title: withName(plan, label), tone };
}

export const doneOf = ({ steps }: ShownRoadmap) =>
  `${steps.filter((s) => s.state.kind === "done").length} of ${steps.length} done`;

type Phase = "done" | "works" | "merge" | "needs" | "waits" | "never" | "left";

const phaseOfLabel: Record<Exclude<StepLabel, `Finished ${string}`>, Phase> = {
  Done: "done",
  "At work": "works",
  "In review": "works",
  "Ready to merge": "merge",
  "Needs you": "needs",
  Waiting: "waits",
  "Pull request open": "waits",
  "Left out": "left",
};

// How far a step is, for a plan in a few words. Its line has the same label.
export function phaseOf(step: ShownStep, plan: ShownRoadmap, prs: PR[]): Phase {
  const { label } = stepLabel(step, prs);
  const phase =
    label in phaseOfLabel
      ? phaseOfLabel[label as keyof typeof phaseOfLabel]
      : "merge";
  if (phase !== "needs" && phase !== "waits") return phase;
  if (plan.state.kind === "stopped" && !hasStarted(step.state)) return "never";
  return plan.state.kind === "running" ? phase : "waits";
}

const phases: Record<Phase, { tone: string; words: (n: number) => string }> = {
  done: { tone: "passed", words: (n) => `${n} done` },
  works: { tone: "running", words: (n) => `${n} at work` },
  merge: { tone: "passed", words: (n) => `${n} ready to merge` },
  needs: {
    tone: "waiting",
    words: (n) => (n === 1 ? "1 needs you" : `${n} need you`),
  },
  waits: { tone: "idle", words: (n) => (n === 1 ? "1 waits" : `${n} wait`) },
  never: { tone: "idle", words: (n) => `${n} not started` },
  left: { tone: "left", words: (n) => `${n} left out` },
};

export const phaseTone = (step: ShownStep, plan: ShownRoadmap, prs: PR[]) =>
  phases[phaseOf(step, plan, prs)].tone;

// How many steps are in each phase, without the empty ones.
export function phasesOf(plan: ShownRoadmap, prs: PR[]) {
  const found = plan.steps.map((step) => phaseOf(step, plan, prs));
  return Object.entries(phases).flatMap(([name, { tone, words }]) => {
    const count = found.filter((phase) => phase === name).length;
    return count ? [{ tone, text: words(count) }] : [];
  });
}

// The plan whose progress matters most. A refused one has none.
export const mainPlan = (plans: ShownRoadmap[]) =>
  (["running", "proposed", "stopped", "done"] as const)
    .map((kind) => plans.find((p) => p.state.kind === kind))
    .find((plan) => plan);

const isLive = ({ state }: ShownRoadmap) =>
  state.kind === "proposed" || state.kind === "running";

const tasksIn = (
  plans: ShownRoadmap[],
  wanted: (step: ShownStep, plan: ShownRoadmap) => boolean,
) =>
  new Set(
    plans.flatMap((plan) =>
      plan.steps.filter((s) => wanted(s, plan)).map((s) => s.taskId),
    ),
  );

// The tasks that a plan still has to do, or proposes to do.
export const plannedTasks = (plans: ShownRoadmap[]) =>
  tasksIn(plans, ({ state }, plan) => isLive(plan) && !isOver(state));

// Those too whose step is done, because their task can still be open.
export const takenTasks = (plans: ShownRoadmap[]) =>
  tasksIn(
    plans,
    ({ state }, plan) =>
      state.kind === "done" || (isLive(plan) && !isOver(state)),
  );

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
  code: (name) => `the code of ${name} is ready`,
  merged: (name) => `the work of ${name} is merged`,
};

const manyEvents: typeof events = {
  finished: (name) => `the agents of ${name} finish`,
  code: (name) => `the code of ${name} is ready`,
  merged: (name) => `the work of ${name} is merged`,
};

type Wait = AfterPlans[number];

export type Between = { plan: ShownRoadmap; step: ShownStep };

// The step of another plan that a wait names, as far as the page has it.
export function stepAt(
  wait: Pick<Wait, "plan" | "step">,
  projectId: string,
  { roadmaps = [] }: Snapshot,
): Between | undefined {
  const versions = roadmaps.filter(
    (r) =>
      r.projectId === projectId &&
      r.state.kind !== "proposed" &&
      r.state.kind !== "refused" &&
      topicOf(r) === wait.plan,
  );
  const plan =
    versions.find((r) => r.state.kind === "running") ?? versions.at(0);
  const step = plan?.steps.find((s) => s.key === wait.step);
  return plan && step && { plan, step };
}

// “Load faster” (Speed)
export const nameBetween = (
  wait: Pick<Wait, "plan" | "step">,
  projectId: string,
  data: Snapshot,
) => {
  const found = stepAt(wait, projectId, data);
  return found
    ? `“${found.step.title}” (${nameOf(found.plan)})`
    : "a step of a plan that is gone";
};

// The steps of the other plans that run, which a step of this one can wait for.
export const otherSteps = (
  plan: ShownRoadmap,
  { roadmaps = [] }: Snapshot,
): Between[] =>
  roadmaps
    .filter(
      (r) =>
        r.projectId === plan.projectId &&
        r.state.kind === "running" &&
        topicOf(r) !== topicOf(plan),
    )
    .flatMap((r) => r.steps.map((step) => ({ plan: r, step })));

// Where a wait for another plan is, by the rule of the server.
export const awaitedOn = (
  wait: Wait,
  projectId: string,
  { roadmaps = [], workflows }: Snapshot,
) =>
  awaitedIn(
    roadmaps.filter((r) => r.projectId === projectId),
    wait,
    ({ launchId }) => workflows?.runs.find((r) => r.id === launchId)?.local,
  );

// What a step still waits for in other plans.
export const openWaits = (
  { afterPlans = [] }: Pick<ShownStep, "afterPlans">,
  projectId: string,
  data: Snapshot,
) => afterPlans.filter((w) => awaitedOn(w, projectId, data).kind !== "met");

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

export const startsWhen = (after: After, names: Names, others?: string) =>
  after.length || others
    ? `Starts when ${listed([...(after.length ? [waitsUntil(after, names)] : []), ...(others ? [others] : [])])}`
    : "Starts at once";

// The same for the steps of other plans: “the work of “Load faster” (Speed) is merged”.
export const waitsBetween = (
  { afterPlans = [] }: Pick<ShownStep, "afterPlans">,
  projectId: string,
  data: Snapshot,
) =>
  afterPlans.length
    ? listed(
        afterPlans.map((w) => events[w.until](nameBetween(w, projectId, data))),
      )
    : undefined;

// What a row says about one step, and about several.
const rows: Record<Until, [string, string]> = {
  finished: ["finishes", "finish"],
  code: ["is ready", "are ready"],
  merged: ["is merged", "are merged"],
};

// What a step still waits for, in the few words of its row.
export function afterSteps(
  { after }: Pick<ShownStep, "after">,
  steps: ShownStep[],
  names: Names,
  // The steps of other plans that it still waits for, each with its name.
  between: { name: string; until: Until }[] = [],
) {
  const left = [
    ...after
      .filter(
        (a) =>
          !isMet(
            a,
            steps.find((s) => s.key === a.step),
          ),
      )
      .map((a) => ({ name: names(a.step), until: a.until })),
    ...between,
  ];
  const parts = until.options.toReversed().flatMap((event) => {
    const own = left.filter((a) => a.until === event);
    return own.length
      ? [
          `${listed(own.map((a) => a.name))} ${rows[event][own.length > 1 ? 1 : 0]}`,
        ]
      : [];
  });
  return parts.length ? `After ${listed(parts)}` : "Starts at once";
}

// Whether the pull request of a step waits until only one of the steps before it is not
// merged. `stacks` when it opens on top of the one before.
export const opensLate = (
  after: After,
  steps: { key: string; state?: ShownStep["state"] }[],
  stacks: boolean,
) =>
  stacks &&
  after.filter(
    (a) =>
      a.until === "code" &&
      !steps.some((s) => s.key === a.step && s.state && isOver(s.state)),
  ).length > 1;

export const opensLateNote =
  "Its pull request opens when only one of these is not merged, because a stack is one line.";

export const stacksIn = (sourceId: string | undefined, data: Snapshot) =>
  !!data.workflows?.stacking?.some((s) => s.sourceId === sourceId);

// The line that folds the steps that are over.
export function overNote(over: ShownStep[]) {
  const left = over.filter((s) => s.state.kind === "left").length;
  const done = over.length - left;
  if (!done) return `${counted(left)} left out`;
  return `${counted(done)} done${left ? `, ${left} left out` : ""}`;
}

// The steps that wait for a merge, at their start or before their pull request, and who does
// it. `byDucky` when the project lets Ducky merge after the final check, and `stacks` when a
// pull request opens on top of the one before.
export function mergeNote(
  steps: ShownStep[],
  names: Names,
  byDucky = false,
  stacks = false,
) {
  // A step still names what it waited for once that is merged.
  const over = new Set(steps.filter((s) => isOver(s.state)).map((s) => s.key));
  const waitingFor = (event: Until, late?: boolean) => {
    const left = ({ after }: ShownStep) =>
      after.flatMap((a) =>
        a.until === event && !over.has(a.step) ? [a.step] : [],
      );
    const waiting = steps.filter(
      (s) =>
        !hasStarted(s.state) &&
        !over.has(s.key) &&
        left(s).length &&
        (late === undefined || opensLate(s.after, steps, stacks) === late),
    );
    if (!waiting.length) return;
    const wanted = new Set(waiting.flatMap(left));
    const own = steps.map((s) => s.key).filter((key) => wanted.has(key));
    const first = [...new Set([...own, ...wanted])].map(names);
    const subject = listed(shortened(waiting.map((s) => names(s.key))));
    return {
      who: `${subject[0].toUpperCase()}${subject.slice(1)}`,
      several: waiting.length > 1,
      work: `the work of ${first.length > nameLimit ? `${first.length} steps` : listed(first)}`,
    };
  };
  const merged = waitingFor("merged");
  const code = waitingFor("code", false);
  const several = waitingFor("code", true);
  if (!merged && !code && !several) return;
  const parts = [
    merged &&
      `${merged.who} ${merged.several ? "wait" : "waits"} ${byDucky ? "for the merge of" : "until you merge"} ${merged.work}.`,
    code &&
      `${code.who} can start before the merge of ${code.work}, ${stacks ? "and" : "but"} ${code.several ? "their pull requests open" : "its pull request opens"} ${stacks ? "on top of it" : "after it"}.`,
    several &&
      `${several.who} can start before the merge of ${several.work}, and ${several.several ? "their pull requests open" : "its pull request opens"} when only one of the steps before is not merged.`,
    byDucky
      ? "Ducky merges after the final check, or asks you."
      : "Only you can merge.",
  ];
  return parts.filter(Boolean).join(" ");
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

// The agent that a step started: the one that writes its code, or its design before.
export function agentOfStep({ launchId }: ShownStep, data: Snapshot) {
  const id = data.assignments?.find((a) => a.requestId === launchId)?.agentId;
  return (
    data.agents.find((a) => a.id === id || a.launchId === launchId) ??
    designerOf(launchId, data)
  );
}

// The agents of a plan that work or wait for an answer, with those of its workflows.
export function agentsAtWork({ steps }: ShownRoadmap, data: Snapshot): Agent[] {
  // A design can change while the agent that writes the code waits for it.
  const own = steps
    .flatMap((s) => [agentOfStep(s, data), designerOf(s.launchId, data)])
    .flatMap((a) => a?.id ?? []);
  const later = (data.workflows?.runs ?? [])
    .filter((run) => steps.some((s) => s.launchId === run.id))
    .flatMap((run) => [...agentsOf(run, data.assignments)]);
  const ids = new Set([...own, ...later]);
  return data.agents.filter(
    (a) => ids.has(a.id) && (a.status === "running" || a.status === "waiting"),
  );
}

// The step that a task or a work has in a plan, with its number. The plan that runs comes
// first, then the one that the owner decides about.
export function stepOfWork(
  { taskId, workId }: { taskId?: string; workId?: string },
  { roadmaps = [] }: Snapshot,
) {
  const kinds = ["running", "proposed", "stopped", "done", "refused"] as const;
  for (const kind of kinds)
    for (const plan of roadmaps.filter((r) => r.state.kind === kind)) {
      const steps = inOrder(plan.steps);
      const at = steps.findIndex((s) =>
        taskId ? s.taskId === taskId : s.launchId === workId,
      );
      if (at >= 0)
        return { plan: { ...plan, steps }, step: steps[at], number: at + 1 };
    }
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
