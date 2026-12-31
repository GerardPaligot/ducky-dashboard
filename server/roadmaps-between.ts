import {
  hasStarted,
  nameOf,
  needsOwner,
  sameName,
  topicOf,
  withoutLeft,
} from "../shared/roadmaps.ts";
import {
  type AfterPlans,
  planLimit,
  type ProposedStep,
  type Roadmap,
  type Step,
} from "../shared/schema/roadmaps.ts";
import { type WalkStep } from "../shared/schema/splits.ts";
import { type Problem } from "./roadmaps-shape.ts";
import { type Stores } from "./storage/index.ts";

type Wait = AfterPlans[number];

// Where a step of another plan is, for the one that waits for it. `roadmap` and `step` are
// absent when nothing has them any more.
export type Awaited = {
  kind: "met" | "waits" | "lost";
  roadmap?: Roadmap;
  step?: Step;
};

// What a plan can meet in the others of its project.
export type Others = {
  topic: string;
  // Those that run, without the one with this topic.
  plans: Roadmap[];
  // The version that this one takes the place of.
  revised?: Roadmap;
  awaited: (wait: Wait) => Awaited;
};

type Named = Pick<Roadmap, "id" | "name" | "projectId" | "state" | "topic">;

const isRunning = ({ state }: Roadmap) => state.kind === "running";

const isApproved = ({ state }: Roadmap) =>
  state.kind !== "proposed" && state.kind !== "refused";

const canStart = ({ state }: Pick<Step, "state">) =>
  !hasStarted(state) && state.kind !== "left";

// Its steps that did not start, as they wait now.
export const unstarted = ({ steps }: Pick<Roadmap, "steps">) =>
  withoutLeft(steps).filter(canStart);

const waitsFor = (
  { afterPlans }: Pick<Step, "afterPlans">,
  topic: string,
  key?: string,
) =>
  (afterPlans ?? []).filter(
    (a) => a.plan === topic && (key === undefined || a.step === key),
  );

