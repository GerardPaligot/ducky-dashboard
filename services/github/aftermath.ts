import { z } from "zod";
import { startsWithin } from "../../shared/health.ts";
import { commitId } from "../../shared/schema/basics.ts";
import { said } from "../../server/sources/problems.ts";
import { type Aftermath } from "../../server/sources/roles.ts";
import { type Read } from "../../server/sources/run.ts";
import { graphql, nodesOf, notFoundAnswer } from "./api.ts";
import { checksOn, checksOf, checksQuery, judge, mainline } from "./health.ts";
import { isRepository } from "./index.ts";

// What became of the merged pull requests: which ones were taken back, and which ones broke
// the default branch. It reads lists, and never asks for one pull request after the other.

const day = 24 * 60 * 60_000;

// How many pages of each list are read, and how many things one request asks about.
const most = { pulls: 20, commits: 10 };
const size = { checks: 20, names: 25 };

// The author of a merged pull request can still change it, and each name costs points. So a
// read asks for no more of one pull request, and of all of them.
const mostNames = { each: 25, all: 250 };

const time = z.iso.datetime();

const page = z.object({
  hasNextPage: z.boolean(),
  endCursor: z.string().nullable(),
});

const after = (cursor?: string | null) =>
  cursor ? `, after: ${JSON.stringify(cursor)}` : "";

const commit = z.object({ oid: commitId, message: z.string() });

const pull = z.object({
  number: z.int().positive(),
  updatedAt: time,
  mergedAt: time,
  baseRefName: z.string(),
  headRefName: z.string(),
  body: z.string(),
  mergeCommit: commit.nullable(),
  // The oldest first.
  commits: nodesOf(z.object({ commit })).extend({ totalCount: z.number() }),
});

type Pull = z.infer<typeof pull>;

const pullsAnswer = z.object({
  data: z.object({
    repository: z.object({
      // A repository without a commit has none.
      defaultBranchRef: z.object({ name: z.string() }).nullable(),
      pullRequests: nodesOf(pull).extend({ pageInfo: page }),
    }),
  }),
});

const pullsQuery = (
  cursor?: string | null,
) => `repository(owner: $owner, name: $name) {
    defaultBranchRef { name }
    pullRequests(states: MERGED, first: 50${after(cursor)}, orderBy: { field: UPDATED_AT, direction: DESC }) {
      nodes {
        number updatedAt mergedAt baseRefName headRefName body mergeCommit { oid message }
        commits(first: 100) { totalCount nodes { commit { oid message } } }
      }
      pageInfo { hasNextPage endCursor }
    }
  }`;

const landed = z.object({
  number: z.int().positive(),
  mergedAt: time.nullable(),
  baseRefName: z.string(),
});

const landedFields = "number mergedAt baseRefName";

const line = commit.extend({
  committedDate: time,
  parents: nodesOf(z.object({ oid: commitId })),
  statusCheckRollup: z.object({ state: z.string() }).nullable(),
  associatedPullRequests: nodesOf(landed),
});

type Line = z.infer<typeof line>;

const lineAnswer = z.object({
  data: z.object({
    repository: z.object({
      defaultBranchRef: z
        .object({
          name: z.string(),
          target: z.object({
            history: nodesOf(line).extend({ pageInfo: page }),
          }),
        })
        .nullable(),
    }),
  }),
});

const lineQuery = (
  cursor?: string | null,
) => `repository(owner: $owner, name: $name) {
    defaultBranchRef { name target { ... on Commit { history(first: 100${after(cursor)}) {
      nodes {
        oid committedDate message
        parents(first: 1) { nodes { oid } }
        statusCheckRollup { state }
        associatedPullRequests(first: 5) { nodes { ${landedFields} } }
      }
      pageInfo { hasNextPage endCursor }
    } } } }
  }`;

