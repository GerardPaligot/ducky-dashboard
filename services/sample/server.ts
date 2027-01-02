import { z } from "zod";
import { criteriaOf } from "../../shared/criteria.ts";
import { health, type Health } from "../../shared/schema/health.ts";
import { standing } from "../../shared/schema/outside.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { type ChangedFile } from "../../shared/schema/rules.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import { type Findings } from "../../shared/findings.ts";
import { fromOutside, ofTeam } from "../../shared/outside.ts";
import { byKey, cached, keeps } from "../../server/sources/cache.ts";
import { explain, said } from "../../server/sources/problems.ts";
import {
  NotThere,
  wrote,
  type Adapter,
  type CodeReads,
  type Linked,
  type Outcome,
  type TasksReads,
  type Tools,
} from "../../server/sources/roles.ts";
import { partsOf, sample } from "./index.ts";

const { code, tasks } = sample;

// What its command prints about a task and a pull request.
const taskRow = z.object({
  number: z.number(),
  title: z.string(),
  text: z.string(),
  author: z.string(),
  // What the author is for the repository, which everybody can see. Absent for the owner.
  standing: standing.optional(),
  open: z.boolean(),
  // When the command that read it started. Ducky sets it.
  readAt: z.number().optional(),
});

const change = z.object({
  number: z.number(),
  title: z.string(),
  text: z.string(),
  author: z.string(),
  branch: z.string(),
  base: z.string(),
  head: z.string(),
  state: z.enum(["OPEN", "CLOSED", "MERGED"]),
  ci: z.enum(["pending", "passed", "failed"]),
  // As of a task.
  standing: standing.optional(),
  // When the command that read it started. Ducky sets it.
  readAt: z.number().optional(),
});

export type TaskRow = z.infer<typeof taskRow>;
export type Change = z.infer<typeof change>;

const none = { tasks: [], unchecked: 0 };

// Ducky keeps the lists for the time that a page needs.
const seconds = 60;