// Everything about two plans of a project. It only reads the records, and waits for nothing.
export function createBetween({
  roadmaps,
  workflows,
}: Pick<Stores, "roadmaps" | "workflows">) {
  const isMet = (roadmap: Roadmap, step: Step, { until }: Wait) => {
    const { finished, launch, state } = step;
    if (state.kind === "done") return true;
    if (until === "finished") return !!finished;
    const run = workflows.run(launch.requestId);
    if (until === "merged")
      return !!(run?.next.local?.stays && run.local?.done);
    // Nobody asks the owner about a step of a plan that ended, so its code can stay unmerged.
    return (
      !!run?.local?.commit &&
      state.kind !== "left" &&
      (isRunning(roadmap) || !needsOwner(state))
    );
  };

  // A wait that is met stays met, whatever became of that plan.
  function awaited(projectId: string, wait: Wait): Awaited {
    const versions = roadmaps
      .list()
      .filter(
        (r) =>
          r.projectId === projectId &&
          isApproved(r) &&
          topicOf(r) === wait.plan,
      );
    const found = versions.flatMap((roadmap) => {
      const step = roadmap.steps.find((s) => s.key === wait.step);
      return step ? [{ roadmap, step }] : [];
    });
    const met = found.find((f) => isMet(f.roadmap, f.step, wait));
    if (met) return { kind: "met", ...met };
    const running = versions.find(isRunning);
    const now = found.find((f) => f.roadmap === running);
    if (now && now.step.state.kind !== "left") return { kind: "waits", ...now };
    return {
      kind: "lost",
      roadmap: running ?? versions[0],
      step: (now ?? found[0])?.step,
    };
  }

  const running = (projectId: string) =>
    roadmaps.of(projectId).approved.filter(isRunning);

  function othersOf(value: Named): Others {
    const topic = topicOf(value);
    const { projectId } = value;
    const all = running(projectId);
    return {
      topic,
      plans: all.filter((r) => topicOf(r) !== topic),
      revised: all.find((r) => topicOf(r) === topic),
      awaited: (wait) => awaited(projectId, wait),
    };
  }

  // Why it cannot run beside the other plans.
  function conflictsOf(
    value: Named & { steps: Pick<ProposedStep, "key" | "taskId">[] },
  ): Problem[] {
    const { plans } = othersOf(value);
    const same = plans.find((r) => sameName(nameOf(r), nameOf(value)));
    return [
      ...value.steps.flatMap(({ key, taskId }): Problem[] => {
        const other = plans.find((r) =>
          r.steps.some((s) => s.taskId === taskId && s.state.kind !== "left"),
        );
        return other
          ? [
              {
                step: key,
                problem: `its task is already in the plan “${nameOf(other)}”.`,
              },
            ]
          : [];
      }),
      ...(same
        ? [
            {
              problem: `Another plan with the name “${nameOf(same)}” runs. Give one of them another name.`,
            },
          ]
        : []),
      ...(plans.length >= planLimit
        ? [
            {
              problem: `At most ${planLimit} plans run at the same time: ${plans.map((r) => `“${nameOf(r)}”`).join(", ")}. One of them must end first.`,
            },
          ]
        : []),
    ];
  }

  // The steps that did not start and wait for something that can no longer happen.
  const lostWaits = (value: Roadmap) =>
    unstarted(value).flatMap((step) => {
      const waits = (step.afterPlans ?? []).filter(
        (w) => awaited(value.projectId, w).kind === "lost",
      );
      return waits.length ? [{ step, waits }] : [];
    });

  const whyLost = (projectId: string, waits: Wait[], before?: Roadmap) =>
    waits.map((w) => whyOne(projectId, w, before)).join(" ");

  function whyOne(projectId: string, wait: Wait, before?: Roadmap) {
    const { roadmap, step } = awaited(projectId, wait);
    const known = step ?? before?.steps.find((s) => s.key === wait.step);
    const title = `“${known?.title ?? wait.step}”`;
    const plan = roadmap ?? before;
    if (!plan) return `The plan of ${title} is not there any more.`;
    const name = `“${nameOf(plan)}”`;
    if (step?.state.kind === "left")
      return `${title} in the plan ${name} was left out.`;
    return roadmap && isRunning(roadmap)
      ? `${title} is not in the plan ${name} any more.`
      : `The plan ${name} ${plan.state.kind === "stopped" ? "was stopped" : "ended"} before ${title} was over.`;
  }

  // Asks the owner about each step that would wait forever. It comes from the records, so a
  // crash loses nothing. `before` is a plan that a change just took away.
  function loseWaits(projectId: string, before?: Roadmap) {
    for (const plan of running(projectId))
      for (const { step, waits } of lostWaits(plan)) {
        if (step.state.kind !== "waiting") continue;
        const reason = whyLost(projectId, waits, before);
        roadmaps.changeStep(plan.id, step.launch.requestId, {
          state: { kind: "stopped", lost: true, reason },
        });
      }
  }

  // What the answer of the owner to a lost wait leaves of it. It also takes over what the step
  // got from those that are left out, or they would give it the lost wait again.
  function withoutLost(plan: Roadmap, launchId: string): Partial<Step> {
    const lost = lostWaits(plan).find(
      ({ step }) => step.launch.requestId === launchId,
    );
    if (!lost) return {};
    const { after, afterPlans = [] } = lost.step;
    const left = afterPlans.filter((w) => !lost.waits.includes(w));
    return { after, afterPlans: left.length ? left : undefined };
  }

  // A new try of a step that started already, or that perhaps did. All that it waited for was there, so a plan
  // that ended since then asks nothing. The code of another step can still be missing.
  function tryAgain({ projectId }: Roadmap, step: Step): Partial<Step> {
    const { afterPlans, state } = step;
    if (!afterPlans || !(hasStarted(state) || state.kind === "unconfirmed"))
      return {};
    const open = afterPlans.filter(
      (w) => w.until === "code" || awaited(projectId, w).kind !== "lost",
    );
    return { afterPlans: open.length ? open : undefined };
  }

  // The steps of other plans that wait for this one, as if they were in it. A step that
  // started from its code still needs its merge.
  const waitersOf = (value: Roadmap): WalkStep[] => {
    const topic = topicOf(value);
    return roadmaps
      .list()
      .filter(
        (r) =>
          r.projectId === value.projectId &&
          isApproved(r) &&
          topicOf(r) !== topic,
      )
      .flatMap((r) =>
        withoutLeft(r.steps)
          .filter((s) => isRunning(r) || hasStarted(s.state))
          .flatMap((s) => {
            const after = waitsFor(s, topic).map(({ step, until }) => ({
              ...{ step, until },
            }));
            return after.length ? [{ ...s, after }] : [];
          }),
      );
  };

  // Whether a step that can still start reads what this plan did.
  const isRead = (value: Roadmap) =>
    running(value.projectId).some(
      (r) =>
        topicOf(r) !== topicOf(value) &&
        unstarted(r).some((s) =>
          waitsFor(s, topicOf(value)).some(
            (w) => awaited(value.projectId, w).kind === "met",
          ),
        ),
    );

  // The steps of other plans that lose a wait once only these steps are left of this one.
  function losesOf(value: Named, steps: Pick<Step, "key" | "state">[]) {
    const { plans, topic } = othersOf(value);
    return plans.flatMap((r) =>
      unstarted(r)
        .filter((s) =>
          waitsFor(s, topic).some(
            (w) =>
              !steps.some((o) => o.key === w.step && o.state.kind !== "left") &&
              awaited(value.projectId, w).kind === "waits",
          ),
        )
        .map(({ key, launch }) => ({
          ...{ plan: topicOf(r), step: key },
          launchId: launch.requestId,
        })),
    );
  }

  return {
    ...{ awaited, conflictsOf, isRead, loseWaits, losesOf, lostWaits },
    ...{ othersOf, tryAgain, waitersOf, whyLost, withoutLost },
  };
}

export type Between = ReturnType<typeof createBetween>;
