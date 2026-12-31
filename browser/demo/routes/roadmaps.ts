import { launchPrompt } from "../../../shared/launch.ts";
import {
  stepUse,
  stepUses,
  hasStarted,
  inOrder,
  isMet as isMetOf,
  isOver,
  nameOf,
  needsOwner,
  sameName,
  topicOf,
} from "../../../shared/roadmaps.ts";
import { type ApprovedLaunch } from "../../../shared/schema/launch.ts";
import {
  type After,
  type RoadmapPrompts,
  type RoadmapRequest,
  type ShownRoadmap,
  type ShownStep,
  type StepState,
} from "../../../shared/schema/roadmaps.ts";
import { type Snapshot } from "../../../shared/schema/snapshot.ts";
import { talkJob } from "../../../shared/talks.ts";
import { designerAt, workflowOf } from "../../../shared/workflows-bots.ts";
import { openWaits, stepAt } from "../../../shared/state/steps.ts";
import { ago } from "../data/basics.ts";
import { pullOf } from "../data/roadmaps.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { withBlock, withRun } from "../runs.ts";
import { change, read } from "../state.ts";
import { startAgent } from "./launch.ts";

const withRoadmap = (data: Snapshot, next: ShownRoadmap): Snapshot => ({
  ...data,
  roadmaps: data.roadmaps?.map((r) => (r.id === next.id ? next : r)),
});

// As the storage of the server does it.
const moved = (step: ShownStep, part: Partial<ShownStep>): ShownStep => ({
  ...{ ...step, ...part },
  ...(part.state && part.state.kind !== step.state.kind && { stateAt: ago(0) }),
});

const withStep = (
  roadmap: ShownRoadmap,
  key: string,
  part: Partial<ShownStep>,
): ShownRoadmap => ({
  ...roadmap,
  steps: roadmap.steps.map((s) => (s.key === key ? moved(s, part) : s)),
});

// What a step starts, with the settings of its teammate.
function launchOf(
  { botId, direction, launchId, taskId, use }: ShownStep,
  projectId: string,
  data: Snapshot,
): ApprovedLaunch {
  const { id, instructions, kind, settings } = data.bots!.find(
    (b) => b.id === botId,
  )!;
  const request = {
    ...settings,
    ...{ requestId: launchId, projectId, taskId, profile: stepUse(kind, use)! },
    bot: { id, instructions },
    includeRelated: false,
    instructions: direction,
  };
  return { ...request, prompt: launchPrompt(request, data) };
}

const start = (data: Snapshot, roadmap: ShownRoadmap, step: ShownStep) =>
  withRoadmap(
    startAgent(data, launchOf(step, roadmap.projectId, data)),
    withStep(roadmap, step.key, {
      state: { kind: "working" },
      launchId: step.launchId,
    }),
  );

const isMet = ({ step, until }: After[number], steps: ShownStep[]) => {
  const found = steps.find((s) => s.key === step);
  return (
    !found ||
    isMetOf({ until }, found) ||
    (until === "code" && ["review", "ready"].includes(found.state.kind))
  );
};

// What a step still waits for in the other plans, as the server decides it.
const waitsOf = (step: ShownStep, projectId: string, data: Snapshot) =>
  openWaits(step, projectId, data).filter(
    (w) =>
      w.until !== "code" ||
      !["review", "ready"].includes(
        stepAt(w, projectId, data)?.step.state.kind ?? "",
      ),
  );

function whyLost(step: ShownStep, projectId: string, data: Snapshot) {
  for (const wait of waitsOf(step, projectId, data)) {
    const found = stepAt(wait, projectId, data);
    if (!found) return "The plan of a step that it waits for is gone.";
    const { plan, step: other } = found;
    if (other.state.kind === "left")
      return `“${other.title}” in the plan “${nameOf(plan)}” was left out.`;
    if (plan.state.kind !== "running")
      return `The plan “${nameOf(plan)}” was stopped before “${other.title}” was over.`;
  }
}

