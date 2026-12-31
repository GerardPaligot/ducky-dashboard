import { codeName } from "../services/index.ts";
import { isLaunchBranch } from "../shared/launch.ts";
import { longLived, repositoryOf } from "../shared/links.ts";
import { type WorktreeReason } from "../shared/schema/worktrees.ts";
import { type Context } from "./context.ts";
import { isLook, isLooking } from "./looks.ts";
import { inBatches } from "./sources/cache.ts";
import { type Outcome } from "./sources/roles.ts";
import { isRefused } from "./sources/problems.ts";

type Ducky = Pick<
  Context,
  "compass" | "garden" | "lessons" | "progress" | "projects" | "services"
>;

// The agents of every project, with their tasks.
export type Linked = Awaited<ReturnType<Context["linkedAgents"]>>;

// A worktree whose owners are wanted.
interface Place {
  id: string;
  repository: string;
  // Its local branch. Empty when none is checked out.
  branch: string;
  // The names that its branch has on the code service.
  names: string[];
  agents: string[];
  // When its commit was made, in milliseconds. Absent when Git did not say.
  committedAt?: number;
}

export type Standing =
  // Nothing says what it was made for.
  | { kind: "none" }
  | { kind: "finished"; reason: WorktreeReason }
  | { kind: "open" | "unsure"; note: string };

export interface Owners {
  tasks: string[];
  // The tasks that its pull requests name. They do not decide if it is finished.
  named: string[];
  // Their URLs, in lowercase.
  pulls: string[];
  // Also the ones that ended before its last commit. They decide nothing.
  allPulls: string[];
  // The code service did not answer about one of them.
  silent: boolean;
  standing: Standing;
  // Of its first task and its first pull request that could be read.
  taskTitle?: string;
  pullTitle?: string;
}

type TaskState = "open" | "complete" | "unread";

// Work after a merge is not in it, also when it uses the same branch.
const covers = ({ state, closedAt }: Outcome, committedAt = Infinity) =>
  state === "OPEN" || Date.parse(closedAt ?? "") >= committedAt;

function judge(
  tasks: TaskState[],
  pulls: Outcome[],
  pullsUnread: boolean,
): Standing {
  const unsure = (what: string): Standing => ({
    kind: "unsure",
    note: `Ducky could not check if its ${what} is finished. Check that you can open it, then refresh the page.`,
  });
  if (pullsUnread) return unsure("pull request");
  if (pulls.some((p) => p.state === "OPEN"))
    return { kind: "open", note: "Its pull request is still open." };
  if (tasks.length && tasks.every((state) => state === "complete"))
    return { kind: "finished", reason: "task-complete" };
  // The pull request of one task says nothing about the others.
  if (pulls.length && tasks.length <= 1)
    return {
      kind: "finished",
      reason: pulls.some((p) => p.state === "MERGED")
        ? "pr-merged"
        : "pr-closed",
    };
  if (tasks.includes("open"))
    return {
      kind: "open",
      note:
        tasks.length > 1
          ? "One of its tasks is not complete."
          : "Its task is not complete.",
    };
  return tasks.includes("unread") ? unsure("task") : { kind: "none" };
}

