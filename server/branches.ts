// The two names of a branch. On this Mac it keeps the one that Ducky gave it, so its launch,
// its agents and its worktree are found as before. On the code service it can have the one that
// the bot chose. Only this file translates between them.
import { randomBytes } from "node:crypto";
import { fillName, nameBlanks, whyNotName } from "../shared/branches.ts";
import { isLaunchBranch, launchBranch } from "../shared/launch.ts";
import { numberOf, repositoryOf } from "../shared/links.ts";
import {
  type BranchName,
  type SentName,
  type ShownName,
} from "../shared/schema/branches.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { hasCode } from "../shared/tasks.ts";
import { type Context } from "./context.ts";
import { type Git } from "./git.ts";
import { hashOf } from "./leads.ts";
import { branchOf } from "./orchestrators/index.ts";
import { titlesFor } from "./reviews.ts";
import { ok, refuse, type Answer } from "./route.ts";
import { type Services } from "./services.ts";
import { type Outcome } from "./sources/roles.ts";
import { type AgentHints } from "./sources/sources-reads.ts";
import { type Stores } from "./storage/index.ts";
import { alone } from "./worktrees.ts";

type Branches = Pick<Stores, "branches">;

// Each start has a new key, and only its hash is kept.
export function giveNameKey(
  { branches }: Branches,
  address: string,
  launch: string,
  prompt: string,
) {
  if (!prompt.includes(nameBlanks.key)) return prompt;
  const key = randomBytes(32).toString("base64url");
  branches.saveKey(launch, hashOf(key));
  return fillName(prompt, { address, key });
}

// The launch whose branch gets a name with this key.
export function findName(
  { branches, projects }: Pick<Stores, "branches" | "projects">,
  key: string,
): string | undefined {
  const launch = branches.ownerOf(hashOf(key));
  const record = launch && projects.assignment(launch);
  return record && record.status !== "failed" ? launch : undefined;
}

// What the page shows of the names in these projects.
export const shownNames = (
  { branches }: Branches,
  visible: { sourceId: string }[],
) =>
  branches
    .list()
    .filter((b) => visible.some((p) => p.sourceId === b.sourceId))
    .flatMap(({ launch, local, refused, remote, usual }): ShownName[] => {
      const last = usual && refused.at(-1);
      return remote || last ? [{ launch, local, remote, refused: last }] : [];
    });

// The first push refuses a branch that exists, whatever it has. A usual one would move it to a
// newer commit.
export const firstPush = (name: string) =>
  `git push --force-with-lease=refs/heads/${name}: origin HEAD:refs/heads/${name}`;

const answered = (push: string, command: string, note?: string) =>
  ok({ push, command, note });

const usual = (local: string, note?: string) =>
  answered(local, "git push origin HEAD", note);

const unchecked = () =>
  refuse(
    502,
    "Ducky could not check this name. Send the same again in a minute.",
  );

// Whether a branch of this Mac has a commit. Git also says no when it cannot tell, so another
// question makes sure that it answers.
async function has(git: Git, cwd: string, branch: string, commit: string) {
  if (await git.contains(cwd, branch, commit)) return true;
  await git.refs(cwd, ["refs/heads/" + branch]);
  return false;
}

// What a bot asks just before its first push. One at a time for each repository, so two tasks
// never get the same name.
export async function receiveName(
  ducky: Pick<
    Context,
    "bots" | "branches" | "overview" | "projects" | "services" | "workflows"
  >,
  launch: string,
  sent: SentName,
): Promise<Answer> {
  const { bots, branches, projects, workflows } = ducky;
  const { git } = ducky.services;
  const assignment = projects.assignment(launch)!;
  const project = projects.list().find((p) => p.id === assignment.projectId);
  if (!project || !hasCode(project))
    return refuse(
      409,
      "The project of this work has no code service in Ducky any more. Do not push.",
    );
  const { repository, sourceId } = project;
  const same = repository.toLowerCase();

  // The branch of this launch on this Mac. Undefined when its worktree is on another one.
  async function findLocal() {
    const place = assignment.workspaceId;
    const tree = place && (await git.worktrees(sourceId)).get(place);
    if (tree && isLaunchBranch(launch, tree.branch)) return tree.branch;
    const found = await git.branchesOf(sourceId, launchBranch(launch));
    return found.length === 1 ? found[0] : undefined;
  }

  async function decide(): Promise<Answer> {
    const early = workflows.run(launch)?.early;
    if (early && !early.end)
      return refuse(
        409,
        "The code that this work started from is not merged yet. Do not push. Ducky says when.",
      );
    const local = await findLocal();
    if (!local)
      return refuse(
        409,
        `This worktree is not on the branch of its work. Go back to ${launchBranch(launch)}, then send the name again.`,
      );
    const [origin, titles, base] = await Promise.all([
      git.remoteBranches(sourceId),
      titlesFor(ducky as Context, project!),
      git.defaultBranch(sourceId),
    ]);
    let record: BranchName = branches.of(launch) ?? {
      ...{ launch, sourceId, repository, local },
      ...{ refused: [], pulls: [], at: new Date().toISOString() },
    };
    const save = (change: Partial<BranchName>) => {
      record = { ...record, ...change };
      branches.save(record);
    };

    if (record.usual) return usual(local);
    if (!record.remote && origin.has(local)) {
      await git.unfollow(sourceId, local);
      save({ usual: true });
      return usual(local);
    }
    if (record.remote) {
      const { pulls, remote } = record;
      const tip = origin.get(remote);
      const isOurs =
        tip !== undefined &&
        (pulls.length > 0 ||
          ((await has(git, sourceId, local, tip)) &&
            !(base && (await git.contains(sourceId, base, tip)))));
      if (tip === undefined || isOurs) {
        // A stop between two steps can have left the setting out.
        await git.follow(sourceId, local, remote);
        return answered(
          remote,
          isOurs
            ? `git push origin HEAD:refs/heads/${remote}`
            : firstPush(remote),
        );
      }
      // Somebody made this branch since, so the next push must not go there.
      await git.unfollow(sourceId, local);
      save({ remote: undefined });
    } else await git.unfollow(sourceId, local);

    const reason = whyNotName(sent, {
      existing: [...origin.keys()],
      reserved: branches
        .list()
        .filter((b) => b.repository.toLowerCase() === same)
        .flatMap((b) => b.remote ?? []),
      fallback: branchOf(base ?? ""),
      titles,
      taskId: assignment.taskId,
      bots: bots.list().map((b) => b.name),
    });
    if (reason) {
      const isLast = record.refused.length > 0;
      save({
        refused: [...record.refused, reason],
        usual: isLast || undefined,
      });
      return isLast ? usual(local, reason) : refuse(409, reason);
    }
    // Saved before the answer, so before the first push.
    await git.follow(sourceId, local, sent.name);
    save({ remote: sent.name });
    return answered(sent.name, firstPush(sent.name));
  }
  // Nothing is saved after a question that failed, so the same request works later.
  return alone("names " + same, () => decide().catch(unchecked));
}