// Asks the owner about each step that would wait forever.
function loseWaits(data: Snapshot): Snapshot {
  let next = data;
  for (const plan of data.roadmaps ?? [])
    if (plan.state.kind === "running")
      for (const step of plan.steps) {
        const reason =
          step.state.kind === "waiting" && whyLost(step, plan.projectId, next);
        if (!reason) continue;
        const now = next.roadmaps!.find((r) => r.id === plan.id)!;
        next = withRoadmap(
          next,
          withStep(now, step.key, {
            state: { kind: "stopped", lost: true, reason },
          }),
        );
      }
  return next;
}

// Its review ended, and it opens its pull request after the merge of the code under it.
const canOpen = ({ after, pull, state }: ShownStep, steps: ShownStep[]) =>
  state.kind === "review" &&
  !pull &&
  after.every((a) => steps.some((s) => s.key === a.step && isOver(s.state)));

// What the server sees of a step that started.
function seen({ launchId, pull, state }: ShownStep, data: Snapshot): StepState {
  if (state.kind === "ready" && !data.prs.some((p) => p.url === pull?.url))
    return { kind: "done" };
  const agent = data.agents.find((a) => a.launchId === launchId);
  return state.kind === "working" && agent?.stage === "Stopped"
    ? { kind: "held", reason: "You stopped its agent." }
    : state;
}

// Does what the server does every minute.
export function follow(data: Snapshot): Snapshot {
  let next = loseWaits(data);
  for (const { id } of data.roadmaps ?? []) {
    const current = () => next.roadmaps!.find((r) => r.id === id)!;
    if (current().state.kind !== "running") continue;
    const steps = current().steps.map((s) =>
      moved(s, { state: seen(s, next) }),
    );
    next = withRoadmap(next, { ...current(), steps });
    if (!next.plans?.paused)
      for (const step of steps)
        if (
          step.state.kind === "waiting" &&
          step.after.every((a) => isMet(a, steps)) &&
          !waitsOf(step, current().projectId, next).length
        )
          next = start(next, current(), step);
    if (steps.every((s) => isOver(s.state)))
      next = withRoadmap(next, {
        ...current(),
        state: { kind: "done", at: ago(0) },
      });
  }
  return next;
}

// The final check of a step ends, and the owner can merge it.
function checked(
  data: Snapshot,
  roadmap: ShownRoadmap,
  { key, launchId, pull, taskId }: ShownStep,
): Snapshot {
  const talker = data.assignments!.find(
    (a) => a.taskId === taskId && a.profile === talkJob,
  )?.agentId;
  return withRoadmap(
    {
      ...withRun(data, launchId, (run) => ({
        ...run,
        state: { kind: "ready", at: ago(0) },
      })),
      prs: data.prs.map((p) =>
        p.url === pull?.url ? { ...p, review: "approved" } : p,
      ),
      agents: data.agents.map((a) =>
        a.id === talker
          ? { ...a, status: "idle" }
          : a.taskId === taskId && a.status === "running"
            ? { ...a, status: "done", updatedAt: ago(0) }
            : a,
      ),
    },
    withStep(roadmap, key, { state: { kind: "ready" } }),
  );
}

