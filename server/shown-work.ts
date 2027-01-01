// The code service can show a commit, a pull request or a comment late, so a step waits two
// minutes after an agent ended. Once what that agent did can be seen there, nothing has to
// wait. That proof is saved with its launch, so the page and the server agree.
import { checkState, lastCheck } from "../shared/final.ts";
import { agentIdOf, settledAfter } from "../shared/launches.ts";
import { type Findings } from "../shared/findings.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { why } from "./refreshes.ts";
import { type Services } from "./services.ts";
import { type Work } from "./signals.ts";
import { type Stores } from "./storage/index.ts";
import { type Facts, type Pull, type Turn } from "./workflows-types.ts";

export const proofEvery = 15_000;
export const proofSaving = 30_000;

type Kind = "code" | "open" | "review" | "fix" | "conflicts" | "final";

// The launch or the message of each turn that `readFacts` read.
export type Read = {
  records: Partial<Record<Exclude<Kind, "review" | "final">, Assignment>>;
  reviewers: Map<string, Assignment>;
  // The answer of an agent after it was blocked in its final check.
  final?: Assignment;
  findings?: Findings;
};

type Turned = {
  kind: Kind;
  // For a review, the launch of the reviewer, whose report and comments count.
  id: string;
  record: Assignment;
};

// What the proof of one turn is about.
type Sought = Turned & {
  runId: string;
  repository: string;
  root: string;
  // The worktree of its agent.
  path?: string;
  branch?: string;
  number?: number;
};

type Seen = {
  pull?: Pick<Pull, "head" | "conflicts">;
  findings?: Findings;
};

type Waited = Sought & {
  // The message of the next step. Once it is sent, nothing waits for this proof.
  nextStep?: string;
  end: number;
  // Absent when the code service has few points left.
  next?: number;
  timer?: NodeJS.Timeout;
};