// How long a pull request of somebody else is not read again.
const strangerFor = 60_000;

type Named = BranchName & { remote: string };

type WithPulls = { prs: PR[] };

// The reads of the code service, with the names of this Mac on one side and those of the
// service on the other. Each one asks `given` at the moment of the call.
export function withNames(
  given: Services,
  { branches }: Branches,
  gitNow: () => Git,
) {
  const strangers = new Map<string, { head: string; until: number }>();

  const rowsOf = (repository?: string) =>
    branches
      .list()
      .filter(
        (row): row is Named =>
          !!row.remote &&
          row.repository.toLowerCase() === repository?.toLowerCase(),
      );
  const rowOf = (repository: string, name: string) =>
    rowsOf(repository).find((row) =>
      [row.local, launchBranch(row.launch), row.remote].includes(name),
    );

  // Whether a pull request is the one of this work. The name alone never proves it, because
  // anyone can make a branch with it. Rejects when the service or Git does not answer.
  async function isOurs(row: BranchName, number: number, known?: string) {
    if (row.pulls.includes(number)) return true;
    const key = row.launch + " " + number;
    const stranger = strangers.get(key);
    if (
      stranger &&
      stranger.until > Date.now() &&
      stranger.head === (known ?? stranger.head)
    )
      return false;
    const head =
      known ?? (await given.readMergeFacts(row.repository, number)).head;
    if (await has(gitNow(), row.sourceId, row.local, head)) {
      branches.bind(row.launch, number);
      return true;
    }
    strangers.set(key, { head, until: Date.now() + strangerFor });
    return false;
  }

  const ours = async <T>(
    row: BranchName,
    found: T[],
    number: (one: T) => number,
  ) => {
    const proven = await Promise.all(found.map((p) => isOurs(row, number(p))));
    return found.filter((_, i) => proven[i]);
  };

  // The rows that a pull request can belong to. None for one that has its names already.
  const candidates = (pr: PR, rows = rowsOf(repositoryOf(pr.url))) =>
    pr.remote || pr.isCrossRepository !== false
      ? []
      : rows.filter((row) => row.local !== pr.branch);
  const named = (pr: PR, { local, remote }: Named): PR => ({
    ...pr,
    ...{ branch: local, remote },
  });
  const boundTo = (pr: PR, rows?: Named[]) =>
    candidates(pr, rows).find((row) => row.pulls.includes(pr.number));
  async function translate(pr: PR): Promise<PR> {
    const bound = boundTo(pr);
    if (bound) return named(pr, bound);
    const row = candidates(pr).find((r) => r.remote === pr.branch);
    return row && (await isOurs(row, pr.number, pr.headRefOid))
      ? named(pr, row)
      : pr;
  }
  const translateAll = (prs: PR[]) => Promise.all(prs.map(translate));
  const withPulls = async <T extends WithPulls>(found: T): Promise<T> => ({
    ...found,
    prs: await translateAll(found.prs),
  });

  const withHints = <H extends Pick<AgentHints, "branches"> | undefined>(
    hints: H,
    rows = branches.list(),
  ): H =>
    hints && {
      ...hints,
      branches: [
        ...hints.branches,
        ...rows.flatMap(({ local, remote }) =>
          remote && hints.branches.includes(local) ? [remote] : [],
        ),
      ],
    };

  // The owner gave the branch another name on the service, which its pull request keeps.
  async function renamed(row: BranchName, pr: PR): Promise<PR> {
    const isUsual = pr.branch === row.local;
    try {
      await gitNow().follow(row.sourceId, row.local, pr.branch);
    } catch {
      return { ...pr, branch: row.local, remote: pr.branch };
    }
    branches.save({
      ...(branches.of(row.launch) ?? row),
      remote: isUsual ? undefined : pr.branch,
      usual: isUsual || undefined,
    });
    return isUsual ? pr : { ...pr, branch: row.local, remote: pr.branch };
  }

  const reads: Pick<
    Services,
    | "lastListed"
    | "readAssignedPR"
    | "readBranch"
    | "readBranchPRs"
    | "readOpenPR"
    | "readOpenPRs"
    | "readOutcomes"
    | "readProjectSources"
    | "readPublished"
    | "readSources"
    | "readTaskPRs"
  > = {
    readOutcomes(repository, wanted, late) {
      const rows = new Map(
        wanted.flatMap((item) => {
          const row =
            typeof item === "string" ? rowOf(repository, item) : undefined;
          return row ? [[item, row] as const] : [];
        }),
      );
      if (!rows.size) return given.readOutcomes(repository, wanted, late);
      const found = given.readOutcomes(
        repository,
        [
          ...new Set(
            wanted.flatMap((item) => {
              const row = rows.get(item);
              return row ? [row.remote, row.local, ...row.pulls] : [item];
            }),
          ),
        ],
        late,
      );
      const join = async (row: Named): Promise<Outcome[]> => {
        const [there, ...own] = await Promise.all(
          [row.remote, row.local, ...row.pulls].map((item) => found.get(item)!),
        );
        const proven = await ours(row, there, (p) => p.number);
        return [
          ...new Map([...proven, ...own.flat()].map((p) => [p.number, p])),
        ].map(([, p]) => p);
      };
      return new Map(
        wanted.map((item) => {
          const row = rows.get(item);
          if (!row) return [item, found.get(item)!];
          const joined = join(row);
          // The caller can stop at the first one that fails.
          joined.catch(() => {});
          return [item, joined];
        }),
      );
    },
    async readBranch(repository, branch, commit, late) {
      const row = rowOf(repository, branch);
      const found = await given.readBranch(
        ...([repository, row?.remote ?? branch, commit, late] as const),
      );
      const { prNumber } = found;
      return row && prNumber && !(await isOurs(row, prNumber))
        ? { ...found, prNumber: undefined }
        : found;
    },
    async readBranchPRs(repository, branch, late) {
      const row = rowOf(repository, branch);
      const urls = await given.readBranchPRs(
        ...([repository, row?.remote ?? branch, late] as const),
      );
      return row ? ours(row, urls, numberOf) : urls;
    },
    async readPublished(repository, wanted) {
      const there = (name: string) => rowOf(repository, name)?.remote ?? name;
      const found = await given.readPublished(repository, {
        ...wanted,
        branches: [...new Set(wanted.branches.map(there))],
      });
      return {
        ...found,
        branches: new Map(
          wanted.branches.flatMap((name) => {
            const pulls = found.branches.get(there(name));
            return pulls ? [[name, pulls] as const] : [];
          }),
        ),
      };
    },
    async readOpenPR(repository, number) {
      const pr = await given.readOpenPR(repository, number);
      if (!pr || pr.isCrossRepository !== false) return pr;
      const row = rowsOf(repository).find((r) => r.pulls.includes(number));
      return row && pr.branch !== row.remote ? renamed(row, pr) : translate(pr);
    },
    async readAssignedPR(repository, number, late) {
      const pr = await given.readAssignedPR(repository, number, late);
      return pr && translate(pr);
    },
    readOpenPRs: async (repository) =>
      translateAll(await given.readOpenPRs(repository)),
    readTaskPRs: async (...args) => withPulls(await given.readTaskPRs(...args)),
    async readSources(ids, hints, ...more) {
      const found = await given.readSources(ids, withHints(hints), ...more);
      // It only shows them, and one project must not hide the others.
      const prs = found.prs.map((pr) => translate(pr).catch(() => pr));
      return { ...found, prs: await Promise.all(prs) };
    },
    readProjectSources: async (tasks, repository, ids, hints, older) =>
      withPulls(
        await given.readProjectSources(
          ...([tasks, repository, ids, withHints(hints), older] as const),
        ),
      ),
    lastListed(tasks, repository, linked, hints, withheld) {
      const found = given.lastListed(
        ...([tasks, repository, linked, withHints(hints), withheld] as const),
      );
      const rows = rowsOf(repository);
      return {
        ...found,
        prs: found.prs.map((pr) => {
          const row = boundTo(pr, rows);
          return row ? named(pr, row) : pr;
        }),
      };
    },
  };
  return Object.fromEntries(
    Object.entries({
      ...reads,
      branchNameOf: branches.of,
    }).map(([name, value]) => [name, { value, writable: true }]),
  ) as PropertyDescriptorMap;
}