// The first agent that works finishes with a pull request. Without one, the owner merges.
// Only the demo offers this.
export const advance = (id: string) =>
  change((data) => {
    const roadmap = data.roadmaps?.find((r) => r.id === id);
    if (!roadmap) return data;
    const steps = inOrder(roadmap.steps);
    const at = (kind: StepState["kind"]) =>
      steps.find((s) => s.state.kind === kind);
    const working = at("working") ?? steps.find((s) => canOpen(s, steps));
    const inReview = steps.find((s) => s.state.kind === "review" && s.pull);
    if (!working && inReview) return checked(data, roadmap, inReview);
    if (!working) {
      const url = at("ready")?.pull?.url;
      // The owner answers the blocked agent once nothing else goes on.
      const blocked = url ? undefined : at("held");
      if (blocked)
        return withRoadmap(
          withRun(data, blocked.launchId, (run) => ({
            ...run,
            state: { kind: "waiting", step: "code" },
          })),
          withStep(roadmap, blocked.key, { state: { kind: "working" } }),
        );
      const failed = url ? undefined : at("stopped");
      if (failed)
        return start(data, roadmap, {
          ...failed,
          launchId: crypto.randomUUID(),
        });
      return follow({ ...data, prs: data.prs.filter((p) => p.url !== url) });
    }
    const task = {
      ...{ id: working.taskId, title: working.title, url: working.url },
    };
    // No sample of the demo has one from 100 to 199.
    const number = 100 + roadmap.steps.indexOf(working);
    const pr = {
      ...pullOf(number, task),
      url: `https://github.com/${data.projects!.find((p) => p.id === roadmap.projectId)!.repository}/pull/${number}`,
      updatedAt: ago(0),
    };
    return follow(
      withRoadmap(
        {
          ...data,
          ...withRun(data, working.launchId, (run) => ({
            ...withBlock(run, { kind: "over", at: ago(0), how: "on" }),
            pull: { number, url: pr.url },
            state: { kind: "ready", at: ago(0) },
            ...(run.updates && {
              updates: { ...run.updates, done: true as const },
            }),
          })),
          prs: [pr, ...data.prs],
          agents: data.agents.map((a) =>
            a.launchId === working.launchId
              ? { ...a, status: "done", stage: "Done", updatedAt: ago(0) }
              : a,
          ),
        },
        withStep(roadmap, working.key, {
          state: { kind: "ready" },
          finished: true,
          pull: { number, url: pr.url },
        }),
      ),
    );
  });

function approved(roadmap: ShownRoadmap): ShownRoadmap {
  const { message } = roadmap;
  return {
    ...roadmap,
    state: { kind: "running", at: ago(0) },
    message: message && { ...message, state: { kind: "sent" } },
  };
}

// The version that the page shows, or a refusal.
function shown(roadmap: ShownRoadmap, version: string) {
  if (roadmap.state.kind !== "proposed" || roadmap.version !== version)
    throw new Refusal(
      409,
      "This plan changed. Look at the new version, then decide again.",
    );
  return roadmap;
}

function stuck({ steps }: ShownRoadmap, launchId: string) {
  const step = steps.find((s) => s.launchId === launchId);
  if (!step || !needsOwner(step.state))
    throw new Refusal(409, "This step does not need you any more.");
  return step;
}

