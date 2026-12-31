// A small world for the tests that follow the stories of a design: its Architect, its second
// opinion, its approval and its returns. The engines that decide are the real ones, in the order
// of `observe.ts`.

import { openBlock } from "../shared/blocked.ts";
import { needsReview } from "../shared/designs.ts";
import { changesOf, openReturn, type DesignStep } from "../shared/approval.ts";
import { covers } from "../shared/covers.ts";
import { wentLate } from "../shared/later.ts";
import { type Block } from "../shared/schema/blocks.ts";
import {
  type Design,
  type DesignCheck,
  type DesignReturn,
  type DesignState,
  type DesignRequest,
  type DesignVerdict,
  type OpinionState,
  type ShownDesign,
} from "../shared/schema/designs.ts";
import {
  type ApprovedLaunch,
  type Assignment,
} from "../shared/schema/launch.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { followedBy, stepsAfter } from "../shared/workflows-steps.ts";
import { createApprovals } from "./approvals.ts";
import { createDesigns } from "./designs.ts";
import * as base from "./forever.fixture.ts";
import * as team from "./forever-team.fixture.ts";
import { isWorking } from "./forever-jobs.fixture.ts";
import { chosen, stateOf } from "./forever-late.fixture.ts";
import {
  botsOf,
  onGitHub,
  workflowOf,
  type Kind,
} from "./forever-team.fixture.ts";
import { type HowDesigned } from "./launch-planning.ts";
import { type Stores } from "./storage/index.ts";
import { type Outside } from "./workflows-starts.ts";

export type DesignKind = {
  name: string;
  // The Chief of Staff approves it, at once or after the owner. Else the owner does.
  lead?: true | "later";
  // It answers the questions of the Architect too.
  answers?: true | "later";
  // The owner can ask another teammate about it.
  opinion?: true;
  // Its builder has a workflow.
  flow?: true;
  // It runs on another computer.
  elsewhere?: true;
};

export type DesignWorld = Omit<base.World, "kind" | "run"> & {
  kind: DesignKind & Pick<Kind, "final" | "answers" | "elsewhere">;
  run?: Run;
  // The versions of the design and of the opinion in the worktree. Absent without a file.
  file?: number;
  heard?: number;
  // How many texts there were.
  texts: number;
  // Whose key each check has.
  keys: Record<string, string>;
  // How the last check saw it.
  view?: ShownDesign;
  // The tool confirms no start.
  refuses?: true;
  // Its builder does the work, so the workflow or the agent itself says the rest.
  isBuilt?: true;
};

export const now = () => base.now() as unknown as DesignWorld;
export const load = (world: DesignWorld) =>
  base.load(world as unknown as base.World);
export const set = (more: Partial<DesignWorld>) => load({ ...now(), ...more });
const { at, strict } = base;
const { uuid } = team;

export const designId = uuid(230);
export const opinionId = uuid(231);
const builderId = base.runId;
const path = "specs/a-task.md";

export const design = (world = now()) => world.designs[0];
const change = (more: Partial<Design>) =>
  set({ designs: [team.clean({ ...design(), ...more })] });

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

// As `openDesigns` keeps it, without a file.
const designs = strict<Stores["designs"]>("designs", {
  get: (id: string) => now().designs.find((d) => d.id === id),
  ofWork: (id: string) => now().designs.find((d) => d.build.requestId === id),
  all: () => now().designs,
  latest: () => now().designs,
  setEnd: (_: string, end?: Design["end"]) => change({ end }),
  change: (_: string, values: Partial<Design>) => change(values),
  addBlock(_: string, value: Block) {
    if (design().end?.kind !== "stopped")
      change({ blocks: [...(design().blocks ?? []), value] });
  },
  changeBlock(_: string, seen: Block, value: Block, byOwner = false) {
    const { blocks, end, restored } = design();
    if (end?.kind === "stopped" || !same(blocks?.at(-1), seen)) return false;
    change({
      blocks: [...blocks!.slice(0, -1), value],
      restored: byOwner ? undefined : restored,
    });
    return true;
  },
  setWaits: (_: string, waits?: Design["waits"]) => change({ waits }),
});

const known = base.stores;
export const stores = strict<Stores>("stores", {
  ...{ workflows: known.workflows, projects: known.projects },
  ...{ bots: known.bots, plans: known.plans, limits: known.limits },
  team: known.team,
  ...{ quotas: known.quotas, roadmaps: known.roadmaps },
  splits: known.splits,
  ...{ lessons: known.lessons, bugTests: known.bugTests },
  ...{ garden: known.garden, branches: known.branches },
  ...{ compass: known.compass, merges: known.merges, local: known.local },
  ...{ talks: known.talks, written: known.written, designs },
  completions: known.completions,
  checks: strict("checks", {
    merging: known.checks.merging,
    mergingOf: known.checks.mergingOf,
    answering: known.checks.answering,
    approving: () => chosen(now().kind.lead),
    saveKey: (id: string, hash: string) =>
      set({ keys: { ...now().keys, [hash]: id } }),
  }),
});

