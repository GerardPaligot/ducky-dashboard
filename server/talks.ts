// Which agent is the conversation of which task, and what the pages see of it.
import { codeName } from "../services/index.ts";
import { isOver as hasEnded } from "../shared/completions.ts";
import { justLaunched, launchBranch } from "../shared/launch.ts";
import { type Agent } from "../shared/schema/agents.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type ShownTalk, type Talk } from "../shared/schema/talks.ts";
import { type TalkKey } from "./access.ts";
import { unlinked } from "./chats.ts";
import { hashOf } from "./leads.ts";
import { accessTo } from "./linked.ts";
import { silence } from "./messages.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { type Services } from "./services.ts";
import { type Outcome } from "./sources/roles.ts";
import { type Stores } from "./storage/index.ts";
import { workAt } from "./works.ts";

type Known = Pick<
  Stores,
  "completions" | "designs" | "projects" | "talks" | "workflows"
>;

const later = (a: Assignment, b: Assignment) =>
  Date.parse(b.createdAt) >= Date.parse(a.createdAt) ? b : a;

// The task was merged or stopped, or another agent began it again.
function isOver(
  { completions, designs, projects, talks, workflows }: Known,
  talk: Talk,
) {
  const run = workflows.run(talk.work);
  // A task without a pull request goes on until it is completed.
  const ending = completions.get(talk.work);
  if ((!run || run.dismissed) && ending?.events.length) return hasEnded(ending);
  // Its builder did not start, so nothing else can say that it is over.
  const design = projects.assignment(talk.work)
    ? undefined
    : designs.ofWork(talk.work);
  if (design)
    return (
      design.end?.kind === "stopped" ||
      designs
        .all()
        .some(
          (d) =>
            d.taskId === design.taskId &&
            Date.parse(d.createdAt) > Date.parse(design.createdAt),
        )
    );
  if (run || talk.workflow) return !run || !!run.dismissed;
  if (talk.merged) return true;
  const isNewer = (other: { taskId?: string; projectId: string }, at: string) =>
    !!talk.taskId &&
    other.taskId === talk.taskId &&
    other.projectId === talk.projectId &&
    Date.parse(at) > Date.parse(talk.at);
  return (
    workflows.runs().some((r) => isNewer(r, r.createdAt)) ||
    talks.list().some((t) => t.work !== talk.work && isNewer(t, t.at))
  );
}

// The conversation of this work, as long as Ducky and the owner can use it.
export function liveTalk(stores: Known, work: string) {
  const talk = stores.talks.last(work);
  return talk && !isOver(stores, talk) ? talk : undefined;
}

export const notChecked = `Ducky could not check on ${codeName()} if this task is over. Try again in a minute.`;

const isMerged = (found: Outcome[]) =>
  found.some((p) => p.state === "MERGED") &&
  !found.some((p) => p.state === "OPEN");

// Whether this work was merged, and its conversation is over then. The run of a workflow
// says it itself. Rejects when the code service does not answer.
export async function wasMerged(
  stores: Known,
  { readOutcomes }: Pick<Services, "readOutcomes">,
  work: string,
  { repository }: Pick<DuckyProject, "repository">,
) {
  const { talks } = stores;
  if (workAt(stores, work)) return false;
  const last = talks.last(work);
  if (last?.merged) return true;
  const branch = launchBranch(work);
  const merged = isMerged(
    await readOutcomes(repository, [branch]).get(branch)!,
  );
  if (merged && last) talks.end(last.id);
  return merged;
}

// The conversation that this key belongs to, as long as its task is not over. `find` in
// `server/deeds.ts` refuses the one of an earlier conversation.
export function findTalk(stores: Known, key: string): TalkKey | undefined {
  const talk = stores.talks.ownerOf(hashOf(key));
  return talk && liveTalk(stores, talk.work)
    ? { talkId: talk.id, work: talk.work }
    : undefined;
}

// The last message that Ducky wrote there. The first one is its launch.
export function lastMessage(
  { projects }: Pick<Stores, "projects">,
  { id }: Pick<Talk, "id">,
  // For who asks about several.
  launches?: Assignment[],
) {
  const launch = projects.assignment(id);
  if (!launch?.agentId) return launch;
  return (launches ?? projects.allAssignments())
    .filter((a) => a.existingAgentId === launch.agentId)
    .reduce(later, launch);
}