function handle(data: Snapshot, request: RoadmapRequest): Snapshot {
  const roadmap = data.roadmaps?.find((r) => r.id === request.id);
  if (!roadmap)
    throw new Refusal(409, "This plan is not on the page any more.");
  const { message, state, steps } = roadmap;
  switch (request.type) {
    case "edit": {
      shown(roadmap, request.version);
      const { sourceId } = data.projects!.find(
        (p) => p.id === roadmap.projectId,
      )!;
      const designerId = designerAt(
        workflowOf(data.workflows?.saved, sourceId),
        data.bots,
      )?.id;
      const next = request.steps.map((step): ShownStep => {
        const { problem: _, ...old } = steps.find((s) => s.key === step.key)!;
        const bot = data.bots?.find((b) => b.id === step.botId);
        return {
          ...{ ...old, ...step },
          use: bot && stepUse(bot.kind, step.use),
          designerId: step.without ? undefined : designerId,
          ...((!bot || bot.deleted || !stepUses(bot.kind).length) && {
            problem: "This teammate cannot do this step. Choose another one.",
          }),
        };
      });
      return withRoadmap(data, {
        ...roadmap,
        steps: next,
        message: request.message ? message : undefined,
        version: crypto.randomUUID(),
      });
    }
    case "approve": {
      shown(roadmap, request.version);
      if (steps.some((s) => s.problem) || message?.problem)
        throw new Refusal(409, "A part of this plan cannot start.");
      const revises = state.kind === "proposed" && state.revises;
      const earlier = data.roadmaps?.find((r) => r.id === revises);
      if (!earlier) return follow(withRoadmap(data, approved(roadmap)));
      const kept = earlier.steps.filter(
        ({ state }) => hasStarted(state) || isOver(state),
      );
      const roadmaps = data.roadmaps?.filter((r) => r !== roadmap);
      return follow(
        withRoadmap(
          { ...data, roadmaps },
          {
            ...approved({ ...earlier, message }),
            // As the server, which keeps the first ID as the topic.
            topic: topicOf(earlier),
            steps: [...kept, ...steps],
          },
        ),
      );
    }
    case "refuse":
      shown(roadmap, request.version);
      return withRoadmap(data, {
        ...roadmap,
        state: { kind: "refused", at: ago(0), reason: request.reason },
      });
    case "stop":
      return loseWaits(
        withRoadmap(data, {
          ...roadmap,
          state: { kind: "stopped", at: ago(0) },
        }),
      );
    case "retry": {
      const step = stuck(roadmap, request.launchId);
      if (step.state.kind === "stopped" && step.state.lost)
        throw new Refusal(409, "Choose Go on without it, or leave it out.");
      return start(data, roadmap, { ...step, launchId: crypto.randomUUID() });
    }
    case "without": {
      const { afterPlans = [], key } = stuck(roadmap, request.launchId);
      const left = afterPlans.filter((w) => {
        const found = stepAt(w, roadmap.projectId, data);
        return (
          found?.plan.state.kind === "running" &&
          found.step.state.kind !== "left"
        );
      });
      return follow(
        withRoadmap(
          data,
          withStep(roadmap, key, {
            afterPlans: left.length ? left : undefined,
            state: { kind: "waiting" },
          }),
        ),
      );
    }
    case "rename": {
      const mine = data.roadmaps!.filter(
        (r) => r.projectId === roadmap.projectId,
      );
      const same = mine.find(
        (r) =>
          topicOf(r) !== topicOf(roadmap) &&
          ["running", "proposed"].includes(r.state.kind) &&
          sameName(nameOf(r), request.name),
      );
      if (same)
        throw new Refusal(409, `Another plan has the name “${nameOf(same)}”.`);
      return {
        ...data,
        roadmaps: data.roadmaps!.map((r) =>
          mine.includes(r) && topicOf(r) === topicOf(roadmap)
            ? { ...r, name: request.name }
            : r,
        ),
      };
    }
    case "leave":
      return follow(
        withRoadmap(
          data,
          withStep(roadmap, stuck(roadmap, request.launchId).key, {
            state: { kind: "left" },
          }),
        ),
      );
    case "dismiss":
      return {
        ...data,
        roadmaps: data.roadmaps?.filter((r) => r !== roadmap),
      };
  }
}

export const roadmaps: Route[] = [
  {
    method: "POST",
    path: "/api/roadmaps",
    answer({ value }: Call<RoadmapRequest>) {
      change((old) => handle(old, value));
    },
  },
  {
    method: "GET",
    path: "/api/roadmaps/:id/prompts",
    answer({ params }): RoadmapPrompts {
      const data = read();
      const roadmap = data.roadmaps?.find((r) => r.id === params.id);
      if (!roadmap)
        throw new Refusal(404, "This plan is not on the page any more.");
      return {
        version: roadmap.version,
        steps: roadmap.steps.map((step) => ({
          key: step.key,
          prompts: [
            {
              title: "Start",
              prompt: launchOf(step, roadmap.projectId, data).prompt,
            },
          ],
        })),
        message: roadmap.message?.text,
      };
    },
  },
];