const textOf = (version: number) => ({
  text: `# Design ${version}`,
  version: `v${version}`,
});

// Stands for the tool. A design adds what `launch` does around a start: a look without a start,
// and the record of the design just before it.
const start: Outside["startAgent"] = async (...all) => {
  const request = all[8] as ApprovedLaunch;
  const how = (all[9] ?? {}) as HowDesigned & {
    check?: boolean;
    design?: { keep?: () => () => void; refuse?: () => Promise<string> };
  };
  if (how.check) return { status: 200, body: { title: "A task" } } as never;
  if (now().refuses)
    return { status: 502, body: { error: "The tool did not confirm it." } };
  const refused = await how.design?.refuse?.();
  if (refused) return { status: 409, body: { error: refused } };
  const undo = how.design?.keep?.();
  const answer = await base.outside.startAgent(...all);
  if (answer.status !== 200) {
    undo?.();
    return answer;
  }
  const { requestId, workflow, worktreeId } = request;
  if (worktreeId)
    set({
      launches: now().launches.map((l) =>
        l.requestId === requestId ? { ...l, workspaceId: worktreeId } : l,
      ),
    });
  if (workflow)
    set({
      run: {
        ...{ id: requestId, projectId: team.projectId, title: "A task" },
        ...{ taskId: request.taskId, botId: uuid(1), createdAt: at() },
        ...{ corrects: "all", next: workflow },
        state: { kind: "waiting", step: "code" },
      } as Run,
    });
  return answer;
};

const outsideOf = {
  launch: start,
  isGone: async () => false,
  readSpec: async (_disk: unknown, _: string, name: string) => {
    const version = name === path ? now().file : now().heard;
    return version === undefined
      ? { reason: "There is no file of the design." }
      : textOf(version);
  },
};

const services = base.services;
const directory = async () => base.catalog();

export function createEngines() {
  const designEngine = createDesigns(
    ...([services, stores, base.linkedAgents, directory] as const),
    ...([
      base.overview,
      (_: unknown, prompt: string) => prompt,
      () => "",
    ] as const),
    outsideOf as unknown as NonNullable<Parameters<typeof createDesigns>[7]>,
  );
  const workflowEngine = base.createEngine({
    ...{ stores, designers: designEngine },
    does: { ...base.outside, startAgent: start },
  });
  const approvalEngine = createApprovals(
    ...([services, stores, designEngine, workflowEngine] as const),
    ...([base.linkedAgents, () => "http://127.0.0.1:1", outsideOf] as const),
  );
  return { approvalEngine, designEngine, workflowEngine };
}

export type Engines = ReturnType<typeof createEngines>;

export async function check(engines = createEngines()) {
  const { approvalEngine, designEngine, workflowEngine } = engines;
  await approvalEngine.tick(directory);
  await workflowEngine.tick(directory);
  const view = await designEngine
    .view(designId, base.catalog())
    .catch(() => undefined);
  set({ view });
}

const launchOf = (
  requestId: string,
  profile: ApprovedLaunch["profile"],
  bot: number,
) =>
  ({
    ...{ requestId, orchestrator: "paseo", projectId: team.projectId },
    ...{ taskId: "example/app#1", profile, provider: "codex" },
    ...{ account: "codex", instructions: "", prompt: "Do it." },
    computer: base.other.elsewhere(),
    bot: { id: uuid(bot), instructions: "Be brief." },
  }) as ApprovedLaunch;

export const challenge = (version: string) => ({
  ...launchOf(opinionId, "challenger", 2),
  requestId: base.newId(),
  design: { kind: "challenge" as const, version },
});

const recordOf = (requestId: string, profile: Assignment["profile"]) =>
  team.clean({
    ...{ requestId, projectId: team.projectId, taskId: "example/app#1" },
    ...{ profile, orchestrator: "paseo", provider: "codex", account: "codex" },
    ...{ status: "started", createdAt: at(), agentId: "agent-" + requestId },
    ...{ workspaceId: team.tree, botId: uuid(1) },
    computer: base.other.elsewhere(),
  }) as Assignment;

