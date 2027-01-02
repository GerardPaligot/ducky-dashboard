// The actions that show at the click: the address of each one, and what it changes.
import { type Change } from "./connection.ts";
import { withClick } from "../../shared/completions.ts";
import { withCorrection } from "../../shared/goals.ts";
import { withLimit } from "../../shared/limits.ts";
import { type ComputerId } from "../../shared/places.ts";
import { type AccountDefault } from "../../shared/schema/accounts.ts";
import { type ChatRequest } from "../../shared/schema/chats.ts";
import { type CompletionRequest } from "../../shared/schema/completions.ts";
import {
  type CloneRequest,
  type ComputerRequest,
  type RunsOnRequest,
} from "../../shared/schema/computers.ts";
import { type DesignRequest } from "../../shared/schema/designs.ts";
import {
  isAnswered,
  type OwnChange,
  withOwnBots,
} from "../../shared/state/own-bots.ts";
import { type GardenRequest } from "../../shared/schema/garden.ts";
import { type GoalRequest } from "../../shared/schema/goals.ts";
import { type SeenRequest } from "../../shared/schema/refusals.ts";
import { withSeen } from "../../shared/state/refusals.ts";
import { type RerunRequest } from "../../shared/schema/health.ts";
import { type ApprovedLaunch } from "../../shared/schema/launch.ts";
import { type LessonRequest } from "../../shared/schema/lessons.ts";
import { type LimitRequest } from "../../shared/schema/limits.ts";
import { type MergeRequest } from "../../shared/schema/merges.ts";
import { type NotificationChoices } from "../../shared/schema/notifications.ts";
import { type PlanRequest } from "../../shared/schema/plans.ts";
import { type FinishedRequest } from "../../shared/schema/progress.ts";
import {
  publication,
  type PublishRequest,
} from "../../shared/schema/publish.ts";
import { type ResultsRequest } from "../../shared/schema/results.ts";
import { type RoadmapRequest } from "../../shared/schema/roadmaps.ts";
import { type Action } from "../../shared/schema/runs.ts";
import { type PauseRequest } from "../../shared/schema/services.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type SplitRequest } from "../../shared/schema/splits.ts";
import { type StandInRequest } from "../../shared/schema/stand-ins.ts";
import { type StarRequest } from "../../shared/schema/stars.ts";
import { type TaskEndRequest } from "../../shared/schema/task-ends.ts";
import { type TalkStart } from "../../shared/schema/talks.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { type WorkflowRequest } from "../../shared/schema/workflows.ts";
import { withStar } from "../../shared/stars.ts";
import { client } from "./client.ts";
import { withGarden } from "../../shared/state/garden.ts";
import { withRerun } from "./health.ts";
import {
  isStarted,
  launchedOf,
  launchNotice,
  refreshAccounts,
  type Choices,
} from "./launch.ts";
import { withLesson } from "../../shared/state/lessons.ts";
import { browser } from "./push.ts";
import { learnEnd } from "./replace.ts";
import { withEnd } from "../../shared/state/task-ends.ts";
import { withDesigner, withWorkflow } from "../../shared/state/work.ts";
import { ownRemoval, removalBody, type Removal } from "./worktrees.ts";

export type NoticesRequest = {
  // Absent to turn them off.
  choices?: NotificationChoices;
  subscription?: unknown;
  // They were on already, so only a choice changes.
  isChange?: boolean;
};

export type Requests = {
  merge: MergeRequest;
  action: Exclude<Action, { type: "open" }>;
  launch: ApprovedLaunch & Choices;
  design: Exclude<DesignRequest, { type: "open" }>;
  plan: PlanRequest;
  workflow: WorkflowRequest;
  result: CompletionRequest;
  roadmap: RoadmapRequest;
  split: SplitRequest;
  taskEnd: TaskEndRequest;
  publish: PublishRequest;
  finished: FinishedRequest;
  written: { id: string };
  goal: GoalRequest;
  rerun: RerunRequest;
  removeProject: { sourceId: string };
  star: StarRequest;
  limit: LimitRequest;
  pause: PauseRequest;
  lesson: LessonRequest;
  garden: GardenRequest;
  ownBot: OwnChange;
  refusal: SeenRequest;
  chat: ChatRequest;
  talk: TalkStart;
  removal: Removal;
  notices: NoticesRequest;
  computer: ComputerRequest;
  checkComputer: { id: ComputerId };
  clone: CloneRequest;
  runsOn: RunsOnRequest;
  account: AccountDefault;
  taskPlace: { tracker: string; id: string };
  standIn: StandInRequest;
  verdict: ResultsRequest;
};

export type ClickKind = keyof Requests;

