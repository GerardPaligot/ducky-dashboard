import { criteriaOf } from "../../shared/criteria.ts";
import { toTask } from "../../shared/written.ts";
import { Refusal } from "../../server/refusal.ts";
import {
  NotThere,
  type Adapter,
  type CodeReads,
  type Home,
  type Linked,
  type Outcome,
  type TasksReads,
  type Tools,
} from "../../server/sources/roles.ts";

// What answers for a project without a task list or without a code service. It starts no
// command: the work comes from the store of Ducky, and there is no pull request.

// Only a request for something that such a project does not have comes here.
const noCode = (): never => {
  throw new Refusal(409, "This project has no code service.");
};

const nothingKept = {
  name: "none",
  peek: () => undefined,
  readAt: () => undefined,
  restore() {},
};

function create({ written }: Tools): { tasks: TasksReads; code: CodeReads } {
  const find = (id: string) => written().find((w) => w.id === id);
  const inList = ({ tasks }: Home) =>
    written()
      .filter((w) => w.sourceId === tasks.id && !w.doneAt && !w.parent)
      .map(toTask);
  const listed = (home: Home) => inList(home).map((task) => ({ task }));
  const peek = (id: string) => {
    const work = find(id);
    return work && { task: { ...toTask(work), linkedOnly: true } };
  };
  const beside: Linked = {
    due: () => false,
    peek,
    read: async (id) => peek(id),
  };
  const tasks: TasksReads = {
    list: async (home) => ({ listed: listed(home) }),
    own: async (home) => ({
      listed: listed(home),
      mine: new Set(inList(home).map((t) => t.id)),
      whole: true,
    }),
    last: inList,
    readAt: () => Date.now(),
    forget() {},
    beside: async () => beside,
    besideList: async () => beside,
    explain: () => "Ducky could not read the work of this project.",
    check: async () => ({}),
    async detail(id) {
      const work = find(id);
      if (!work) throw new NotThere("Ducky does not have this work any more.");
      return {
        ...toTask(work),
        digest: JSON.stringify([work.title, work.text]),
        criteria: criteriaOf(work.text),
      };
    },
    async state(id) {
      const work = find(id);
      return (
        work && {
          title: work.title,
          state: work.doneAt ? "complete" : "open",
        }
      );
    },
    wrote: async (id) => !!find(id),
    // Only the owner writes here.
    origin: async () => "inside",
    hasOutside: async () => false,
    linkedPulls: async () => [],
    kept: { ...nothingKept, keyOf: ({ tasks: { id = "" } }) => id },
  };
  const code: CodeReads = {
    listPulls: async () => [],
    lastPulls: () => [],
    pullsReadAt: () => undefined,
    readOpenPR: async () => undefined,
    readAssignedPR: async () => undefined,
    readOutcomes: (_, wanted) =>
      new Map(wanted.map((item) => [item, Promise.resolve<Outcome[]>([])])),
    readPRState: async () => noCode(),
    isMerged: () => false,
    readBranchPRs: async () => [],
    readBranch: async () => ({ pushed: false }),
    readPublished: async (_, { heads, branches }) => ({
      heads: new Map(heads.map((id) => [id, []])),
      branches: new Map(branches.map((name) => [name, []])),
      pushed: new Set(),
    }),
    me: async () => noCode(),
    readCommenter: async () => noCode(),
    readOwner: async () => noCode(),
    wrotePull: async () => noCode(),
    pullHasOutside: async () => noCode(),
    readFindings: async () => noCode(),
    readHealth: async () => undefined,
    rerunChecks: async () => noCode(),
    readMergedFiles: async () => ({ pulls: [] }),
    readMergedTimes: async () => [],
    readAftermath: async (_, from) => ({
      ...{ merges: [], reverts: [], breaks: [], passed: [], from },
      to: new Date().toISOString(),
    }),
    readStarts: async () => [],
    readEnded: async () => [],
    readPersonComments: async () => [],
    readMerge: async () => noCode(),
    readMergeFacts: async () => noCode(),
    readChangedFiles: async () => noCode(),
    mergePull: async () => noCode(),
    whyRefused: () => undefined,
    settleMerge() {},
    kept: nothingKept,
  };
  return { tasks, code };
}

export default { create } satisfies Adapter;
