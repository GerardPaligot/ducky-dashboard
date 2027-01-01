// What an agent proposes to the owner about a project, from its start to the pull request
// that has what the owner accepted. Each kind brings its own store, words and answers.
import { launchPrompt } from "../shared/launch.ts";
import { type Bot } from "../shared/schema/bots.ts";
import {
  type ApprovedLaunch,
  type LaunchRequest,
} from "../shared/schema/launch.ts";
import { type ProfileId } from "../shared/schema/profiles.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type ProposalState } from "../shared/schema/proposals.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { type Planning } from "./launch-planning.ts";
import { launch } from "./launch.ts";
import { hashOf, newKey } from "./leads.ts";
import { runsOn } from "./located.ts";
import { findLinked } from "./linked.ts";
import { type Catalog, type Directory } from "./orchestrators/index.ts";
import { createWriting, type Item, type Writing } from "./proposals-writing.ts";
import { type Reading } from "./reading.ts";
import { ok, refuse, type Answer } from "./route.ts";
import { type Services } from "./services.ts";
import { type Held } from "./slots.ts";
import { type Stores } from "./storage/index.ts";
import { type createWorkflows } from "./workflows.ts";
import { alone } from "./worktrees.ts";

export const now = () => new Date().toISOString();

export type Proposing = {
  services: Services;
  stores: Pick<
    Stores,
    "bots" | "checks" | "designs" | "projects" | "workflows"
  >;
  turnOf: ReturnType<typeof createWorkflows>["turnOf"];
  directory: Directory;
  projectSnapshot: (
    project: DuckyProject,
    catalog: Catalog,
  ) => Promise<Snapshot>;
  address: () => string;
  reading: Reading;
};

// Until when an agent that answered read the merged pull requests. Never the time of now,
// because the next one would then skip for ever those that this one did not read.
export const readAfter = (
  pulls: { mergedAt: string }[],
  earlier: { read?: string }[],
) =>
  (pulls.length
    ? pulls.map((p) => p.mergedAt)
    : earlier.flatMap((e) => e.read ?? [])
  )
    .sort((a, b) => Date.parse(b) - Date.parse(a))
    .at(0) ?? "1970-01-01T00:00:00Z";

export const requestFor = (
  use: ProfileId,
  id: string,
  projectId: string,
  { id: botId, instructions, settings }: Bot,
): LaunchRequest => ({
  ...{ requestId: id, projectId, profile: use },
  ...{ ...settings, bot: { id: botId, instructions }, instructions: "" },
});

// Starts one agent that only Ducky starts, with a key that opens only its own address.
export async function startAlone(
  { address, directory, projectSnapshot, reading, services, stores }: Proposing,
  request: LaunchRequest,
  project: DuckyProject,
  catalog: Catalog,
  planning: Pick<Planning, "askedAt" | "gate" | "planned" | "readyAt">,
  fill: (prompt: string, address: string, key: string) => string,
  // What it reads, for one that can use the reading folder.
  commit?: string,
): Promise<Answer> {
  const { bots, checks, designs, projects, workflows } = stores;
  const placed = { ...request, ...runsOn(projects, project) };
  const approved: ApprovedLaunch = {
    ...placed,
    prompt: launchPrompt(placed, {
      ...{ agents: [], errors: {}, prs: [], tasks: [] },
      projects: [project],
    }),
  };
  const complete: Planning = {
    ...{ ...planning, learns: true, approvedBot: true },
    reading: commit
      ? (asked, start) => reading.use({ ...asked, commit }, start)
      : undefined,
    fill(prompt) {
      const key = newKey();
      checks.saveKey(request.requestId, hashOf(key));
      return fill(prompt, address(), key);
    },
  };
  // Two new worktrees at once can fail on the lock of the Git config.
  return alone("start " + project.sourceId, () =>
    launch(
      ...([services, projects, bots, workflows, designs] as const),
      ...([catalog, directory, projectSnapshot] as const),
      ...([approved, complete] as const),
    ),
  );
}

// Why its agent will not answer any more. Undefined while it can.
export function whyOver(
  found: Awaited<ReturnType<Proposing["turnOf"]>>,
): string | undefined {
  if (found.kind === "none") return "The start was interrupted.";
  if (
    found.kind === "lost" &&
    (found.gone || !found.hidden || found.hidden.kind === "missing")
  )
    return found.reason;
  if ((found.kind === "done" || found.kind === "unsure") && found.rested)
    return "The agent ended without an answer that Ducky can read.";
}

// Starts such an agent, and marks what it works on just before. `Held` when that has to go on
// waiting for its place or for its account.
export async function startMarked(
  deps: Proposing,
  request: LaunchRequest,
  project: DuckyProject,
  catalog: Catalog,
  {
    begins,
    commit,
    fill,
    gives,
    queued,
  }: {
    // Its key opens nothing before this. A tool can ask a second time. False when it is over.
    begins: () => boolean;
    // Nothing started, so it waits again.
    gives: () => void;
    // What it reads, for one that can use the reading folder.
    commit?: string;
    fill: (prompt: string, address: string, key: string) => string;
    // Only for one that starts without a click.
    queued?: {
      gate?: () => string | undefined;
      held: () => Held | undefined;
      since?: string;
    };
  },
): Promise<Held | Answer> {
  let held: Held | undefined;
  const planning = {
    ...(queued
      ? { planned: true as const, readyAt: queued.since }
      : { askedAt: now() }),
    gate() {
      const refusal = queued?.gate?.();
      if (refusal) return refusal;
      held = queued?.held();
      if (held) return held.note;
      return begins() ? undefined : "It was cancelled.";
    },
  };
  try {
    const answer = await startAlone(
      ...([deps, request, project, catalog, planning, fill] as const),
      commit,
    );
    return held ?? answer;
  } finally {
    if (!deps.stores.projects.assignment(request.requestId)) gives();
  }
}