const namesAnswer = z.object({
  data: z.object({
    repository: z.record(
      z.string(),
      z.union([
        z.null().transform(() => []),
        landed.transform((pull) => [pull]),
        z
          .object({ associatedPullRequests: nodesOf(landed) })
          .transform((commit) => commit.associatedPullRequests.nodes),
        // Something else than a commit has this name.
        z.strictObject({}).transform(() => []),
      ]),
    ),
  }),
});

// Null for a commit that a forced push took away. Only a doubted one can be gone.
const answerOfChecks = z.object({
  data: z.object({ repository: z.record(z.string(), checksOn.nullable()) }),
});

const iso = (date: string | number) => new Date(date).toISOString();

const isSame = (id: string, oid: string) => oid.startsWith(id);

// What a text takes back, in the words that GitHub and Git write. A title or a quoted line is
// not enough, because anybody can write about a revert.
export function revertsIn(text: string, repository?: string) {
  const pulls = repository
    ? [
        ...text.matchAll(/^Reverts ([\w.-]+\/[\w.-]+)#([1-9]\d{0,8})\s*$/gm),
      ].flatMap(([, name, number]) =>
        name.toLowerCase() === repository.toLowerCase() ? Number(number) : [],
      )
    : [];
  const commits = [
    ...text.matchAll(/^This reverts commit ([0-9a-f]{7,40})\b/gm),
  ].map(([, id]) => id);
  return { pulls, commits };
}

// The commits that a pull request takes back, without those of its own.
function takenBackBy({ commits, mergeCommit }: Pull) {
  const own = commits.nodes.map((n) => n.commit);
  const gone = new Set<string>();
  const found: string[] = [];
  // The latest first, because a later one can take back what takes something back.
  for (const { message, oid } of own.toReversed()) {
    if (gone.has(oid)) continue;
    for (const id of revertsIn(message).commits) {
      const mine = own.find((c) => isSame(id, c.oid));
      if (mine) gone.add(mine.oid);
      else found.push(id);
    }
  }
  // The list is cut, and the message of a squash can have the others.
  if (commits.totalCount > 100 && mergeCommit)
    found.push(
      ...revertsIn(mergeCommit.message).commits.filter(
        (id) => !own.some((c) => isSame(id, c.oid)),
      ),
    );
  return found;
}

// The pull request that the button of GitHub takes back. Its author can write the same line
// later, but not change the branch of a merged pull request.
function takenBackByButton({ body, headRefName }: Pull, repository: string) {
  const number = Number(headRefName.match(/^revert-(\d+)-/)?.[1]);
  return revertsIn(body, repository).pulls.includes(number) ? [number] : [];
}

type Back = { by: { pull: number } | { commit: string } } & (
  { number: number } | { id: string }
);

// `Paused` and every failure of GitHub go to the caller, so an answer is never partly there.
export async function readAftermath(
  read: Read,
  repository: string,
  from: string,
  doubted: string[],
): Promise<Aftermath> {
  if (!isRepository(repository)) throw Error("Invalid GitHub repository");
  const now = Date.now();
  const start = Date.parse(from);
  const ask = (fields: string, name: "Aftermath" | "Mainline") =>
    graphql(read, repository, fields, name);

  const pulls: Pull[] = [];
  let branch: string | undefined;
  let missing = false;
  for (let i = 0, cursor: string | null | undefined; ; i++) {
    const { defaultBranchRef, pullRequests } = pullsAnswer.parse(
      await ask(pullsQuery(cursor), "Aftermath"),
    ).data.repository;
    const { nodes, pageInfo } = pullRequests;
    branch = defaultBranchRef?.name;
    pulls.push(...nodes);
    const last = nodes.at(-1);
    if (!pageInfo.hasNextPage || !last || Date.parse(last.updatedAt) < start)
      break;
    missing = i + 1 === most.pulls;
    if (missing) break;
    cursor = pageInfo.endCursor;
  }
  // Another pull request can change its place while the pages are read.
  const times = new Map(pulls.map((p) => [p.number, iso(p.mergedAt)]));

  const isLanded = (p: z.infer<typeof landed>) =>
    !!p.mergedAt && p.baseRefName === branch;
  const broken = await readBreaks(ask, isLanded, start, now, doubted);

  let isCut = false;
  const first = <T>(all: T[], count: number) => {
    isCut ||= all.length > count;
    return all.slice(0, count);
  };
  const back: Back[] = [
    ...pulls
      .filter((p) => p.baseRefName === branch)
      .flatMap((p): Back[] => {
        const by = { pull: p.number };
        return [
          ...takenBackByButton(p, repository).map((number) => ({ by, number })),
          ...first([...new Set(takenBackBy(p))], mostNames.each).map((id) => ({
            ...{ by, id },
          })),
        ];
      }),
    ...broken.direct.flatMap(({ message, oid }) =>
      revertsIn(message).commits.map((id) => ({ by: { commit: oid }, id })),
    ),
  ];
  const nameOf = (b: Back) =>
    "id" in b
      ? `object(expression: "${b.id}") { ... on Commit { associatedPullRequests(first: 5) { nodes { ${landedFields} } } } }`
      : `pullRequest(number: ${b.number}) { ${landedFields} }`;
  const names = first([...new Set(back.map(nameOf))], mostNames.all);
  const found = new Map<string, z.infer<typeof landed>[]>();
  for (let i = 0; i < names.length; i += size.names) {
    const batch = names.slice(i, i + size.names);
    const answer = namesAnswer.parse(
      await ask(
        `repository(owner: $owner, name: $name) { ${batch
          .map((name, n) => `n${n}: ${name}`)
          .join(" ")} }`,
        "Aftermath",
        // The text of a pull request can name one that is not there.
      ).catch(notFoundAnswer),
    ).data.repository;
    batch.forEach((name, n) => found.set(name, answer["n" + n] ?? []));
  }
  const reverts = new Map<string, Aftermath["reverts"][number]>();
  for (const b of back) {
    const [oldest] = (found.get(nameOf(b)) ?? [])
      .filter((p) => isLanded(p) && !("pull" in b.by && b.by.pull === p.number))
      .sort((x, y) => Date.parse(x.mergedAt!) - Date.parse(y.mergedAt!));
    // GitHub and Git often both say it.
    if (oldest)
      reverts.set(JSON.stringify([oldest.number, b.by]), {
        ...{ number: oldest.number, at: iso(oldest.mergedAt!) },
        ...b.by,
      });
  }
  const oldest = missing ? Date.parse(pulls.at(-1)!.updatedAt) : start;
  return {
    merges: [...times].map(([number, at]) => ({ number, at })),
    reverts: [...reverts.values()],
    breaks: broken.breaks,
    passed: broken.passed,
    // Without some of the names, nobody can say that nothing is missing.
    from: iso(isCut ? now : Math.max(oldest, broken.from)),
    to: iso(broken.to),
  };
}

// The merges that broke the default branch, and its commits without a pull request.
async function readBreaks(
  ask: (fields: string, name: "Mainline") => Promise<unknown>,
  isLanded: (pull: z.infer<typeof landed>) => boolean,
  start: number,
  now: number,
  doubted: string[],
) {
  const mergeOf = (c: Line) => c.associatedPullRequests.nodes.find(isLanded);
  const timeOf = (c: Line) =>
    Date.parse(mergeOf(c)?.mergedAt ?? c.committedDate);
  const lists = new Map<string, ReturnType<typeof checksOf>>();
  let hasCI = false;
  async function readChecks(ids: string[]): Promise<void> {
    if (!ids.length) return;
    let answer: unknown;
    try {
      answer = await ask(checksQuery(ids), "Mainline");
    } catch (error) {
      // GitHub ends a query that takes too long, and often each time again. Commits with
      // many checks need smaller ones.
      if (ids.length === 1 || !/HTTP 50[234]/.test(said(error))) throw error;
      const half = Math.ceil(ids.length / 2);
      await readChecks(ids.slice(0, half));
      return readChecks(ids.slice(half));
    }
    const { repository } = answerOfChecks.parse(answer).data;
    for (const id of ids) {
      const checks = repository["c" + id]?.statusCheckRollup ?? null;
      const { nodes, totalCount } = checks?.contexts ?? {
        ...{ nodes: [], totalCount: 0 },
      };
      // Those that are missing here can have failed.
      if (checks?.state !== "SUCCESS" && totalCount > nodes.length)
        throw Error("Incomplete checks");
      const list = checksOf(checks);
      lists.set(id, list);
      hasCI ||= list.length > 0;
    }
  }
  const kindOf = (id: string, at: number) => {
    const list = lists.get(id) ?? [];
    // CI needs some time to start, also for a commit that is not the latest one any more.
    const isNew = !list.length && now - at < startsWithin;
    return judge(list, at, now, isNew, hasCI)?.kind;
  };
  const decided = (commits: Line[]) =>
    commits.flatMap((c) => {
      const kind = kindOf(c.oid, timeOf(c));
      return kind === "passed" || kind === "broken" ? { c, kind } : [];
    });

  const all: Line[] = [];
  // The commits whose checks were read, the latest first.
  let known: Line[] = [];
  let isWhole = false;
  let cursor: string | null | undefined;
  for (let pages = 0; ;) {
    const next = mainline(all).slice(known.length, known.length + size.checks);
    if (!next.length) {
      // All of the branch was read.
      isWhole = pages > 0 && !cursor;
      if (isWhole || pages === most.commits) break;
      const branch = lineAnswer.parse(await ask(lineQuery(cursor), "Mainline"))
        .data.repository.defaultBranchRef;
      if (!branch) {
        isWhole = true;
        break;
      }
      const { nodes, pageInfo } = branch.target.history;
      all.push(...nodes);
      cursor = pageInfo.hasNextPage ? pageInfo.endCursor : undefined;
      pages++;
      continue;
    }
    await readChecks(next.flatMap((c) => (c.statusCheckRollup ? c.oid : [])));
    known = [...known, ...next];
    // An older one only matters when the first that was decided is broken: did it pass before?
    if (
      timeOf(next.at(-1)!) < start &&
      decided(known).at(-1)?.kind !== "broken"
    )
      break;
  }

  const waiting = known.toReversed().find((c) => {
    const at = timeOf(c);
    return at >= start && now - at < day && kindOf(c.oid, at) === "running";
  });
  // Everything before the first one that still runs.
  const over = waiting ? known.slice(known.indexOf(waiting) + 1) : known;
  const to = waiting ? timeOf(waiting) : now;
  const order = decided(over).toReversed();
  const first = order.findIndex((d) => d.kind === "passed");
  // Without an older one that passed, nobody can say which commit broke the branch.
  const isBlind =
    !isWhole &&
    (order[0]?.kind === "broken" ||
      (!!known.length && timeOf(known.at(-1)!) >= start));
  const breaks = order.flatMap(({ c, kind }, i): Aftermath["breaks"] => {
    const pull = mergeOf(c);
    return kind === "broken" && order[i - 1]?.kind === "passed" && pull
      ? [{ number: pull.number, at: iso(timeOf(c)), commit: c.oid }]
      : [];
  });

  const unread = doubted.filter((id) => !lists.has(id));
  for (let i = 0; i < unread.length; i += size.checks)
    await readChecks(unread.slice(i, i + size.checks));
  return {
    breaks,
    passed: doubted.filter((id) => kindOf(id, 0) === "passed"),
    // Also those with an older date, because a commit can be pushed long after it was made.
    direct: mainline(all).filter((c) => !mergeOf(c)),
    from: !isBlind ? start : first < 0 ? to : timeOf(order[first].c),
    to,
  };
}
