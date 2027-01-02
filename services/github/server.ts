import { readReviewRequests } from "./review-requests.ts";
import { z } from "zod";
import { type PR } from "../../shared/schema/pulls.ts";
import { criteriaOf } from "../../shared/criteria.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import {
  byKey,
  cached,
  together,
  keeps,
  quietly,
  type Late,
} from "../../server/sources/cache.ts";
import { Paused, unlessPaused } from "../../server/sources/gate.ts";
import {
  type Adapter,
  type CodeReads,
  type Linked,
  type Listed,
  type TasksReads,
  type Tools,
  wrote,
} from "../../server/sources/roles.ts";
import { type Read } from "../../server/sources/run.ts";
import { readAftermath } from "./aftermath.ts";
import { readCommenter, readOwner, repositoryIn } from "./api.ts";
import { isRepository, issueReferences, partsOf } from "./index.ts";
import { createBranches } from "./branches.ts";
import { createClosings, issueDigest } from "./closings.ts";
import { createFindings, readThreads } from "./findings.ts";
import { createHealth, healthReader } from "./health.ts";
import {
  createFindIssue,
  isMine,
  issueAnswer,
  issueNotThere,
  listIssues,
  listProblem,
  openLimit,
  readLogin,
  readLinkedPulls,
  requireIssues,
  toTask,
} from "./issues.ts";
import {
  readEnded,
  readMerged,
  readMergedTimes,
  readStarts,
} from "./merged.ts";
import { readPersonComments } from "./person-comments.ts";
import { createMerges, whyRefused } from "./merges.ts";
import { readOrigin } from "./origin.ts";
import { createOutcomes } from "./outcomes.ts";
import { createGitHubLimits } from "./limits.ts";
import { createPulls, openPull, type Marks } from "./pulls.ts";
import { createStacks } from "./stacks.ts";
import { createWriters } from "./writers.ts";

const answersSoon = 15;

// How long GitHub can need to close the issues of a merge.
const closesWithin = 300_000;

// How long to wait for a list with a closed issue. A list never has one that was
// closed long before the merge.
const listedWithin = 86_400_000;

const missing = (repository: string) => ({
  text: `Only the ${openLimit} latest open issues of ${repository} are read.`,
  limited: true as const,
});

const homeOf = (id: string) => partsOf(id).repository;