export type Kind<Request> = {
  call: Change;
  // A small choice: its new value shows at the click, without words.
  isChoice?: (request: Request) => boolean;
  // The same for the same input, apart from new IDs and times.
  apply?: (data: Snapshot, request: Request) => Snapshot;
  // Runs once in each tab when Ducky confirmed.
  settle?: (request: Request, at: number) => unknown;
  // What is sent, if it is not the request itself.
  body?: (request: Request) => unknown;
  // Why a 200 does not confirm it. Undefined when it does.
  doubt?: (body: unknown, request: Request) => string | undefined;
  // Whether a newer answer proves that it happened, although nobody confirmed it.
  happened?: (data: Snapshot, request: Request) => boolean;
  // Only for what the snapshot does not have. Reads it again, and rejects if it cannot.
  // `body` is the answer to the request, if there was one. Without it, `true` says that the
  // read proves that it happened.
  own?: (request: Request, body?: unknown) => Promise<void | true>;
  // Runs in the tab of the click when Ducky did not confirm it.
  missed?: () => unknown;
};

// An answer from before the click cannot arrive after this.
async function readOwn(queryKey: unknown[]) {
  await client.cancelQueries({ queryKey });
  client.removeQueries({ queryKey, type: "inactive" });
  await client.refetchQueries(
    { queryKey, type: "active" },
    { throwOnError: true },
  );
}

// The form can show an account, a worktree or an author from before a refusal.
const readForm = () => {
  void refreshAccounts();
  for (const name of ["worktree", "author", "commenter", "base"])
    void client.invalidateQueries({ queryKey: [name] });
};

const started = ({ assignments }: Snapshot, id: string) =>
  !!assignments?.some((a) => a.requestId === id && isStarted(a));

// A plan with a designer starts that one first.
const startedPlan = (data: Snapshot, id: string) =>
  started(data, id) ||
  !!data.designs?.some(
    (d) => d.builder.requestId === id && started(data, d.id),
  );

function launchDoubt(body: unknown) {
  const launched = launchedOf(body);
  if (!launched) return "Launch unconfirmed.";
  return isStarted(launched) ? undefined : launchNotice(launched);
}

// The same for an action that does not always start an agent.
const startDoubt = (body: unknown) =>
  launchedOf(body) ? launchDoubt(body) : undefined;

function chatDoubt(body: unknown, request: ChatRequest) {
  if (request.type !== "start" && request.type !== "ask") return;
  const launched = launchedOf(body);
  if (launched?.status === "started") return;
  const tool = launched ? orchestratorNames[launched.orchestrator] : "its tool";
  const next = request.type === "ask" ? "send it again" : "start another one";
  return `Not confirmed. Look in ${tool} before you ${next}.`;
}

// Its agent may have the message, and only its tool can say it.
const publishDoubt = (body: unknown) =>
  publication
    .pick({ status: true })
    .safeParse((body as { publication?: unknown } | undefined)?.publication)
    .data?.status === "started"
    ? undefined
    : "Not confirmed. Check the agent in its tool.";

const withPause = (
  data: Snapshot,
  { paused, projectId, role }: PauseRequest,
): Snapshot => ({
  ...data,
  projects: data.projects?.map((p) =>
    p.id === projectId
      ? {
          ...p,
          uses: p.uses?.map((s) =>
            s.role === role
              ? {
                  ...s,
                  pausedAt: paused ? new Date().toISOString() : undefined,
                }
              : s,
          ),
        }
      : p,
  ),
});

const always = () => true;

const changesWorkflow: WorkflowRequest["type"][] = [
  ...(["save", "merging", "answering", "approving", "guard"] as const),
  ...(["place", "rule", "refining", "stacking", "tried", "replaced"] as const),
];