type Kind<T extends Item, Refused extends { id: string }> = Writing<
  T,
  Refused
> & {
  // The turn of a project. Two requests about one project wait for each other.
  name: string;
  use: ProfileId;
  store: {
    // The latest first.
    of(projectId: string): T[];
    add(value: T): void;
    remove(id: string): void;
  };
  botOf: (bots: Bot[] | undefined, sourceId: string) => Bot | undefined;
  // Completes the prompt just before the start.
  fill: (prompt: string, address: string, key: string, value: T) => string;
  // The commit that its answer is checked against. Without one, the latest.
  commitOf?: (begins: Partial<Omit<T, "id">>) => string | undefined;
};

export function createProposals<
  T extends Item & { state: ProposalState<Refused> },
  Refused extends { id: string },
>(deps: Proposing, kind: Kind<T, Refused>) {
  const { directory, reading, stores, turnOf } = deps;
  const { bots, checks, projects } = stores;
  const { store, texts } = kind;
  const writing = createWriting(deps, kind);
  // Those whose agent starts now.
  const starting = new Set<string>();

  const turn = <R>(projectId: string, work: () => Promise<R>) =>
    alone(`${kind.name} ${projectId}`, work);

  const stateOf = (state: ProposalState<Refused>) =>
    ({ state }) as Partial<Omit<T, "id">>;

  const requestOf = (id: string, projectId: string, bot: Bot) =>
    requestFor(kind.use, id, projectId, bot);

  // Starts the agent of one that waits. `begins` is saved when it starts to work. `Held`
  // when it has to go on waiting for its place or for its account.
  async function start(
    value: T,
    project: DuckyProject,
    catalog: Catalog,
    bot: Bot,
    begins: Partial<Omit<T, "id">>,
    // Only for one that starts without a click.
    queued?: {
      gate: () => string | undefined;
      held: () => Held | undefined;
    },
  ): Promise<Held | Answer> {
    const { id, state } = value;
    starting.add(id);
    try {
      const commit = kind.commitOf?.(begins) ?? (await reading.latest(project));
      return await startMarked(
        ...([deps, requestOf(id, project.id, bot), project, catalog] as const),
        {
          begins: () =>
            !!store.change(id, ["waiting", "working"], {
              ...begins,
              ...stateOf({ kind: "working" }),
            }),
          gives: () => void store.change(id, ["working"], stateOf(state)),
          commit,
          fill: (prompt, address, key) =>
            kind.fill(prompt, address, key, value),
          queued: queued && {
            ...queued,
            since: state.kind === "waiting" ? state.queue?.since : undefined,
          },
        },
      );
    } finally {
      starting.delete(id);
    }
  }

  // Adds the one that the owner clicked, and starts its agent. Without an agent, it goes.
  async function begin(
    value: T,
    project: DuckyProject,
    catalog: Catalog,
    bot: Bot,
    begins: Partial<Omit<T, "id">>,
  ): Promise<Answer> {
    store.add(value);
    const answer = await start(value, project, catalog, bot, begins).catch(
      (error: unknown) => {
        if (!projects.assignment(value.id)) store.remove(value.id);
        throw error;
      },
    );
    if ("note" in answer) throw Error("Only one without a click waits");
    if (answer.status !== 200) store.remove(value.id);
    return answer.status === 200 ? ok() : answer;
  }

  // Follows the agent of one that works.
  async function follow({ id }: Pick<T, "id">, catalog: Catalog) {
    if (starting.has(id)) return;
    const reason = whyOver(await turnOf(projects.assignment(id), catalog));
    // An answer that came meanwhile wins.
    if (reason)
      store.change(
        id,
        ["working"],
        stateOf({ kind: "stopped", at: now(), reason }),
      );
  }

  const working = (id: string) => {
    const value = store.get(id);
    const project =
      value?.state.kind === "working" &&
      projects.list().find((p) => p.id === value.projectId);
    return project ? { value: value!, project } : undefined;
  };

  async function close(id: string): Promise<Answer> {
    const value = store.get(id);
    if (!value) return refuse(404, texts.gone);
    if (value.state.kind === "closed") return ok();
    const busy = "Its agent still works. Stop that agent first.";
    if (starting.has(value.id)) return refuse(409, busy);
    if (value.state.kind === "working") {
      const found = await turnOf(
        projects.assignment(value.id),
        await directory(),
      );
      // Without its tool, nobody can stop it, and this ends its key.
      if (found.kind === "working" && !found.unread) return refuse(409, busy);
    }
    const { refused } = kind.decided(value);
    // Proposals that came meanwhile stay, because the owner did not see them.
    return store.change(
      value.id,
      [value.state.kind],
      stateOf({
        ...{ kind: "closed", at: now() },
        launch: value.state.kind === "applied" ? value.state.launch : undefined,
      }),
      value.state.kind === "proposed" ? { refused } : {},
    )
      ? ok()
      : refuse(409, texts.gone);
  }

  return {
    ...writing,
    ...{ begin, close, follow, requestOf, start, turn, working },
    isStarting: (id: string) => starting.has(id),
    // The project, and who works for it, or why nothing can start.
    prepare(catalog: Catalog, projectId: string) {
      const project = findLinked(projects, catalog, projectId);
      if ("status" in project) return project;
      return { project, bot: kind.botOf(bots.list(), project.sourceId) };
    },
    find(key: string): string | undefined {
      const id = checks.ownerOf(hashOf(key));
      return id && working(id) ? id : undefined;
    },
  };
}