// Finds the tasks and the pull requests that each worktree was made for, and whether
// they are finished. `fresh` reads the tasks again, for a decision that must not rest on
// an old answer. The pull requests share a few calls, so they are always read again.
export async function readOwners(
  ducky: Ducky,
  { rows, taskOf, workTaskOf }: Linked,
  places: Place[],
  fresh: boolean,
): Promise<Map<string, Owners>> {
  const { progress, projects, services } = ducky;
  const past = progress.knownPulls();
  // An agent can be gone from its tool, but its launch stays.
  const launches = projects
    .allAssignments()
    .filter((a) => a.status !== "failed");
  const runs = projects.globalRuns();
  const repositories = new Map(
    projects.list().map((p) => [p.id, p.repository]),
  );
  const wanted = new Map<string, Set<string | number>>();
  const want = (repository: string, item: string | number) => {
    const key = repository.toLowerCase();
    wanted.set(key, (wanted.get(key) ?? new Set()).add(item));
    return [key, item] as const;
  };
  const found = places.map(
    ({ id, repository, branch, names, agents, committedAt }) => {
      const here = rows.filter((a) => agents.includes(a.id));
      const started = launches.filter(
        (a) =>
          (a.workspaceId ?? a.worktreeId) === id ||
          (!a.existingAgentId &&
            isLaunchBranch(a.branchOf ?? a.requestId, branch)),
      );
      const tasks = new Set(
        [
          // A reused agent stays in its workspace, so its first task counts too.
          ...here.flatMap((a) => [workTaskOf(a), taskOf(a)]),
          ...started.map((a) => a.taskId),
          ...runs
            .filter((run) => isLaunchBranch(run.requestId, branch))
            .map((run) => run.taskId),
        ].filter((task) => !!task),
      );
      const pulls = [
        // A release merges a long-lived branch, which goes on after it.
        ...names
          .filter((name) => !longLived.has(name))
          .map((name) => want(repository, name)),
        ...here.flatMap((a) =>
          a.prNumber ? [want(a.prRepository ?? repository, a.prNumber)] : [],
        ),
        ...started.flatMap((a) =>
          a.prNumber
            ? [want(repositories.get(a.projectId) ?? repository, a.prNumber)]
            : [],
        ),
        ...here
          .flatMap((a) => past.get(a.id) ?? [])
          .flatMap((url) => {
            const home = repositoryOf(url);
            const number = Number(url.split("/").at(-1));
            return home && number ? [want(home, number)] : [];
          }),
      ];
      const lookers = started.map((a) => a.agentId);
      // The answer of a look is in Ducky, so its worktree has nothing more to give.
      const isOver =
        started.length > 0 &&
        started.every((a) => isLook(a) && !isLooking(ducky, a)) &&
        agents.every((agent) => lookers.includes(agent));
      const own = [...tasks] as string[];
      return { id, committedAt, tasks: own, pulls, isOver };
    },
  );
  const answers = new Map(
    [...wanted].map(([repository, items]) => [
      repository,
      services.readOutcomes(repository, [...items], "fresh"),
    ]),
  );
  // Each one is handled below, after the tasks.
  for (const answer of answers.values())
    for (const outcome of answer.values()) outcome.catch(() => {});
  const states = new Map<string, { state: TaskState; title?: string }>();
  await inBatches(
    [...new Set(found.flatMap(({ tasks }) => tasks))],
    async (task) => {
      states.set(
        task,
        await services.readTaskState(task, fresh).then(
          // One that this account cannot see may be open.
          (task) => task ?? { state: "unread" as const },
          () => ({ state: "unread" as const }),
        ),
      );
    },
  );
  const urls = (rows: Outcome[]) => [
    ...new Set(rows.map((p) => p.url.toLowerCase())),
  ];
  const owners = new Map<string, Owners>();
  for (const { id, committedAt, isOver, tasks, pulls } of found) {
    let unread = false;
    let silent = false;
    const all = (
      await Promise.all(
        pulls.map(([repository, item]) =>
          answers
            .get(repository)!
            .get(item)!
            .catch((error: unknown) => {
              unread = true;
              silent ||= !isRefused(codeName(repository), error);
              return [];
            }),
        ),
      )
    ).flat();
    const outcomes = all.filter((p) => covers(p, committedAt));
    const standing = judge(
      tasks.map((task) => states.get(task)!.state),
      outcomes,
      unread,
    );
    owners.set(id, {
      tasks,
      named: outcomes.flatMap((p) => p.taskIds ?? []),
      pulls: urls(outcomes),
      allPulls: urls(all),
      silent,
      standing:
        standing.kind === "none" && isOver
          ? { kind: "finished", reason: "look-over" }
          : standing,
      taskTitle: tasks.map((task) => states.get(task)!.title).find(Boolean),
      pullTitle: outcomes.map((p) => p.title).find(Boolean),
    });
  }
  return owners;
}