export function createShownWork(
  services: Services,
  stores: Pick<Stores, "local" | "projects">,
) {
  const { local, projects } = stores;
  const waited = new Map<string, Waited>();
  const running = new Set<Promise<unknown>>();
  let ask: (work: Work) => void = () => {};
  let closed = false;

  const reportOf = ({ runId, record }: Sought, id = record.requestId) =>
    local.reports(runId).find((r) => r.id === id);

  const isClean = async ({ path }: Sought) =>
    !!path && !(await services.git.uncommitted(path));

  const headOf = async ({ path, root }: Sought) =>
    path ? (await services.git.worktrees(root)).get(path)?.head : undefined;

  // The commit of its report, else the one of its worktree, when nothing is left there.
  const commitOf = async (sought: Sought) =>
    reportOf(sought)?.commit ??
    ((await isClean(sought)) ? await headOf(sought) : undefined);

  // Its worktree has nothing that a pull request could have.
  async function isUnchanged(sought: Sought) {
    const { path, root } = sought;
    const head = await headOf(sought);
    if (!head || !(await isClean(sought))) return false;
    const base = await services.git.defaultBranch(root);
    return (
      !!base &&
      !(await services.git.beyondRef(
        path!,
        head,
        "refs/remotes/origin/" + base,
      ))
    );
  }

  async function isShown(sought: Sought, { pull, findings }: Seen) {
    const { kind, record, id } = sought;
    if (kind === "code" || kind === "open")
      return !!pull || (await isUnchanged(sought));
    if (kind === "review") {
      const said = reportOf(sought, id)?.said;
      if (!said) return false;
      return said.every(({ number }) =>
        [...(findings?.threads ?? []), ...(findings?.texts ?? [])].some(
          (found) => found.launch === id && found.number === number,
        ),
      );
    }
    if (!pull?.head) return false;
    const commit = await commitOf(sought);
    if (pull.head !== commit) return false;
    if (kind === "conflicts")
      return commit !== record.revision && pull.conflicts !== undefined;
    if (kind === "final")
      return commit !== record.revision || (await isClean(sought));
    // Each comment that was sent is resolved, deleted, or answered.
    return (
      !!findings &&
      (record.findings ?? []).every(({ id, comments }) => {
        const now = findings.threads.find((t) => t.id === id);
        return !now || now.resolved || now.comments > comments;
      })
    );
  }

  // Whether the proof of this kind needs the comments of the pull request.
  const needsFindings = ({ kind, id, ...sought }: Sought) =>
    kind === "fix" ||
    (kind === "review" &&
      !!reportOf({ kind, id, ...sought }, id)?.said?.length);

  const readFindings = ({ repository, number }: Sought) =>
    services.readFindings(repository, number!, "", "fresh");

  function save({ record }: Sought, end: number) {
    const shown = new Date(end).toISOString();
    const sent = projects.publication(record.requestId);
    if (sent) return projects.savePublication({ ...sent, shown });
    const launch = projects.assignment(record.requestId);
    if (launch) projects.confirm({ ...launch, shown });
  }

  // At `reserve`, and while the service refuses, the two minutes stay.
  const pace = () => {
    const level = services.limits.level();
    if (level === "reserve" || services.limits.held()) return;
    return level === "saving" ? proofSaving : proofEvery;
  };

  const drop = (key: string) => {
    clearTimeout(waited.get(key)?.timer);
    waited.delete(key);
  };

  function plan(key: string) {
    const found = waited.get(key);
    if (!found || closed) return;
    clearTimeout(found.timer);
    const over = found.end + settledAfter + 1;
    const at = Math.min(found.next ?? over, over);
    found.timer = setTimeout(
      () => follow(key),
      Math.max(0, at - Date.now()),
    ).unref();
  }

  // Reads this pull request only, and decides nothing.
  async function look(key: string, found: Waited) {
    const { repository, number, branch } = found;
    if (number === undefined) {
      // The service can show a new pull request late.
      if (!branch) return false;
      const all = await services
        .readOutcomes(repository, [branch], "fresh")
        .get(branch)!;
      return all.some((p) => p.state === "OPEN");
    }
    const pr =
      found.kind === "review"
        ? undefined
        : await services.readOpenPR(repository, number);
    const seen: Seen = {
      // The facts of a check name the commit `head` already.
      pull: pr && { head: pr.headRefOid, conflicts: pr.conflicts },
      findings: needsFindings(found) ? await readFindings(found) : undefined,
    };
    if (!(await isShown(found, seen))) return false;
    // A later end can have taken its place meanwhile.
    if (waited.get(key) === found) save(found, found.end);
    return true;
  }

  function follow(key: string) {
    const found = waited.get(key);
    if (!found || closed) return;
    if (found.nextStep && projects.publication(found.nextStep))
      return drop(key);
    const work: Work = { kind: "workflow", id: found.runId };
    // At the end of the two minutes, the check goes on without a proof.
    if (Date.now() > found.end + settledAfter) {
      drop(key);
      return ask(work);
    }
    if (found.next === undefined || found.next > Date.now()) return plan(key);
    const every = pace();
    found.next = every && Date.now() + every;
    plan(key);
    if (!every) return;
    const looking = why
      .run({ kind: "decision" }, () => look(key, found))
      .then((shown) => {
        if (!shown || waited.get(key) !== found) return;
        drop(key);
        ask(work);
      })
      // The next look tries again.
      .catch(() => {})
      .finally(() => running.delete(looking));
    running.add(looking);
  }

  // Each turn of an agent that ended well, less than two minutes ago.
  function turnsOf(run: Run, { turns, reviews }: Facts, read: Read) {
    const found: (Turned & { turn: Turn; rested: () => void })[] = [];
    const add = (
      kind: Kind,
      turn: Turn,
      record: Assignment | undefined,
      rested: (turn: Turn) => void,
      id = record?.requestId,
    ) => {
      if (turn.kind !== "done" || turn.rested || !record) return;
      found.push({
        ...{ kind, turn, record, id: id! },
        rested: () => rested({ kind: "done", rested: true }),
      });
    };
    for (const kind of ["code", "open", "fix", "conflicts"] as const) {
      // Once the next step has begun, nothing waits for the code.
      if (kind === "code" && turns.open.kind !== "none") continue;
      add(kind, turns[kind], read.records[kind], (turn) => {
        turns[kind] = turn;
      });
    }
    const last = lastCheck(run);
    const state = last && checkState(last);
    // Only work that the final check sent back waits for its agent to rest.
    if (state?.kind === "sent")
      add(
        "final",
        turns.final,
        read.final ?? projects.assignment(state.requestId),
        (turn) => (turns.final = turn),
      );
    for (const review of reviews)
      add(
        "review",
        review.turn,
        read.reviewers.get(review.requestId!),
        (turn) => (review.turn = turn),
        review.requestId,
      );
    return found;
  }

  return {
    // At the end of the facts of a check: what was seen counts as if the two minutes were over.
    async seek(
      run: Run,
      facts: Facts,
      catalog: Catalog,
      read: Read,
      { repository, root }: { repository: string; root: string },
    ) {
      // Without a code service, nothing waits for one.
      if (run.next.local) return;
      const pull =
        facts.pull && facts.pull !== "unread" ? facts.pull : undefined;
      const open = pull?.state === "OPEN" ? pull : undefined;
      // The waits that this check still has a turn for.
      const current = new Set<string>();
      for (const { turn: _, rested, ...turned } of turnsOf(run, facts, read)) {
        const { record } = turned;
        const agent = catalog.agents.find((a) => a.id === agentIdOf(record));
        if (!agent) continue;
        const end = Math.max(
          Date.parse(record.createdAt),
          Date.parse(agent.updatedAt),
        );
        const sought: Sought = {
          ...turned,
          ...(turned.kind === "code" && { nextStep: run.next.open?.requestId }),
          ...{ runId: run.id, repository, root, path: agent.workspace?.id },
          ...{ branch: facts.branch, number: open?.number },
        };
        const key = record.requestId + " " + end;
        current.add(key);
        const known = waited.get(key);
        // Not more often than the look, however often the check runs, and never at
        // `reserve`.
        const mayRead =
          !!pace() &&
          (!known || (known.next !== undefined && known.next <= Date.now()));
        const shown = await (async () => {
          let findings = read.findings;
          if (!findings && open && needsFindings(sought)) {
            if (!mayRead) return false;
            findings = await readFindings(sought);
          }
          return isShown(sought, { pull: open, findings });
        })().catch(() => false);
        if (shown) {
          save(sought, end);
          rested();
          drop(key);
          continue;
        }
        const every = pace();
        const next = known?.next ?? (every && Date.now() + every);
        waited.set(key, { ...sought, end, next, timer: known?.timer });
        plan(key);
      }
      // Also the older wait of an agent that ended again.
      for (const [key, { runId }] of waited)
        if (runId === run.id && !current.has(key)) drop(key);
    },
    use(given: (work: Work) => void) {
      ask = given;
    },
    // The timers of what is due now. The tests count their time with it.
    due() {
      for (const key of [...waited.keys()]) follow(key);
    },
    async settled() {
      while (running.size) await Promise.allSettled(running);
    },
    close() {
      closed = true;
      for (const key of [...waited.keys()]) drop(key);
    },
  };
}

export type ShownWork = ReturnType<typeof createShownWork>;
