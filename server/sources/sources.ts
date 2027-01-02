import { services, taskServices } from "../../services/index.ts";
import { explain } from "./problems.ts";
import { isWritten } from "../../shared/tasks.ts";
import { toTask } from "../../shared/written.ts";
import { repositoryOf } from "../../shared/links.ts";
import { openSettings, type OpenSettings } from "../storage/settings.ts";
import { createLimits } from "./limits.ts";
import { type FailureLog } from "./problems.ts";
import { checkRead } from "../refreshes.ts";
import { Withheld, type CodeReads, type Home, type Kept } from "./roles.ts";
import { type Read } from "./run.ts";
import { createOverview } from "./sources-overview.ts";
import { createProjectReads } from "./sources-projects.ts";
import { createReads, type Used } from "./sources-reads.ts";
import { createTaskReads } from "./sources-tasks.ts";

// What the rest of Ducky asks about one repository. Those that are missing here take an
// address, or are only for this file.
const repositoryReads = [
  "mergePull",
  "pullHasOutside",
  "pullsReadAt",
  "readAftermath",
  "readAssignedPR",
  "readBranch",
  "readBranchPRs",
  "readChangedFiles",
  "readCommenter",
  "readEnded",
  "readFindings",
  "readHealth",
  "readMerge",
  "readMergeFacts",
  "readMergedFiles",
  "readMergedTimes",
  "readOpenPR",
  "readOutcomes",
  "readOwner",
  "readPersonComments",
  "readPublished",
  "readStarts",
  "rerunChecks",
  "wrotePull",
] as const satisfies (keyof CodeReads)[];

type RepositoryRead = (typeof repositoryReads)[number];

export type KeptAnswer = {
  name: string;
  key: string;
  // Absent when nothing was read since Ducky started.
  readAt?: number;
  value?: unknown;
};

