import { isFolder } from "../shared/places.ts";
import { jobsOf } from "../shared/bug-tests.ts";
import { codeName } from "../services/index.ts";
import { type Outcome } from "./sources/roles.ts";
import { launchBranch } from "../shared/launch.ts";
import { agentIdOf, endOf, settledAfter } from "../shared/launches.ts";
import {
  agentPR,
  assignedTaskIds,
  prAgents,
  pullsProblem,
  repositoryOf,
} from "../shared/links.ts";
import { withProgress, type Facts } from "../shared/progress.ts";
import { type Agent } from "../shared/schema/agents.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { type ShownRun } from "../shared/schema/workflows.ts";
import { olderProblem, reviewsSecurity } from "../shared/security.ts";
import { endedAgents } from "../shared/completions.ts";
import { followedAs } from "../shared/workflows-runs.ts";
import { type Disk, isGone } from "./computers/disk.ts";
import { expandHome } from "./config.ts";
import { unsureTools } from "./messages.ts";
import { real, type Catalog, type Source } from "./orchestrators/index.ts";
import { examinerOf, onlyReads } from "./publish.ts";
import { type Services } from "./services.ts";
import { inBatches, quietly, type LateIn } from "./sources/cache.ts";
import { type Stores } from "./storage/index.ts";

// `state` changes when the work in the worktree does.
type Work = Pick<Facts, "unpushed" | "worktreeProblem"> & { state?: string };

type Pulls = { found: Outcome[]; past: Outcome[]; failed: boolean };

export type Checked = {
  marked: Set<string>;
  work: Map<string, Work>;
  pulls: Map<string, Pulls>;
  // The agents whose answer the owner has to read, for a security problem from before
  // their pull request.
  older: Map<string, Facts["older"]>;
};

type Read = {
  requestId: string;
  updatedAt: string;
  // When its agent has rested, so this is its last word.
  rested: number;
  older?: boolean;
  failures: number;
  // When to ask again.
  next: number;
};

// After an answer that could not be read twice.
const retryAfter = 5 * 60_000;

const unreadable = "Ducky could not read its worktree.";

// The agent that worked last in a worktree, among those that may write there.
export const lastIn = (agents: Agent[], assignments: Assignment[]) =>
  agents
    .filter((a) => !onlyReads(a, assignments))
    .sort(
      (a, b) =>
        Number(b.status === "running") - Number(a.status === "running") ||
        Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
    )
    .at(0);

const newest = <P extends { number: number }>(pulls: P[]) =>
  [...pulls].sort((a, b) => b.number - a.number).at(0);

// A folder on a disk that is not connected may come back.
export async function isRemoved(disk: Disk, path: string) {
  const volume = path.match(/^\/Volumes\/[^/]+/)?.[0];
  if (!isFolder(path) || (volume && (await isGone(disk, volume)))) return false;
  return isGone(disk, path);
}