// Its Architect just started.
export function begin(kind: DesignKind) {
  base.begin({
    name: kind.name,
    final: kind.lead ? "you" : undefined,
    answers: kind.answers,
    elsewhere: kind.elsewhere,
  });
  const request = launchOf(builderId, "auto", 1);
  const workflow = stepsAfter(request, {
    workflow: followedBy(onGitHub, [workflowOf({ name: "" })]),
    ...{ bots: botsOf({ name: "" }), project: onGitHub, base: "main" },
    comments: { account: "sample-owner", audience: "public" },
    ids: { open: uuid(202), review: {}, final: {}, conflicts: [] },
  } as unknown as Parameters<typeof stepsAfter>[1]);
  const build: ApprovedLaunch = {
    ...{ ...request, design: { kind: "follow" } },
    workflow: kind.flow ? workflow : undefined,
  };
  set({
    ...{ run: undefined, texts: 0, keys: {} },
    launches: [recordOf(designId, "architect")],
    agents: [
      {
        ...{ id: "agent-" + designId, launchId: designId, job: designId },
        ...{ status: "running", updatedAt: at(), completed: false, said: "" },
      },
    ],
    designs: [
      team.clean<Design>({
        ...{ id: designId, projectId: team.projectId, title: "A task" },
        ...{ taskId: "example/app#1", path, createdAt: at(), build },
        ...{ bots: [], checks: [] },
      } as unknown as Design),
    ],
    kind: { ...now().kind, ...kind },
  });
}

// Only its builder goes on. It is an agent of its own, or its workflow has its own tests.
function isLeft(world: DesignWorld) {
  const { end, returns = [] } = design(world);
  return (
    (end?.kind === "skipped" &&
      world.launches.some((l) => l.requestId === builderId)) ||
    (!!world.run && !!returns.at(-1)?.failed)
  );
}

export const isOver = (world: DesignWorld) =>
  !!world.isBuilt || design(world).end?.kind === "stopped" || isLeft(world);

// The page says it, or an agent waits for a permission in its tool.
export const waitsForOwner = (world = now()) =>
  isOver(world) ||
  (!!world.view && needsReview(world.view)) ||
  world.agents.some((a) => a.status === "waiting") ||
  // Its builder has the design, and did not bring it back.
  (!!design(world).end &&
    !openReturn(design(world).returns, (id) =>
      world.launches.some((l) => l.requestId === id),
    ) &&
    world.launches.some((l) => l.requestId === builderId)) ||
  // The workflow of its builder says it, or its own limit ends it.
  (!!world.run &&
    (world.run.state.kind !== "waiting" || !!world.run.state.you));

const roles: Record<string, string> = {
  [designId]: "designer",
  [builderId]: "builder",
};

export function keyOf(world = now()) {
  const { agents, file, heard, launches, run } = world;
  if (isOver(world))
    return JSON.stringify(["over", design(world).end?.kind, !!world.isBuilt]);
  const all = design(world);
  const { blocks = [], checks = [], end, opinions = [], returns = [] } = all;
  const isStarted = (id?: string) =>
    !!id && launches.some((l) => l.requestId === id);
  const versions = new Map<string, number>();
  const versionOf = (version?: string | number) => {
    if (version === undefined) return;
    const name = typeof version === "number" ? `v${version}` : version;
    if (!versions.has(name)) versions.set(name, versions.size);
    return versions.get(name);
  };
  const last = checks.at(-1);
  const back = returns.at(-1);
  const opinion = opinions.at(-1);
  const open = openBlock({ blocks });
  const jobOf = (job: string) => {
    if (job === last?.id) return "check";
    if (job === last?.sent) return "changes";
    if (job === back?.id) return "return";
    if (job === back?.go) return "go";
    if (job === opinion?.id) return "opinion";
    if (job === opinion?.message) return "opinion sent";
    if (job === open?.block.id) return "look";
    // An answer to one of these changes nothing any more.
    if (checks.some((c) => c.id === job)) return "old check";
    if (blocks.some((b) => b.id === job)) return "old look";
    return roles[job] ? "first" : "other";
  };
  return JSON.stringify({
    file: versionOf(file),
    end: end && [
      end.kind,
      "version" in end && versionOf(end.version),
      "by" in end && end.by,
    ],
    check: last && [
      ...[versionOf(last.version), last.answer?.kind, !!last.asked],
      ...[isStarted(last.id), !!last.sent, isStarted(last.sent)],
      stateOf(last.later),
    ],
    later: all.later && [versionOf(all.later.version), stateOf(all.later)],
    // Its one time is used.
    late: wentLate({ id: builderId }, { ofWork: () => all }, isStarted),
    byYou: all.build.workflow?.final?.byYou,
    changes: Math.min(changesOf(checks), 2),
    return: back && [
      ...[versionOf(back.version), !!back.failed, back.settled],
      ...[isStarted(back.id), !!back.go, isStarted(back.go)],
    ],
    returns: Math.min(returns.filter((r) => isStarted(r.id)).length, 2),
    opinion: opinion && [
      ...[versionOf(opinion.version), heard, isStarted(opinion.message)],
    ],
    block: open && [
      ...[open.state.kind, open.block.failed, !!open.block.asked],
      ...[open.block.events.at(-1)?.kind, isStarted(open.block.id)],
      stateOf(open.block.later),
    ],
    asked: Math.min(
      blocks.filter((b) => b.events.some((e) => e.kind === "sent")).length,
      3,
    ),
    talked: launches.some((l) => l.profile === "task-lead"),
    view: world.view && [
      ...[world.view.state.kind, world.view.decides, !!world.view.stuck],
      ...[world.view.opinion?.state?.kind, "asks" in world.view.state],
    ],
    run: run && [run.state.kind, "you" in run.state && run.state.you],
    // What an agent did for something else is over.
    agents: agents.flatMap((a) => {
      const job = jobOf(a.job);
      const role = roles[a.launchId!];
      return role || isWorking(a) || !/^o(ld|ther)/.test(job)
        ? [[role, job, a.status, a.completed, !!a.asks, role && a.said]]
        : [];
    }),
  });
}