// One line for each kind. A new action adds its own, and its words in `click-words.ts`.
export const kinds: { [Name in ClickKind]: Kind<Requests[Name]> } = {
  merge: {
    call: "/api/merge",
    settle(request, at) {
      learnEnd(request.url, at);
      // The answer of an open task still has it.
      void client.invalidateQueries({ queryKey: ["task"] });
    },
  },
  action: { call: "/api/action", missed: refreshAccounts },
  launch: {
    call: "/api/launch",
    missed: readForm,
    doubt: launchDoubt,
    happened: (data, { requestId }) => started(data, requestId),
  },
  design: {
    call: "/api/designs",
    missed: readForm,
    doubt: (body, { type }) =>
      type === "start" || type === "challenge"
        ? launchDoubt(body)
        : startDoubt(body),
    happened: (data, request) =>
      request.type === "start" || request.type === "challenge"
        ? started(data, request.request.requestId)
        : (request.type === "change" || request.type === "send") &&
          started(data, request.requestId),
  },
  plan: {
    call: "/api/plans",
    missed: readForm,
    isChoice: ({ type }) => type === "pause",
    apply: (data, request) =>
      request.type === "pause" && data.plans
        ? {
            ...data,
            plans: { paused: request.paused, list: data.plans.list },
          }
        : data,
    doubt: (body, { type }) =>
      type === "start" ? startDoubt(body) : undefined,
    happened: (data, request) =>
      request.type === "create"
        ? !!data.plans?.list.some((p) => p.id === request.request.requestId)
        : request.type === "start" && startedPlan(data, request.id),
  },
  workflow: {
    call: "/api/workflows",
    isChoice: ({ type }) => changesWorkflow.includes(type),
    apply: (data, request) => ({
      ...data,
      designs: withDesigner(data.designs, request),
      workflows: withWorkflow(data.workflows, request, data.follows),
    }),
  },
  result: {
    call: "/api/completions",
    apply: (data, request) => ({
      ...data,
      completions: withClick(
        ...([data.completions, request, new Date().toISOString()] as const),
      ),
    }),
  },
  roadmap: { call: "/api/roadmaps" },
  split: {
    call: "/api/splits",
    missed: readForm,
    happened: ({ splits = [] }, request) => {
      if (request.type === "start")
        return splits.some(
          (s) => s.build.launchId === request.launch.requestId,
        );
      const known = splits.find((s) => s.id === request.id);
      return (
        request.type === "approve" &&
        known?.state.kind === "running" &&
        known.state.approved === request.version
      );
    },
  },
  taskEnd: { call: "/api/task-ends", apply: withEnd },
  publish: { call: "/api/publish", doubt: publishDoubt },
  finished: { call: "/api/finished" },
  written: { call: "/api/written/done" },
  goal: {
    call: "/api/goals",
    apply: (data, request) => ({
      ...data,
      goals: withCorrection(data.goals, request, new Date().toISOString()),
    }),
  },
  rerun: {
    call: "/api/health/rerun",
    apply: (data, { commit }) => withRerun(data, commit),
  },
  removeProject: { call: "/api/projects/remove" },
  star: {
    call: "/api/stars",
    isChoice: always,
    apply: (data, request) => ({
      ...data,
      starred: withStar(data.starred, request),
    }),
  },
  limit: {
    call: "/api/limits",
    isChoice: always,
    apply: (data, request) => ({
      ...data,
      limits: withLimit(data.limits, request),
    }),
  },
  pause: { call: "/api/projects/pause", isChoice: always, apply: withPause },
  lesson: {
    call: "/api/lessons",
    isChoice: ({ type }) => type === "decide" || type === "weekly",
    apply: withLesson,
  },
  garden: {
    call: "/api/garden",
    isChoice: ({ type }) => type === "starts",
    apply: withGarden,
  },
  ownBot: {
    call: "/api/own-bots",
    isChoice: ({ type }) => type === "pause",
    apply: withOwnBots,
    happened: isAnswered,
  },
  refusal: {
    call: "/api/refusals/seen",
    apply: (data, { agentId }) => withSeen(data, agentId),
  },
  chat: {
    call: "/api/chats",
    missed: refreshAccounts,
    doubt: chatDoubt,
    happened: (data, { id, type }) =>
      type === "link"
        ? !!data.chats?.some((c) => c.id === id)
        : (type === "start" || type === "ask") && started(data, id),
  },
  talk: {
    call: "/api/talks",
    missed: refreshAccounts,
    happened: (data, { id }) => started(data, id),
  },
  removal: {
    call: "/api/worktrees/remove",
    body: (request) => removalBody(request),
    own: (request, body) => ownRemoval(request, body),
  },
  notices: {
    call: "change-notifications",
    isChoice: ({ isChange }) => !!isChange,
    body: ({ choices, subscription }) =>
      choices ? { choices, subscription } : null,
    settle: ({ choices }) => (choices ? undefined : browser.unsubscribe()),
    own: () => readOwn(["notifications"]),
  },
  // The switch and the tools of a computer change without words.
  computer: {
    call: "/api/computers",
    isChoice: ({ id }) => !!id,
    own: () => readOwn(["computers"]),
  },
  checkComputer: {
    call: "/api/computers/check",
    own: () => readOwn(["computers"]),
  },
  clone: {
    call: "/api/computers/clone",
    happened: (data, { computer, projectId }) => {
      const project = data.projects?.find((p) => p.id === projectId);
      return !!data.checkouts?.some(
        (c) => c.home === project?.sourceId && c.computer === computer,
      );
    },
  },
  runsOn: {
    call: "/api/computers/runs-on",
    isChoice: always,
    apply: (data, { computer, sourceId }) => ({
      ...data,
      checkouts: data.checkouts?.map((c) =>
        c.home === sourceId ? { ...c, runs: c.computer === computer } : c,
      ),
    }),
  },
  account: {
    call: "/api/accounts",
    isChoice: always,
    own: ({ orchestrator, provider }) =>
      readOwn(["accounts", orchestrator, provider]),
  },
  standIn: {
    call: "/api/stand-ins",
    isChoice: always,
    settle: () => void refreshAccounts(),
    own: ({ computer }) => readOwn(["stand-ins", computer]),
  },
  taskPlace: {
    call: "/api/task-places",
    isChoice: always,
    own: ({ tracker }) => readOwn(["task-places", tracker]),
  },
  verdict: {
    call: "/api/results",
    isChoice: always,
    own: ({ projectId }) => readOwn(["results", projectId]),
  },
};