// Reads what the worktree of each agent has and the code service does not. An agent that
// is not in the result did not work last in one.
async function readWorktrees(
  services: Pick<Services, "disk" | "git" | "readBranch">,
  catalog: Catalog,
  rows: Agent[],
  assignments: Assignment[],
  // What each agent had when Git last listed the worktrees of its project.
  known: Map<string, Work | undefined>,
  late?: LateIn,
) {
  const examiner = examinerOf(services.git);
  const work = new Map<string, Work>();
  const silent = new Set<string>();
  const failed = new Set<string>();
  const trees = new Map<
    string,
    Pick<Source, "alone"> &
      Record<"branch" | "head" | "origin" | "root", string> & {
        repository?: string;
      }
  >();
  await Promise.all(
    catalog.sources.map(async ({ alone, git: isGit, enabled, project }) => {
      if (!isGit || !enabled) return;
      try {
        const [found, origin] = await Promise.all([
          catalog.git.worktrees(project.id),
          catalog.git.originState(project.id),
        ]);
        for (const [path, tree] of found)
          trees.set(path, {
            ...{ ...tree, alone, origin, root: project.id },
            repository: project.repository,
          });
      } catch {
        failed.add(project.id);
      }
    }),
  );
  const places = new Map<string, Agent[]>();
  await inBatches(rows, async (agent) => {
    const cwd = expandHome(agent.cwd ?? "");
    const place = agent.checkout;
    const removed = await isRemoved(services.disk, cwd).catch(() => false);
    // Git lists a worktree whose folder was deleted by hand, and it can be locked or
    // on a disk that is away. A folder that was inside another checkout is not in it.
    if (
      place &&
      trees.has(place) &&
      (!removed || (await real(services.disk, cwd)) === place)
    ) {
      places.set(place, [...(places.get(place) ?? []), agent]);
      return;
    }
    const root = catalog.workspaces.get(agent.workspace?.id ?? "")?.root;
    const source = catalog.sources.find((s) => s.project.id === root);
    // A folder without Git has nothing to push.
    if (source && !source.git) return;
    // The whole project can be gone too.
    const listed =
      !!root &&
      (!failed.has(root) ||
        (await isRemoved(services.disk, root).catch(() => false)));
    if (removed && listed) return;
    if (root && failed.has(root)) silent.add(agent.id);
    work.set(agent.id, { worktreeProblem: unreadable });
  });
  await inBatches([...places], async ([path, agents]) => {
    const last = lastIn(agents, assignments);
    if (!last || last.status === "running") return;
    const { alone, branch, head, origin, repository, root } = trees.get(path)!;
    const place = { path, head, origin };
    try {
      const [changes, ahead] = await Promise.all([
        // A page does not wait for Git again.
        examiner.changes(place, rows, late && quietly),
        alone ? examiner.countHere(place, root) : examiner.ahead(place),
      ]);
      const files = changes ? changes.split("\n").length : 0;
      // The code service can have a commit whose branch was deleted after the merge.
      const pushed =
        !ahead ||
        (alone
          ? false
          : repository
            ? await services
                .readBranch(repository, branch, head, late?.(repository))
                .then(
                  (remote) => remote.pushed,
                  () => undefined,
                )
            : undefined);
      const commits =
        pushed !== false
          ? 0
          : alone
            ? Number(ahead)
            : await examiner.countAhead(place);
      work.set(last.id, {
        state: [head, changes].join("\n"),
        unpushed:
          files || commits
            ? {
                files,
                commits,
                branch: branch || undefined,
                ...(alone && { alone }),
              }
            : undefined,
        worktreeProblem:
          pushed === undefined
            ? `Ducky could not check on ${codeName(repository)} the commits of its worktree.`
            : undefined,
      });
    } catch {
      work.set(last.id, { worktreeProblem: unreadable });
    }
  });
  for (const { id } of rows)
    if (!silent.has(id)) known.set(id, work.get(id));
    else if (known.has(id)) {
      const before = known.get(id);
      if (before) work.set(id, before);
      else work.delete(id);
    }
  return work;
}

// Work after a merge is not in it.
const endedAfter = (pull: Outcome, { updatedAt }: Agent) =>
  pull.state !== "OPEN" &&
  Date.parse(pull.closedAt ?? "") >= Date.parse(updatedAt);

// Whether its pull request was merged or closed after its last work.
const hasEnded = ({ pulls }: Pick<Checked, "pulls">, agent: Agent) => {
  const { found = [], past = [] } = pulls.get(agent.id) ?? {};
  return [...found, ...past].some((p) => endedAfter(p, agent));
};

// Whether nothing of its work can still be merged. An agent is also finished when it
// pushed everything, and its branch can still wait for a pull request.
export function isOver(
  checked: Pick<Checked, "pulls">,
  agent: Agent,
  data: Pick<Snapshot, "assignments" | "tasks">,
) {
  if (hasEnded(checked, agent)) return true;
  if (agent.progress?.kind !== "finished") return false;
  const { found = [], past = [] } = checked.pulls.get(agent.id) ?? {};
  return (
    !!agent.progress.marked ||
    [...found, ...past].some((p) => p.state !== "OPEN") ||
    assignedTaskIds(agent, data).every(
      (id) => data.tasks.find((t) => t.id === id)?.completed,
    )
  );
}