// How the key uses each field, as in `forever-tables.fixture.ts`.
type Field = "same" | "compared" | "counted" | "left out";

export const designFields = covers<keyof Design>()({
  id: "left out",
  projectId: "left out",
  taskId: "left out",
  title: "left out",
  path: "left out",
  createdAt: "left out",
  build: "left out",
  always: "left out",
  byHand: "left out",
  chooses: "left out",
  direction: "left out",
  bots: "left out",
  opinions: "compared",
  blocks: "counted",
  waits: "left out",
  restored: "left out",
  rules: "left out",
  corrects: "left out",
  early: "left out",
  checks: "counted",
  returns: "counted",
  hold: "left out",
  later: "same",
  end: "same",
} satisfies Record<keyof Design, Field>);

export const checkFields = covers<keyof DesignCheck>()({
  id: "compared",
  version: "compared",
  at: "left out",
  answer: "same",
  sent: "compared",
  asked: "same",
  askedAt: "left out",
  later: "same",
  unanswered: "left out",
} satisfies Record<keyof DesignCheck, Field>);

export const returnFields = covers<keyof DesignReturn>()({
  id: "compared",
  at: "left out",
  reason: "left out",
  version: "compared",
  go: "compared",
  failed: "same",
  settled: "same",
} satisfies Record<keyof DesignReturn, Field>);

// What a world has when a story reached the line, or a part of the name of the event.
export type Line<W> = ((world: W) => boolean) | string | { left: string };
type Reached = Line<DesignWorld>;

const shows =
  (kind: DesignState["kind"]) =>
  ({ view }: DesignWorld) =>
    view?.state.kind === kind;

export const designStates = covers<DesignState["kind"]>()({
  working: shows("working"),
  review: shows("review"),
  missing: shows("missing"),
  approved: shows("approved"),
  skipped: shows("skipped"),
  stopped: (world) => design(world).end?.kind === "stopped",
} satisfies Record<DesignState["kind"], Reached>);

const thinks =
  (kind: OpinionState["kind"]) =>
  ({ view }: DesignWorld) =>
    view?.opinion?.state?.kind === kind;

export const opinionStates = covers<OpinionState["kind"]>()({
  working: thinks("working"),
  ready: thinks("ready"),
  missing: thinks("missing"),
} satisfies Record<OpinionState["kind"], Reached>);

const lastCheck = (world: DesignWorld) => design(world).checks?.at(-1);
const isSent = ({ launches }: DesignWorld, id?: string) =>
  launches.some((l) => l.requestId === id);

export const designSteps = covers<DesignStep["kind"]>()({
  you: (world) => !!world.view && needsReview(world.view),
  // It has no place yet, or the text is new.
  ask: (world) => !!lastCheck(world) && !isSent(world, lastCheck(world)?.id),
  reading: (world) => {
    const last = lastCheck(world);
    return !!last && !last.answer && isSent(world, last.id);
  },
  send: (world) => !!lastCheck(world)?.sent,
  start: (world) => {
    const { end } = design(world);
    return end?.kind === "approved" && end.by === "lead";
  },
} satisfies Record<DesignStep["kind"], Reached>);

export const designVerdicts = covers<DesignVerdict["answer"]>()({
  approve: "reading the design, approves it",
  change: "reading the design, asks for a change",
  ask: "reading the design, asks the owner",
} satisfies Record<DesignVerdict["answer"], Reached>);

export const designRequests = covers<DesignRequest["type"]>()({
  start: { left: "each story begins with it" },
  approve: "the owner approves it",
  skip: "the owner skips the design",
  change: "the owner asks for a change",
  stop: "the owner stops the design",
  challenge: "the owner asks for a second opinion",
  send: "the owner sends the second opinion",
  open: { left: "it only shows the file" },
} satisfies Record<DesignRequest["type"], Reached>);

export const lines = {
  ...{ designStates, opinionStates, designSteps },
  ...{ designVerdicts, designRequests },
} as Record<string, Record<string, Reached>>;