// The issues and the pull requests of a repository change together, so both roles share
// what Ducky knows of it.
function create({ gate, linked, pace, read, watched }: Tools) {
  // Every read about a repository goes through one of these two.
  const readCode = gate.forCode(read, repositoryIn);
  const readIssue = gate.forIssues(read, repositoryIn);
  const findIssue = createFindIssue(readIssue);
  const readGitHub: Read = async (...command) => {
    if (!gate.reads("github")) throw new Paused("code");
    return read(...command);
  };
  const me = cached(
    watched("login", () => readLogin(readGitHub)),
    3600,
  );
  // A merged pull request never opens again, but the lists of GitHub still hold
  // it for some seconds.
  const merged = new Set<string>();
  const isMerged = (url: string) => merged.has(url.toLowerCase());
  // The issues that a merge closes, and when it was done. Each one stays here until a
  // list has it as closed.
  const closing = new Map<string, number>();
  const stillOpen = (id: string, completed?: boolean) =>
    !completed && Date.now() < (closing.get(id) ?? 0) + closesWithin;
  const pulls = createPulls(readCode);
  // What the last answer about a repository said of its other lists, and when each part
  // changed.
  const marks = new Map<
    string,
    { last: Marks; issuesAt: number; branchAt: number }
  >();
  const marksOf = (repository: string) => marks.get(repository.toLowerCase());
  // Reads the other lists only when they changed, and at once.
  function mark(repository: string, last: Marks) {
    const before = marksOf(repository);
    const now = Date.now();
    const issues = before && before.last.issues !== last.issues;
    const branch = before && before.last.branch !== last.branch;
    marks.set(repository.toLowerCase(), {
      last,
      issuesAt: issues ? now : (before?.issuesAt ?? 0),
      branchAt: branch ? now : (before?.branchAt ?? 0),
    });
    if (issues && issueLists.readAt(repository))
      issueLists(repository, quietly).catch(() => {});
    if (branch) health.refreshHealth(repository);
  }
  const openPulls = byKey(
    watched("pulls", async (repository: string) => {
      const readAt = Date.now();
      const { pulls: found, marks: last } = await pulls.readOpen(repository);
      mark(repository, last);
      return found.map((row): typeof row => ({
        ...row,
        pr: { ...row.pr, readAt },
      }));
    }),
    60,
    // Another call reads the other pages, and whether a base branch is left over.
    (found) =>
      found.some(({ pr }) => pr.unresolved === undefined || !pr.mergeState),
    undefined,
    (repository, _, readAt) => pace.rest(repository, readAt, "pulls"),
  );
  const isClosing = ({ rows }: z.infer<typeof issueAnswer>) =>
    rows.some((row) =>
      stillOpen(issueReferences(row.url)[0], row.state === "CLOSED"),
    );
  const issueLists = byKey(
    watched("issues", (repository) =>
      listIssues(readIssue, repository, marksOf(repository)?.last.openIssues),
    ),
    (found) => (isClosing(found) ? answersSoon : 60),
    undefined,
    undefined,
    // GitHub does not say that every link between two issues changed, so some minutes are
    // the longest wait, and none while the owner looks at them.
    (repository, found, readAt) =>
      isClosing(found)
        ? 0
        : pace.rest(
            repository,
            readAt,
            "page",
            pace.isOpen(repository) ||
              readAt < (marksOf(repository)?.issuesAt ?? 0)
              ? 0
              : 300,
          ),
  );
  const readOutcomes = createOutcomes(readCode, pace);
  const branches = createBranches(readCode, readOutcomes.openLists, pace);
  const findings = createFindings(
    watched("findings", (repository: string, number: number) =>
      readThreads(readCode, repository, number),
    ),
    pace,
  );
  const health = createHealth(
    readCode,
    watched("health", healthReader(readCode)),
    (repository, reading, readAt) =>
      pace.rest(
        repository,
        readAt,
        "page",
        // A branch that passed stays so until GitHub says that something changed.
        reading?.health.state.kind === "passed" &&
          marksOf(repository) &&
          readAt >= marksOf(repository)!.branchAt
          ? 600
          : 0,
      ),
  );
  const { stacks } = createStacks(readCode);
  const merges = createMerges(readCode);
  const writers = createWriters({ code: readCode, issues: readIssue });
  const readMergedFiles = byKey(
    watched("merged", (repository) =>
      readMerged(readCode, merges.readChangedFiles, repository),
    ),
    300,
  );

  const isStillOpen = (found: Listed | undefined) =>
    !!found && stillOpen(found.task.id, found.task.completed);
  const beside = byKey(
    watched(
      "linked",
      linked(async (id): Promise<Listed | undefined> => {
        const [row, login] = await Promise.all([
          findIssue(id),
          me().catch(() => undefined),
        ]);
        if (!row) return;
        return {
          task: { ...toTask(row, homeOf(id), login), linkedOnly: true },
        };
      }),
    ),
    (found) => (isStillOpen(found) ? answersSoon : 300),
    undefined,
    1024,
    (id, found, readAt) =>
      isStillOpen(found)
        ? 0
        : gate.holdsIssue(homeOf(id))
          ? Infinity
          : pace.rest(homeOf(id), readAt),
    together(homeOf),
  );
  const anyIssue: Linked = {
    due: beside.due,
    peek: beside.peek,
    read: (id, late) => beside(id, late),
  };

  // What the lists still say about an issue that was just closed.
  function settle(id: string, open: boolean) {
    const home = homeOf(id);
    const row = issueLists
      .last(home)
      ?.rows.find((r) => issueReferences(r.url)[0] === id);
    // One that was closed before can be too old for every list, so nothing would
    // end the wait.
    if (open || row?.state === "OPEN") closing.set(id, Date.now());
    issueLists.forget(home);
    // It stays as it was if GitHub does not answer when it is read alone.
    if (row)
      beside.replace(id, {
        task: { ...toTask(row, home, me.peek()), linkedOnly: true },
      });
    else beside.forget(id);
  }

  const origin = (id: string) => readOrigin(readIssue, id, me);

  const tasks: TasksReads = {
    async list({ repository }, late) {
      const [{ rows, partial }, login] = await Promise.all([
        issueLists(repository, late),
        me(late && quietly).catch(() => undefined),
      ]);
      return {
        listed: rows.map((row) => ({ task: toTask(row, repository, login) })),
        missing: partial ? missing(repository) : undefined,
      };
    },
    async own({ repository }, late) {
      const [{ rows, partial }, login] = await Promise.all([
        issueLists(repository, late),
        me(late).catch(unlessPaused),
      ]);
      const mine = new Set<string>();
      const listed = rows.map((row) => {
        const task = toTask(row, repository, login);
        if (login && isMine(row, login)) mine.add(task.id);
        return { task };
      });
      return {
        ...{ listed, mine, whole: !!login },
        missing: partial ? missing(repository) : undefined,
      };
    },
    last: ({ repository }) =>
      issueLists
        .last(repository)
        ?.rows.map((row) => toTask(row, repository, me.peek())),
    readAt: ({ repository }) => issueLists.readAt(repository),
    forget: ({ repository }) => issueLists.forget(repository),
    // GitHub takes a closed issue out of the open list at once, but its search can find
    // it much later. Until then no list has it.
    unlisted({ repository }, listed: Task[]) {
      const known = new Map(listed.map((task) => [task.id, task]));
      for (const [id, mergedAt] of closing)
        if (known.get(id)?.completed || Date.now() > mergedAt + listedWithin)
          closing.delete(id);
      return [...closing.keys()].filter(
        (id) => homeOf(id) === repository.toLowerCase() && !known.has(id),
      );
    },
    beside: async () => anyIssue,
    besideList: async () => anyIssue,
    explain: (error, repository = "", readAt) =>
      listProblem(error, repository, readAt),
    async check({ repository }) {
      await requireIssues(read, repository);
      return {};
    },
    async detail(id) {
      const [issue, login] = await Promise.all([
        findIssue(id),
        me().catch(() => undefined),
      ]);
      if (!issue) throw issueNotThere();
      return {
        ...toTask(issue, homeOf(id), login),
        digest: issueDigest(issue.title, issue.body),
        criteria: criteriaOf(issue.body ?? undefined),
      };
    },
    async state(id) {
      const issue = await findIssue(id);
      return (
        issue && {
          title: issue.title,
          state: issue.state === "CLOSED" ? "complete" : "open",
        }
      );
    },
    wrote: writers.wroteIssue,
    hasOutside: writers.issueHasOutside,
    linkedPulls: (id) => readLinkedPulls(readIssue, id),
    origin,
    settle,
    completes: createClosings(readIssue),
    kept: {
      ...keeps(issueLists, issueAnswer),
      ...{ name: "issues", keyOf: ({ repository }) => repository },
    },
  };

  async function readOpenPR(
    repository: string,
    number: number,
  ): Promise<PR | undefined> {
    if (!isRepository(repository)) return;
    const readAt = Date.now();
    const found = await pulls.readOne(repository, number);
    if (!found) return;
    return {
      ...found.pr,
      readAt,
      mine: wrote(
        found.author,
        found.author ? await me().catch(() => undefined) : undefined,
      ),
    };
  }
  const assignedPRs = byKey(
    watched("assigned pull", async (key: string) => {
      const [repository, number] = key.split("#");
      return readOpenPR(repository, Number(number));
    }),
    60,
    undefined,
    1024,
    (key, _, readAt) => pace.rest(key.split("#", 1)[0], readAt, "pulls"),
    together((key) => key.split("#", 1)[0]),
  );

  const code: CodeReads = {
    ...branches,
    ...findings,
    ...merges,
    stacks,
    whyRefused,
    // Who the owner is there.
    me,
    readReviewRequests: () => readReviewRequests(readGitHub),
    // The open pull requests of everybody.
    listPulls: (repository: string, late?: Late) => openPulls(repository, late),
    // The last answer, without a read.
    lastPulls: (repository: string) => openPulls.last(repository),
    // When the list of a repository was read. Without a read.
    pullsReadAt: (repository: string) => openPulls.readAt(repository),
    // Ducky merged it, so an older answer that calls it open is wrong.
    isMerged,
    readCommenter: (repository: string) => readCommenter(readCode, repository),
    readOwner: (repository: string) => readOwner(readCode, repository),
    // A pull request of an agent that no list holds, if it is open. One that ended is
    // asked for again after some minutes, because it can open again.
    async readAssignedPR(repository: string, number: number, late: Late) {
      const [found] = await readOutcomes(repository, [number], late).get(
        number,
      )!;
      if (found?.state !== "OPEN") return;
      const pr = await assignedPRs(
        repository.toLowerCase() + "#" + number,
        late,
      );
      return pr && !isMerged(pr.url) ? pr : undefined;
    },
    readHealth: health.readHealth,
    readMergedFiles: (repository: string) => readMergedFiles(repository),
    readMergedTimes: watched("merged", (repository: string) =>
      readMergedTimes(readCode, repository),
    ),
    // `server/aftermath.ts` says when, so nothing is kept.
    readAftermath: watched(
      "merged",
      (repository: string, from: string, doubted: string[]) =>
        readAftermath(readCode, repository, from, doubted),
    ),
    // `server/lessons-rules.ts` says when, so nothing is kept.
    readStarts: watched("merged", (repository: string, numbers: number[]) =>
      readStarts(readCode, repository, numbers),
    ),
    // Only after a click, so nothing is kept.
    readEnded: (repository: string) => readEnded(readCode, repository),
    readPersonComments: (repository: string, number: number) =>
      readPersonComments(readCode, repository, number),
    readOpenPR,
    readOutcomes: (...wanted: Parameters<typeof readOutcomes>) =>
      readOutcomes(...wanted),
    rerunChecks: health.rerunChecks,
    wrotePull: writers.wrotePull,
    pullHasOutside: writers.pullHasOutside,
    // After a merge, the next decision reads what it changed. The answer to the page
    // does not wait for that.
    settleMerge(repository: string, url: string) {
      merged.add(url.toLowerCase());
      openPulls.renew(repository);
      issueLists.renew(repository);
      readOutcomes.outdate(repository);
      health.outdateHealth(repository);
      // One that is based on the merged branch gets another base.
      assignedPRs.outdate((key) =>
        key.startsWith(repository.toLowerCase() + "#"),
      );
      branches.outdateBranches(repository);
    },
    kept: { ...keeps(openPulls, z.array(openPull)), name: "pulls" },
  };
  return { tasks, code };
}

export default {
  create,
  elsewhere: {
    check: {
      what: "GitHub",
      help: (name) =>
        `The gh command of ${name} is missing or signed out. Install it there and run: gh auth login`,
      run: (_, { run }) =>
        run({ argv: ["gh", "auth", "status"], timeout: 10_000 }),
    },
    clone: (repository, folder) => ["gh", "repo", "clone", repository, folder],
  },
  limits: createGitHubLimits,
} satisfies Adapter;