function create({ gate, read, watched }: Tools) {
  // The second word of a command is the repository.
  const readCode = gate.forCode(read, ([, repository]) => repository);
  const readTask = gate.forIssues(read, ([, repository]) => repository);
  const me = cached(
    watched("me", async () => z.string().parse(await read("sample", ["me"]))),
    3600,
  );

  const toTask = (repository: string, row: TaskRow): Task => ({
    id: `${repository.toLowerCase()}/${row.number}`,
    title: row.title,
    url: tasks!.words.url!(`${repository}/${row.number}`),
    completed: !row.open,
    author: row.standing && row.author,
    outside: row.standing && !ofTeam(row.standing) ? {} : undefined,
    // It has no links between tasks and no subtasks.
    relations: { blockedBy: none, blocking: none },
    openSubtasks: 0,
    readAt: row.readAt,
  });
  // With when the command that read them started.
  const readRows = async (repository: string) => {
    const readAt = Date.now();
    const rows = z
      .array(taskRow)
      .parse(await readTask("sample", ["tasks", repository]));
    return rows.map((row): typeof row => ({ ...row, readAt }));
  };
  const taskLists = byKey(watched("tasks", readRows), seconds);
  // Undefined when it is not there. Rejects when nobody can tell.
  async function findTask(id: string) {
    const { number, repository } = partsOf(id);
    const readAt = Date.now();
    const row = taskRow.parse(
      await readTask("sample", ["task", repository, String(number)]),
    );
    return { ...row, readAt };
  }
  const ifThere = <T>(answer: Promise<T>) =>
    answer.catch((error: unknown) => {
      if (!/not found/.test(said(error))) throw error;
      return undefined;
    });
  const beside = byKey(
    watched("beside", async (id) => {
      const row = await ifThere(findTask(id));
      const { repository } = partsOf(id);
      return row && { task: { ...toTask(repository, row), linkedOnly: true } };
    }),
    seconds,
    undefined,
    1024,
  );
  const anyTask: Linked = {
    due: beside.due,
    peek: beside.peek,
    read: (id, late) => beside(id, late),
  };
  const taskReads: TasksReads = {
    list: async ({ repository }, late) => ({
      listed: (await taskLists(repository, late)).map((row) => ({
        task: toTask(repository, row),
      })),
    }),
    async own({ repository }, late) {
      const [rows, owner] = await Promise.all([
        taskLists(repository, late),
        me(late),
      ]);
      const listed = rows.map((row) => ({ task: toTask(repository, row) }));
      const mine = rows.flatMap((row, i) =>
        row.open && row.author === owner ? listed[i].task.id : [],
      );
      return { listed, mine: new Set(mine), whole: true };
    },
    last: ({ repository }) =>
      taskLists.last(repository)?.map((row) => toTask(repository, row)),
    readAt: ({ repository }) => taskLists.readAt(repository),
    forget: ({ repository }) => taskLists.forget(repository),
    beside: async () => anyTask,
    besideList: async () => anyTask,
    explain: (error, what, readAt) =>
      explain(sample.name, error, { readAt, what }),
    async check({ repository }) {
      await readTask("sample", ["tasks", repository]);
      return {};
    },
    async detail(id) {
      const row = await ifThere(findTask(id));
      if (!row) throw new NotThere("This task is not in the sample.");
      return {
        ...toTask(partsOf(id).repository, row),
        digest: JSON.stringify([row.title, row.text]),
        criteria: criteriaOf(row.text),
      };
    },
    async state(id) {
      const row = await ifThere(findTask(id));
      return row && { title: row.title, state: row.open ? "open" : "complete" };
    },
    wrote: async (id) => (await findTask(id)).author === (await me()),
    async hasOutside(id) {
      const { standing = "owner" } = await findTask(id);
      return fromOutside({ open: true, standing });
    },
    linkedPulls: async () => [],
    async origin(id) {
      const row = await ifThere(findTask(id));
      if (!row) throw new NotThere("This task is not in the sample.");
      return {
        ...{ title: row.title, body: row.text, author: row.author },
        ...{ standing: row.standing ?? "owner", open: true },
        digest: JSON.stringify([row.title, row.text]),
      };
    },
    settle(id) {
      taskLists.forget(partsOf(id).repository);
      beside.forget(id);
    },
    kept: {
      ...keeps(taskLists, z.array(taskRow)),
      ...{ name: "sample tasks", keyOf: ({ repository }) => repository },
    },
  };

  // Every pull request, whatever its state.
  const readChanges = async (repository: string) => {
    const readAt = Date.now();
    const rows = z
      .array(change)
      .parse(await readCode("sample", ["changes", repository.toLowerCase()]));
    return rows.map((row): typeof row => ({ ...row, readAt }));
  };
  const changeLists = byKey(watched("changes", readChanges), seconds);
  const findChange = async (repository: string, number: number) =>
    (await readChanges(repository)).find((c) => c.number === number);
  const requireChange = async (repository: string, number: number) => {
    const found = await findChange(repository, number);
    if (!found) throw new NotThere("This change is not in the sample.");
    return found;
  };
  const urlOf = (repository: string, { number }: Change) =>
    code!.pull.url(repository, number);
  const toPull = (
    repository: string,
    row: Change,
    owner?: string,
  ): PR & { taskIds: string[] } => ({
    ...{ number: row.number, title: row.title, url: urlOf(repository, row) },
    ...{ branch: row.branch, baseRefName: row.base, headRefOid: row.head },
    ...{ ci: row.ci, review: "unknown", intoDefault: row.base === "main" },
    ...{ baseRefOid: "b".repeat(40), isCrossRepository: false },
    ...{ conflicts: false, unresolved: 0, mergeState: "allowed" },
    readAt: row.readAt,
    mine: wrote(row.author, owner),
    taskIds: tasks!.references(row.text),
  });
  const toOutcome = (repository: string, row: Change): Outcome => ({
    ...{ number: row.number, title: row.title, state: row.state },
    ...{ url: urlOf(repository, row), isCrossRepository: false },
    taskIds: tasks!.references(row.text),
  });
  const merged = new Set<string>();

  const codeReads: CodeReads = {
    async listPulls(repository, late) {
      const owner = await me(late).catch(() => undefined);
      return (await changeLists(repository, late))
        .filter((row) => row.state === "OPEN")
        .map((row) => ({
          pr: toPull(repository, row, owner),
          author: row.author,
          authored: row.author === owner,
        }));
    },
    lastPulls: (repository) =>
      changeLists
        .last(repository)
        ?.filter((row) => row.state === "OPEN")
        .map((row) => ({
          pr: toPull(repository, row, me.peek()),
          author: row.author,
          authored: row.author === me.peek(),
        })),
    pullsReadAt: (repository) => changeLists.readAt(repository),
    async readOpenPR(repository, number) {
      const [found, owner] = await Promise.all([
        findChange(repository, number),
        me().catch(() => undefined),
      ]);
      return found?.state === "OPEN"
        ? toPull(repository, found, owner)
        : undefined;
    },
    readAssignedPR: (repository, number) =>
      codeReads.readOpenPR(repository, number),
    readOutcomes(repository, wanted) {
      const all = readChanges(repository);
      all.catch(() => {});
      return new Map(
        wanted.map((item) => {
          const found = all.then((rows) =>
            rows
              .filter((c) => c.number === item || c.branch === item)
              .map((row) => toOutcome(repository, row)),
          );
          found.catch(() => {});
          return [item, found];
        }),
      );
    },
    async readPRState(url) {
      const repository = code!.pull.repositoryOf(url)!;
      return (await requireChange(repository, Number(url.split("/").at(-1))))
        .state;
    },
    isMerged: (url) => merged.has(url),
    readBranchPRs: async (repository, branch) =>
      (await readChanges(repository))
        .filter((c) => c.branch === branch && c.state === "OPEN")
        .map((c) => urlOf(repository, c)),
    async readBranch(repository, branch, commit) {
      const rows = await readChanges(repository);
      return {
        prNumber: rows.find((c) => c.branch === branch && c.state === "OPEN")
          ?.number,
        pushed: rows.some((c) => c.head === commit),
      };
    },
    async readPublished(repository, { branches, heads }) {
      const rows = (await readChanges(repository)).map((row) => ({
        ...{ ...toOutcome(repository, row), headRefOid: row.head },
        branch: row.branch,
      }));
      return {
        heads: new Map(
          heads.map((id) => [id, rows.filter((r) => r.headRefOid === id)]),
        ),
        branches: new Map(
          branches.map((name) => [
            name,
            rows.filter((r) => r.branch === name && r.state === "OPEN"),
          ]),
        ),
        pushed: new Set(),
      };
    },
    me,
    readCommenter: async () => ({ account: await me(), audience: "public" }),
    readOwner: async (repository) => ({
      ...{ account: await me(), owner: code!.ownerOf(repository) },
      audience: "public",
    }),
    wrotePull: async (repository, number) =>
      (await requireChange(repository, number)).author === (await me()),
    async pullHasOutside(repository, number) {
      const { standing = "owner" } = await requireChange(repository, number);
      return fromOutside({ open: true, standing });
    },
    async readFindings(repository, number): Promise<Findings> {
      const { head } = await requireChange(repository, number);
      return { head, threads: [] };
    },
    async readHealth(repository): Promise<Health> {
      return health.parse(await readCode("sample", ["branch", repository]));
    },
    async rerunChecks(repository, commit) {
      await readCode("sample", ["rerun", repository, commit]);
    },
    readMergedFiles: async () => ({ pulls: [] }),
    readMergedTimes: async () => [],
    async readAftermath(repository, from) {
      await readChanges(repository);
      return {
        ...{ merges: [], reverts: [], breaks: [], passed: [], from },
        to: new Date().toISOString(),
      };
    },
    async readStarts(repository) {
      await readChanges(repository);
      return [];
    },
    readEnded: async () => [],
    readPersonComments: async () => [],
    async readMerge(repository, number) {
      const { base, state, title } = await requireChange(repository, number);
      return { base, state, title };
    },
    async readMergeFacts(repository, number) {
      const [row, rows] = await Promise.all([
        requireChange(repository, number),
        taskLists(repository),
      ]);
      const closes = tasks!.references(row.text).flatMap((id) => {
        const task = rows.find((t) => t.number === partsOf(id).number);
        return task ? [{ id, title: task.title, open: task.open }] : [];
      });
      return {
        ...{ url: urlOf(repository, row), number, title: row.title, closes },
        ...{ state: row.state, head: row.head, base: row.base },
        ...{ commits: 1, files: 1, methods: ["squash"], deletesBranch: false },
      };
    },
    readChangedFiles: async (repository, number) =>
      (await readCode("sample", [
        ...["files", repository, String(number)],
      ])) as ChangedFile[],
    async mergePull(repository, number, method, head) {
      await readCode("sample", [
        ...["merge", repository, String(number), method, head],
      ]);
    },
    whyRefused(error) {
      const reason = said(error).match(/^refused: (.+)$/m)?.[1];
      return reason === undefined ? undefined : { reason };
    },
    settleMerge(repository, url) {
      merged.add(url);
      changeLists.renew(repository);
      taskLists.renew(repository);
    },
    kept: { ...keeps(changeLists, z.array(change)), name: "sample changes" },
  };
  return { tasks: taskReads, code: codeReads };
}

export default { create } satisfies Adapter;