// What decides who works on a task sees nothing of its conversation, whatever its agent does.
export function withoutTalks(catalog: Catalog): Catalog {
  const talks = new Set(
    catalog.agents.flatMap((a) => (a.talk === undefined ? [] : a.id)),
  );
  if (!talks.size) return catalog;
  const working = catalog.working.filter((w) => !talks.has(w.agentId ?? ""));
  // Only the conversation can have kept the author from a message.
  const isAlone = ({ cwd, id, workspace }: Catalog["agents"][number]) =>
    !working.some(
      ({ agentId, path }) =>
        agentId !== id && [workspace.id, cwd].includes(path),
    );
  return {
    ...catalog,
    working,
    agents: catalog.agents.map((agent) =>
      agent.crowded && !talks.has(agent.id) && isAlone(agent)
        ? { ...agent, reusable: true, crowded: undefined }
        : agent,
    ),
  };
}

export function createTalks(stores: Known) {
  const { completions, designs, projects, talks, workflows } = stores;

  function stateOf(
    talk: Talk,
    agent: Catalog["agents"][number] | undefined,
    catalog: Catalog,
  ): ShownTalk["state"] {
    if (isOver(stores, talk)) return { kind: "over" };
    const launch = projects.assignment(talk.id);
    if (!launch)
      return !talk.failed &&
        (workflows.run(talk.work)?.state.kind === "waiting" ||
          !!completions.get(talk.work)?.events.length ||
          (!projects.assignment(talk.work) && designs.ofWork(talk.work)))
        ? { kind: "waiting" }
        : {
            kind: "failed",
            reason: talk.failed ?? "Ducky does not start it by itself now.",
          };
    const { agentId, orchestrator } = launch;
    const { errors, older, absent } = catalog;
    if ([errors, older, absent].flat().includes(orchestrator))
      return { kind: "unchecked", reason: silence([orchestrator], catalog) };
    if (agent) {
      if (agent.status === "waiting")
        return { kind: "working", for: "permission" };
      if (agent.status !== "running") return { kind: "open" };
      const byOwner = lastMessage(stores, talk)?.ended;
      return { kind: "working", for: byOwner ? "you" : "ducky" };
    }
    if (justLaunched(launch)) return { kind: "starting" };
    if (!agentId)
      return { kind: "failed", reason: "Its start was not confirmed." };
    const access = accessTo(
      ...([projects, catalog, talk.projectId, orchestrator] as const),
      launch,
    );
    return access.kind === "ready"
      ? { kind: "gone" }
      : { kind: "unchecked", reason: access.reason };
  }

  return {
    // Nothing links it to its task or to a pull request, so it is never an agent of the
    // task. That also counts for the conversations that ended.
    mark<T extends Pick<Agent, "id" | "reusable">>(agents: T[]): T[] {
      const known = new Map(talks.list().map((t) => [t.id, t]));
      if (!known.size) return agents;
      const owners = new Map(
        projects
          .agentsOf([...known.keys()])
          .map((a) => [a.agentId, known.get(a.requestId)!] as const),
      );
      return agents.map((agent) => {
        const talk = owners.get(agent.id);
        return talk
          ? { ...agent, ...unlinked, chat: talk.projectId, talk: talk.work }
          : agent;
      });
    },
    // What a refresh read about the pull requests of the agents, so the page asks the
    // code service nothing more.
    noteMerged(pulls: Map<string, { found: Outcome[] }>) {
      for (const { id, work } of this.live()) {
        const agentId = projects.assignment(work)?.agentId;
        const { found } = pulls.get(agentId ?? "") ?? {};
        if (!workAt(stores, work) && found && isMerged(found)) talks.end(id);
      }
    },
    shown(catalog: Catalog, visible: Pick<DuckyProject, "id">[]): ShownTalk[] {
      const all = talks.list();
      const last = new Map(all.map((t) => [t.work, t]));
      return [...last.values()].flatMap((talk) => {
        const { id, work, projectId, taskId, orchestrator, at, after } = talk;
        if (!visible.some((p) => p.id === projectId)) return [];
        const agentId = projects.assignment(id)?.agentId;
        const agent = catalog.agents.find((a) => a.id === agentId);
        const state = stateOf(talk, agent, catalog);
        // Nobody can read it any more.
        if (state.kind === "over" && !agent) return [];
        const actions = all
          .filter((t) => t.work === work)
          .flatMap((t) => t.actions)
          .map(({ once: _, ...action }) => action);
        return {
          ...{ id, work, projectId, taskId, orchestrator, at, after },
          ...{ agentId, state, actions },
        };
      });
    },
    live: () =>
      [...new Set(talks.list().map((t) => t.work))].flatMap(
        (work) => liveTalk(stores, work) ?? [],
      ),
  };
}

export type Talks = ReturnType<typeof createTalks>;