export function createSources(
  read: Read,
  log?: FailureLog,
  limits = createLimits(),
  settings: OpenSettings = openSettings(),
) {
  const reads = createReads(read, log, limits, settings);
  const {
    codeAt,
    codeFor,
    gate,
    made,
    pace,
    readOpenPRs,
    readsFor,
    readsIn,
    readsOf,
    work,
  } = reads;
  const tasks = createTaskReads(reads);
  const {
    completing,
    forgetTasks,
    markTask,
    readOrigin,
    readTaskDetail,
    readTaskPRs,
    readTaskState,
    settleClosing,
  } = tasks;
  const overview = createOverview(reads, tasks);
  const { readAtWork, readSources } = overview;
  const projects = createProjectReads(reads, tasks);
  const { lastListed, readProjectPulls, readProjectSources } = projects;

  // The same function of the service that has the repository, which comes first.
  const byRepository = <Name extends RepositoryRead>(name: Name) =>
    ((repository: string, ...more: unknown[]) =>
      (codeFor(repository)[name] as (...all: unknown[]) => unknown)(
        repository,
        ...more,
      )) as CodeReads[Name];

  // After a merge, the next read shows what it changed.
  function settleMerge(url: string, closes: { id: string; open: boolean }[]) {
    codeAt(url)!.settleMerge(repositoryOf(url)!, url);
    for (const { id, open } of closes) settleClosing(id, open);
  }
  // What a page still shows of a paused service, by the name of its cache.
  const caches = new Map<string, Kept>(
    [...made.values()]
      .flatMap(({ code, tasks }) => [
        ...(code ? [code.kept] : []),
        ...(tasks ? [tasks.kept] : []),
      ])
      .map((kept) => [kept.name, kept]),
  );
  async function readReviewRequests() {
    checkRead("review requests");
    const answers = await Promise.all(
      services.map(({ folder, name }) =>
        made
          .get(folder)
          ?.code?.readReviewRequests?.()
          .catch((error: unknown) => {
            throw new Error(explain(name, error));
          }),
      ),
    );
    return {
      prs: answers.flatMap((a) => a?.prs ?? []),
      more: answers.some((a) => a?.more),
    };
  }
  // A new read gets a file of its own, and one line here in alphabetical order.
  return {
    ...(Object.fromEntries(
      repositoryReads.map((name) => [name, byRepository(name)]),
    ) as Pick<CodeReads, RepositoryRead>),
    arrived: reads.arrived,
    readReviewRequests,
    // The last answers of what these projects pause, to keep them after a restart.
    pausedAnswers: (projects: Used[]): KeptAnswer[] =>
      projects.flatMap((project) => {
        const { code: pulls, tasks } = project.services ?? {};
        const wanted: [string, string][] = [];
        if (pulls?.pausedAt)
          wanted.push([
            codeFor(project.repository).kept.name,
            project.repository,
          ]);
        if (tasks?.pausedAt) {
          const { keyOf, name } = readsIn(project.tasks).kept;
          wanted.push([name, keyOf(project)]);
        }
        return wanted.map(([name, key]) => {
          const kept = caches.get(name)!;
          const value = kept.peek(key);
          return {
            ...{ name, key, readAt: kept.readAt(key) },
            // A list that Ducky may not show is read again.
            value: value instanceof Withheld ? undefined : value,
          };
        });
      }),
    // Only for the answers that `pausedAnswers` gave, before the first read.
    restoreAnswers(answers: KeptAnswer[]) {
      for (const { key, name, readAt, value } of answers)
        if (readAt !== undefined && value !== undefined)
          caches.get(name)?.restore(key, value, readAt);
    },
    followLists: reads.followLists,
    followWritten: reads.follow,
    // What a prompt needs of a task that only Ducky has.
    writtenTasks(id?: string) {
      const found = id && isWritten(id) ? work(id) : undefined;
      return found ? [toTask(found)] : [];
    },
    // Whether a command of the owner can mark this task as done.
    canMark: (id: string) => !!readsFor(id).marks?.ready(id),
    // A list that nobody can read is refused. The name comes from the list, if it has one.
    checkTasks: (home: Home) => readsIn(home.tasks).check(home),
    choosePlace: async (tracker: string, id: string) =>
      readsIn({ tracker }).places!.choose(id),
    closeTask: async (id: string) => completing(id).close(id),
    commentTask: async (id: string, body: string) =>
      completing(id).comment(id, body),
    forgetTasks,
    gate,
    lastListed,
    readProjectPulls,
    // Who the owner is in the service of this repository.
    readAccount: (repository: string) => codeFor(repository).me(),
    readAtWork,
    limits,
    markTask,
    pace,
    readOpenPRs,
    readOrigin,
    withoutClosedPRs: tasks.withoutClosedPRs,
    readPRState: async (url: string) => codeAt(url)!.readPRState(url),
    // Absent for a service without a choice of places.
    readPlaces: (tracker: string) => readsIn({ tracker }).places?.list(),
    readProjectSources,
    readSources,
    readTaskComments: async (id: string, since: string) =>
      completing(id).comments(id, since),
    readTaskDetail,
    readTaskPRs,
    readTaskState,
    // As it is now, for a decision to close it.
    readTaskToClose: async (id: string) => completing(id).read(id),
    searchTasks: async (tracker: string, query: string) =>
      (await readsIn({ tracker }).search?.(query)) ?? [],
    settleClosing,
    settleMerge,
    // Undefined for a service without stacks.
    stacksOf: (repository: string) => codeFor(repository).stacks,
    whyRefused: (url: string, error: unknown) => codeAt(url)!.whyRefused(error),
    // For the one service whose tasks a command of the owner lists.
    tryList: async (command: string) =>
      readsOf(taskServices().find((s) => s.commands)!).tryList!(command),
    // Whether the owner wrote everything that an agent reads there.
    wroteTask: (id: string) => readsFor(id).wrote(id),
    // Whether somebody outside of the project wrote a part of what is there.
    taskHasOutside: async (id: string) => readsFor(id).hasOutside(id),
    linkedPulls: async (id: string) => readsFor(id).linkedPulls(id),
  };
}

export type Sources = ReturnType<typeof createSources>;
