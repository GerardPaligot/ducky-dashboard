import { toTask } from "../../shared/written.ts";
import { z } from "zod";
import { repositoryOf } from "../../shared/links.ts";
import { issue } from "../../shared/schema/issues.ts";
import { type Git } from "../git.ts";
import { openSettings, type OpenSettings } from "../storage/settings.ts";
import { keeps } from "./cache.ts";
import { createLimits } from "./limits.ts";
import { type FailureLog } from "./problems.ts";
import { Withheld, type CodeReads, type Home, type Kept } from "./roles.ts";
import { type Read } from "./run.ts";
import { createOverview } from "./sources-overview.ts";
import { createProjectReads } from "./sources-projects.ts";
import { createReads, kinds, type Used } from "./sources-reads.ts";
import { createTaskReads } from "./sources-tasks.ts";

// What the rest of Ducky asks about one repository. Those that are missing here take an
// address, or are only for this file.
const repositoryReads = [
  "mergePull",
  "pullsReadAt",
  "readAssignedPR",
  "readBranch",
  "readBranchPRs",
  "readChangedFiles",
  "readCommenter",
  "readFindings",
  "readHealth",
  "readMerge",
  "readMergeFacts",
  "readMergedFiles",
  "readMergedTimes",
  "readOpenPR",
  "readOutcomes",
  "readPublished",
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
  git: Pick<Git, "originUrl">,
  log?: FailureLog,
  limits = createLimits(),
  settings: OpenSettings = openSettings(),
) {
  const reads = createReads(read, git, log, limits, settings);
  const {
    codeAt,
    codeFor,
    crashesFor,
    gate,
    made,
    pace,
    readOpenPRs,
    readsFor,
    readsIn,
    written,
  } = reads;
  const tasks = createTaskReads(reads);
  const {
    completing,
    forgetTasks,
    readTaskDetail,
    readTaskPRs,
    readTaskState,
    settleClosing,
  } = tasks;
  const overview = createOverview(reads, tasks);
  const { crashReports, readSources, samples } = overview;
  const projects = createProjectReads(reads, tasks);
  const { lastListed, readProjectSources } = projects;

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
  const reports = { ...keeps(crashReports, z.array(issue)), name: "reports" };
  const caches = new Map<string, Kept>(
    [
      reports,
      ...[...made.values()].flatMap(({ code, tasks }) => [
        ...(code ? [code.kept] : []),
        ...(tasks ? [tasks.kept] : []),
      ]),
    ].map((kept) => [kept.name, kept]),
  );
  // A new read gets a file of its own, and one line here in alphabetical order.
  return {
    ...(Object.fromEntries(
      repositoryReads.map((name) => [name, byRepository(name)]),
    ) as Pick<CodeReads, RepositoryRead>),
    arrived: reads.arrived,
    // The last answers of what these projects pause, to keep them after a restart.
    pausedAnswers: (projects: Used[]): KeptAnswer[] =>
      projects.flatMap((project) => {
        const { code: pulls, crashes, tasks } = project.services ?? {};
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
        if (crashes?.pausedAt)
          for (const kind of kinds)
            wanted.push([reports.name, crashes.app + " " + kind]);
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
    followWritten: reads.follow,
    // What a prompt needs of a task that only Ducky has.
    writtenTasks: (id?: string) =>
      written()
        .filter((w) => w.id === id)
        .map(toTask),
    checkApp: (app: string) => crashesFor(app).check(app),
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
    limits,
    pace,
    readOpenPRs,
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
    // Throws for a report that no list has.
    readTrace: (app: string, id: string) => samples(app + " " + id),
    searchTasks: async (tracker: string, query: string) =>
      (await readsIn({ tracker }).search?.(query)) ?? [],
    settleClosing,
    settleMerge,
    whyRefused: (url: string, error: unknown) => codeAt(url)!.whyRefused(error),
    // Whether the owner wrote everything that an agent reads there.
    wroteTask: (id: string) => readsFor(id).wrote(id),
  };
}

export type Sources = ReturnType<typeof createSources>;
