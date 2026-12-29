// What an agent proposes to the owner about a project, from its start to the pull request
// that has what the owner accepted. Each kind brings its own store, words and answers.
import { randomBytes } from "node:crypto";
import { codeName } from "../services/index.ts";
import { launchBranch, launchPrompt } from "../shared/launch.ts";
import { type Bot } from "../shared/schema/bots.ts";
import {
  type ApprovedLaunch,
  type LaunchRequest,
} from "../shared/schema/launch.ts";
import { type Lesson } from "../shared/schema/lessons.ts";
import { type ProfileId } from "../shared/schema/profiles.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type ProposalState } from "../shared/schema/proposals.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { type Planning } from "./launch-planning.ts";
import { launch } from "./launch.ts";
import { hashOf } from "./leads.ts";
import { findLinked } from "./linked.ts";
import { type Catalog, type Directory } from "./orchestrators/index.ts";
import { Refusal } from "./refusal.ts";
import { ok, refuse, type Answer } from "./route.ts";
import { type Services } from "./services.ts";
import { type Held } from "./slots.ts";
import { explain } from "./sources/problems.ts";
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
};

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
  { address, directory, projectSnapshot, services, stores }: Proposing,
  request: LaunchRequest,
  project: DuckyProject,
  catalog: Catalog,
  planning: Pick<Planning, "askedAt" | "gate" | "planned" | "readyAt">,
  fill: (prompt: string, address: string, key: string) => string,
): Promise<Answer> {
  const { bots, checks, designs, projects, workflows } = stores;
  const approved: ApprovedLaunch = {
    ...request,
    prompt: launchPrompt(request, {
      ...{ agents: [], errors: {}, issues: [], prs: [], tasks: [] },
      projects: [project],
    }),
  };
  const complete: Planning = {
    ...{ ...planning, learns: true, approvedBot: true },
    fill(prompt) {
      const key = randomBytes(32).toString("base64url");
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

type Item = {
  id: string;
  projectId: string;
  createdAt: string;
};

type Kind<T extends Item, Refused extends { id: string }> = {
  // The turn of a project. Two requests about one project wait for each other.
  name: string;
  use: ProfileId;
  store: {
    get(id: string): T | undefined;
    // The latest first.
    of(projectId: string): T[];
    add(value: T): void;
    remove(id: string): void;
    // Changes nothing when it is not in one of these states any more.
    change(
      id: string,
      from: ProposalState["kind"][],
      value: Partial<Omit<T, "id">>,
      more?: { refused?: Refused[]; forget?: string[] },
    ): boolean;
    refusedOf(projectId: string): Refused[];
  };
  botOf: (bots: Bot[] | undefined, sourceId: string) => Bot | undefined;
  // Completes the prompt just before the start.
  fill: (prompt: string, address: string, key: string, value: T) => string;
  // What the store keeps once the owner decided: the refusals, and those to forget.
  decided: (value: T) => { refused: Refused[]; forget: string[] };
  // The refusals that only Apply kept.
  undone: (value: T) => string[];
  // Everything that the owner decides about. Apply refuses it once it changed.
  parts: (value: T) => { id: string }[];
  // Why it cannot be applied yet.
  problem: (value: T | undefined) => string | undefined;
  // What the launch that writes it gets.
  written: (value: T) => {
    value: Lesson;
    fill?: (prompt: string) => string;
  };
  texts: {
    gone: string;
    // Another one would hide what the owner accepted.
    works: string;
    left: string;
    unchecked: string;
    writing: string;
    changed: string;
    has: (pull: number) => string;
  };
};

export function createProposals<
  T extends Item & { state: ProposalState<Refused> },
  Refused extends { id: string },
>(deps: Proposing, kind: Kind<T, Refused>) {
  const { directory, services, stores, turnOf } = deps;
  const { bots, checks, projects, workflows } = stores;
  const { store, texts } = kind;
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
    let held: Held | undefined;
    const planning = {
      ...(queued
        ? {
            planned: true as const,
            readyAt: state.kind === "waiting" ? state.queue?.since : undefined,
          }
        : { askedAt: now() }),
      gate() {
        const refusal = queued?.gate();
        if (refusal) return refusal;
        held = queued?.held();
        if (held) return held.note;
        // Its key opens nothing before this. A tool can ask a second time.
        return store.change(id, ["waiting", "working"], {
          ...begins,
          ...stateOf({ kind: "working" }),
        })
          ? undefined
          : "It was cancelled.";
      },
    };
    starting.add(id);
    try {
      const answer = await startAlone(
        ...([deps, requestOf(id, project.id, bot), project, catalog] as const),
        planning,
        (prompt, address, key) => kind.fill(prompt, address, key, value),
      );
      return held ?? answer;
    } finally {
      starting.delete(id);
      // Nothing started, so it waits again.
      if (!projects.assignment(id))
        store.change(id, ["working"], stateOf(state));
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

  // The pull request that has what the owner accepted, unless it was closed without a merge.
  async function pullWith(launch: string, project: DuckyProject) {
    const branch = launchBranch(launch);
    const known = workflows.run(launch)?.pull;
    try {
      const items = known
        ? [known.number]
        : // The tool can add a number to the name.
          [
            branch,
            ...(await services.git.branchesOf(project.sourceId, branch)),
          ];
      const found = await Promise.all(
        services.readOutcomes(project.repository, items, "fresh").values(),
      );
      return found.flat().find((p) => p.state !== "CLOSED");
    } catch (error) {
      throw new Refusal(
        502,
        texts.unchecked + " " + explain(codeName(project.repository), error),
      );
    }
  }

  // Whether an agent goes on with what the owner accepted.
  async function isWriting(launch: string, catalog: Catalog) {
    const { kind } = await turnOf(projects.assignment(launch), catalog);
    return (
      kind === "working" || workflows.run(launch)?.state.kind === "waiting"
    );
  }

  // Why another one would hide what no pull request has yet.
  async function unwritten(
    { state }: Pick<T, "state">,
    project: DuckyProject,
    catalog: Catalog,
  ) {
    if (state.kind !== "applied") return;
    if (await pullWith(state.launch, project)) return;
    return (await isWriting(state.launch, catalog)) ? texts.works : texts.left;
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
      stateOf({ kind: "closed", at: now() }),
      value.state.kind === "proposed" ? { refused } : {},
    )
      ? ok()
      : refuse(409, texts.gone);
  }

  // Shows the proposals again after the agent that wrote them stopped.
  async function reopen(id: string): Promise<Answer> {
    const value = store.get(id);
    const project = projects.list().find((p) => p.id === value?.projectId);
    if (value?.state.kind !== "applied" || !project)
      return refuse(409, texts.gone);
    const { at, launch, refused } = value.state;
    if (await isWriting(launch, await directory()))
      return refuse(409, texts.writing);
    const pull = await pullWith(launch, project);
    if (pull) return refuse(409, texts.has(pull.number));
    const { state } = store.get(id) ?? {};
    if (state?.kind !== "applied" || state.launch !== launch)
      return refuse(409, texts.gone);
    store.change(id, ["applied"], stateOf({ kind: "proposed", at }), {
      refused,
      forget: kind.undone(value),
    });
    // Nobody can resume it beside the next one.
    workflows.dismiss(launch);
    return ok();
  }

  // What the launch of the agent that writes what the owner accepted needs.
  function applying(
    id: string,
    launchId: string,
  ): Pick<Planning, "gate" | "lesson"> {
    const value = store.get(id);
    if (!value) return {};
    const parts = JSON.stringify(kind.parts(value));
    return {
      gate() {
        const known = store.get(id);
        const state = known?.state;
        // A tool can ask a second time.
        if (state?.kind === "applied" && state.launch === launchId) return;
        return (
          kind.problem(known) ??
          (JSON.stringify(kind.parts(known!)) === parts
            ? undefined
            : texts.changed)
        );
      },
      lesson: {
        ...kind.written(value),
        keep() {
          const own = new Set(kind.parts(value).map((part) => part.id));
          const refused = store
            .refusedOf(value.projectId)
            .filter((r) => own.has(r.id));
          store.change(
            id,
            ["proposed"],
            stateOf({
              ...{ kind: "applied", at: now(), launch: launchId },
              refused,
            }),
            kind.decided(value),
          );
          return () =>
            void store.change(id, ["applied"], stateOf(value.state), {
              refused,
              forget: kind.undone(value),
            });
        },
      },
    };
  }

  return {
    ...{ applying, begin, close, follow, isWriting, pullWith, reopen },
    ...{ requestOf, start, turn, unwritten, working },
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