// Works out what remains to do about each agent.
export function createProgress(
  services: Services,
  {
    bugTests,
    compass,
    garden,
    lessons,
    ownBots,
    progress,
    projects,
  }: Pick<
    Stores,
    | "bugTests"
    | "compass"
    | "garden"
    | "lessons"
    | "progress"
    | "projects"
    | "ownBots"
  >,
) {
  // Whether Ducky needs nothing more of an agent of a test on known bugs.
  const hasTested = (id: string) =>
    !bugTests
      .running()
      .flatMap((test) => jobsOf(test))
      .some((job) => job.id === id && job.state !== "sent");
  // Whether Ducky has the answer of an agent that works only for one. The use comes first, so
  // the others cost no read.
  function hasAnswered({ profile, projectId, requestId }: Assignment) {
    switch (profile) {
      case "lesson-finder":
        return !!lessons.get(requestId)?.read;
      case "cleanup-finder":
        return !!garden.looks.get(requestId)?.read;
      case "start-chooser":
        return !!ownBots.questions.get(requestId)?.answer;
      case "compass-finder":
        return ["proposed", "empty", "applied", "closed"].includes(
          compass.proposals.get(requestId)?.state.kind ?? "",
        );
      case "compass-writer": {
        const test = compass.tests.get(requestId);
        // Its answer can leave too few situations.
        return (
          !!test?.cases.length ||
          (test?.state.kind === "stopped" && !!test.state.few)
        );
      }
      case "compass-tester":
        return compass.tests
          .of(projectId)
          .some(
            ({ state }) => state.kind === "done" && state.launch === requestId,
          );
      case "commit-reviewer":
      case "finding-matcher":
        return hasTested(requestId);
    }
    return false;
  }
  const hasSentAnswer = (agent: Agent, assignments: Assignment[] = []) =>
    assignments.some((a) => a.agentId === agent.id && hasAnswered(a));
  const knownWork = new Map<string, Work | undefined>();
  // What the last answer of each review of the security says, for one end of its agent.
  const answers = new Map<string, Read>();
  // Reads them in the background, because a tool can be slow and a refresh does not wait.
  // Never keep or log what an agent wrote.
  function readAnswers(
    rows: Agent[],
    assignments: Assignment[],
    catalog: Catalog,
  ) {
    const reviewers = new Set(
      assignments.filter((a) => reviewsSecurity(a.profile)).map(agentIdOf),
    );
    const work = { agents: rows, assignments, errors: unsureTools(catalog) };
    for (const id of answers.keys())
      if (!rows.some((a) => a.id === id)) answers.delete(id);
    for (const { id, orchestrator, status, unread, updatedAt } of rows) {
      if (!reviewers.has(id) || status !== "done" || !unread) continue;
      const last = assignments
        .filter((a) => agentIdOf(a) === id && a.status !== "failed")
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
        .at(0);
      if (!last || !reviewsSecurity(last.profile)) continue;
      const { requestId } = last;
      let read = answers.get(id);
      if (read?.requestId !== requestId || read.updatedAt !== updatedAt) {
        const end = endOf(last, work);
        if (end === undefined) continue;
        const rested = end + settledAfter;
        read = { requestId, updatedAt, rested, failures: 0, next: 0 };
        answers.set(id, read);
      }
      if (read.older === undefined && Date.now() > read.next)
        void readAnswer(read, orchestrator, id);
    }
  }
  async function readAnswer(
    read: Read,
    orchestrator: Agent["orchestrator"],
    id: string,
  ) {
    const { requestId, rested } = read;
    // Already read then, because the owner can ask something else before the end of its rest.
    const early = Date.now() <= rested;
    read.next = Infinity;
    try {
      const tool = services.orchestrators.find((o) => o.id === orchestrator)!;
      const { text } = await tool.answer(id);
      const said = olderProblem(text);
      if (said !== undefined) progress.rememberOlder(requestId, said);
      else if (early) {
        read.next = rested;
        return;
      }
      // Without the line, only a review that said none before is no alarm. The agent then
      // answers something else, and the owner may not have seen a problem that it found.
      read.older = said ?? progress.saidOlder(requestId) !== false;
    } catch {
      if (!early) read.failures++;
      read.next = early
        ? rested
        : read.failures > 1
          ? Date.now() + retryAfter
          : 0;
    }
  }
  // Nobody can tell what an answer says that was not read twice, so the owner has to look.
  function olderOf(rows: Agent[]) {
    const older: Checked["older"] = new Map();
    for (const { id, updatedAt } of rows) {
      const read = answers.get(id);
      if (read?.updatedAt !== updatedAt || Date.now() <= read.rested) continue;
      if (read.older) older.set(id, "found");
      else if (
        read.older === undefined &&
        read.failures > 1 &&
        progress.saidOlder(read.requestId) !== false
      )
        older.set(id, "unread");
    }
    return older;
  }
  // The marks that still count. Opening a conversation can change `updatedAt`, so
  // only new work ends a mark: a run, a new question, a new result to read, or a
  // change in the worktree for a run that nobody saw.
  function readMarks(rows: Agent[], work: Map<string, Work>) {
    const marks = progress.marks();
    const marked = new Set<string>();
    for (const { id, status, unread, updatedAt } of rows) {
      const mark = marks.get(id);
      if (!mark) continue;
      const changed = mark.updatedAt !== updatedAt;
      const state = work.get(id)?.state ?? mark.worktree ?? undefined;
      if (
        status === "running" ||
        (changed &&
          (status === "waiting" ||
            unread !== false ||
            (mark.worktree !== null && state !== mark.worktree)))
      ) {
        progress.unmark(id);
        continue;
      }
      marked.add(id);
      if (changed || state !== (mark.worktree ?? undefined))
        progress.mark(id, updatedAt, state);
    }
    return marked;
  }

  // Every pull request that an agent has or had, whatever its state.
  async function readPulls(
    rows: Agent[],
    assignments: Assignment[],
    requested: Map<string, string>,
    catalog: Catalog,
    late?: LateIn,
  ) {
    // A title names a number only.
    const repositoryFor = (agent: Agent) =>
      agent.prRepository ??
      catalog.sources.find(
        ({ project }) =>
          project.id ===
          catalog.workspaces.get(agent.workspace?.id ?? "")?.root,
      )?.project.repository;
    const repositories = new Map(
      projects.list().map((p) => [p.id, p.repository]),
    );
    const past = progress.knownPulls();
    const wanted = new Map<string, Set<string | number>>();
    const want = (repository: string, item: string | number) => {
      const key = repository.toLowerCase();
      wanted.set(key, (wanted.get(key) ?? new Set()).add(item));
      return [key, item] as const;
    };
    const wantUrl = (url: string) => {
      const repository = repositoryOf(url);
      const number = Number(url.split("/").at(-1));
      return repository && number ? [want(repository, number)] : [];
    };
    const asked = rows.map((agent) => ({
      id: agent.id,
      own: [
        ...(agent.branch && agent.branchRepository
          ? [want(agent.branchRepository, agent.branch)]
          : []),
        ...[agent.prNumber && repositoryFor(agent)].flatMap((repository) =>
          repository ? [want(repository, agent.prNumber!)] : [],
        ),
        ...(requested.has(agent.id) ? wantUrl(requested.get(agent.id)!) : []),
        // Its worktree can be gone, or on another branch.
        ...assignments
          .filter(
            (a) =>
              a.agentId === agent.id && !a.existingAgentId && !a.worktreeId,
          )
          .flatMap((a) => {
            const repository = repositories.get(a.projectId);
            return repository
              ? [want(repository, launchBranch(a.branchOf ?? a.requestId))]
              : [];
          }),
      ],
      past: (past.get(agent.id) ?? []).flatMap(wantUrl),
    }));
    const answers = new Map(
      [...wanted].map(([repository, items]) => [
        repository,
        services.readOutcomes(repository, [...items], late?.(repository)),
      ]),
    );
    const pulls = new Map<string, Pulls>();
    await Promise.all(
      asked.map(async ({ id, own, past }) => {
        let failed = false;
        const read = async (items: (readonly [string, string | number])[]) =>
          (
            await Promise.all(
              items.map(([repository, item]) =>
                answers
                  .get(repository)!
                  .get(item)!
                  .catch(() => {
                    failed = true;
                    return [];
                  }),
              ),
            )
          ).flat();
        const [found, before] = await Promise.all([read(own), read(past)]);
        pulls.set(id, { found, past: before, failed });
      }),
    );
    return pulls;
  }

  return {
    // Starts with the other sources, so that a refresh does not wait for it.
    // `requested` holds the pull request that the first message of an agent names.
    async check(
      catalog: Catalog,
      rows: Agent[],
      requested: Map<string, string>,
      late?: LateIn,
    ): Promise<Checked> {
      const assignments = projects.allAssignments();
      // The label of the others does not depend on it.
      const settled = rows.filter((a) =>
        ["idle", "done", "failed"].includes(a.status),
      );
      readAnswers(rows, assignments, catalog);
      const [work, pulls] = await Promise.all([
        readWorktrees(services, catalog, rows, assignments, knownWork, late),
        readPulls(settled, assignments, requested, catalog, late),
      ]);
      return {
        ...{ marked: readMarks(rows, work), work, pulls },
        older: olderOf(rows),
      };
    },
    apply(
      data: Snapshot,
      { marked, work, pulls, older }: Checked,
      runs: ShownRun[],
    ): Agent[] {
      const linked = new Map<string, string[]>();
      for (const [url, agents] of prAgents(data))
        for (const { id } of agents)
          linked.set(id, [...(linked.get(id) ?? []), url]);
      const results = endedAgents(data.completions, data.assignments);
      return data.agents.map((agent): Agent => {
        const { id } = agent;
        const known = pulls.get(id) ?? { found: [], past: [], failed: false };
        const closed = new Set(
          [...known.found, ...known.past]
            .filter((p) => p.state !== "OPEN")
            .map((p) => p.url.toLowerCase()),
        );
        // The lists can be older than what was just read.
        const listed = data.prs.filter(
          (p) =>
            linked.get(id)?.includes(p.url) && !closed.has(p.url.toLowerCase()),
        );
        const open = [
          ...listed,
          ...known.found.filter((p) => p.state === "OPEN"),
        ];
        for (const { url } of open) progress.rememberPull(id, url);
        const ended = (p: Outcome) => endedAfter(p, agent);
        // Nothing links the agent to a past one now, so a current one comes first.
        const left =
          agentPR(agent, open) ??
          newest(open) ??
          (known.found.some(ended)
            ? undefined
            : newest(known.past.filter((p) => p.state === "OPEN")));
        const pull =
          left?.number ?? (hasEnded({ pulls }, agent) ? "closed" : undefined);
        const tasks = assignedTaskIds(agent, data).map((taskId) =>
          data.tasks.find((t) => t.id === taskId),
        );
        const { unpushed, worktreeProblem } = work.get(id) ?? {};
        return withProgress(agent, {
          marked: marked.has(id),
          older: older.get(id),
          followed:
            followedAs(agent, runs, data.assignments) ??
            results.get(id) ??
            // Its card says what it found.
            (hasSentAnswer(agent, data.assignments) ? "ready" : undefined),
          unpushed,
          worktreeProblem,
          completed: tasks.length > 0 && tasks.every((t) => t?.completed),
          pull,
          pullProblem:
            !open.length &&
            (known.failed || (!pull && pullsProblem(data.errors)))
              ? "Ducky could not check its pull requests."
              : undefined,
        });
      });
    },
  };
}
