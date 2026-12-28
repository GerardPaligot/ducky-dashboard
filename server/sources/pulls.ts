import { z } from "zod";
import { longLived } from "../../shared/links.ts";
import { type CI, type PR } from "../../shared/schema/pulls.ts";
import {
  graphql,
  matchesRepo,
  nodesOf,
  notFoundAnswer,
  prTaskIds,
  validRepository,
} from "./github.ts";
import { type Read } from "./run.ts";

const page = z.object({
  hasNextPage: z.boolean(),
  endCursor: z.string().nullable(),
});

const pageFields = "pageInfo { hasNextPage endCursor }";

const context = z.discriminatedUnion("__typename", [
  z.object({
    __typename: z.literal("CheckRun"),
    name: z.string(),
    status: z.string(),
    conclusion: z.string().nullable(),
    startedAt: z.string().nullable(),
    checkSuite: z
      .object({
        workflowRun: z
          .object({
            event: z.string(),
            workflow: z.object({ name: z.string() }),
          })
          .nullable(),
      })
      .nullable(),
  }),
  z.object({
    __typename: z.literal("StatusContext"),
    context: z.string(),
    state: z.string(),
    createdAt: z.string(),
  }),
]);

type Context = z.infer<typeof context>;

const commits = nodesOf(
  z.object({
    commit: z.object({
      statusCheckRollup: z
        .object({ contexts: nodesOf(context).extend({ pageInfo: page }) })
        .nullable(),
    }),
  }),
);

const threads = nodesOf(z.object({ isResolved: z.boolean() })).extend({
  pageInfo: page,
});

const from = (cursor?: string | null) =>
  cursor ? `, after: ${JSON.stringify(cursor)}` : "";

const checkFields = (
  after?: string | null,
) => `commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100${from(after)}) { ${pageFields} nodes {
      __typename
      ... on CheckRun { name status conclusion startedAt checkSuite { workflowRun { event workflow { name } } } }
      ... on StatusContext { context state createdAt }
    } } } } } }`;

const threadFields = (after?: string | null) =>
  `reviewThreads(first: 100${from(after)}) { nodes { isResolved } ${pageFields} }`;

const row = z.object({
  number: z.int(),
  title: z.string(),
  url: z.string().regex(/^https:\/\/github\.com\//),
  state: z.string(),
  body: z.string(),
  headRefName: z.string(),
  headRefOid: z.string().regex(/^[a-f0-9]{40}$/),
  baseRefName: z.string(),
  isDraft: z.boolean(),
  isCrossRepository: z.boolean(),
  reviewDecision: z.string().nullable(),
  mergeable: z.string(),
  mergeStateStatus: z.string(),
  updatedAt: z.string(),
  viewerDidAuthor: z.boolean(),
  isMergeQueueEnabled: z.boolean(),
  // Empty when the account was deleted.
  author: z.object({ login: z.string() }).nullable(),
  // Without a name when this account cannot see who it is.
  reviewRequests: nodesOf(
    z.object({ requestedReviewer: z.object({}).nullable() }),
  ).nullable(),
  latestReviews: nodesOf(z.object({ state: z.string() })).nullable(),
  // Unlike "latestReviews", without the comments that came after them.
  latestOpinionatedReviews: nodesOf(z.object({ state: z.string() })).nullable(),
  closingIssuesReferences: nodesOf(
    z.object({ url: z.string().regex(/^https:\/\/github\.com\//) }),
  ).nullable(),
  baseRepository: z
    .object({ defaultBranchRef: z.object({ name: z.string() }).nullable() })
    .nullable(),
  // GitHub has none when the branch is gone.
  baseRef: z
    .object({
      name: z.string(),
      target: z.object({ oid: z.string() }).nullable(),
      associatedPullRequests: nodesOf(z.object({ headRefOid: z.string() })),
    })
    .nullable(),
  reviewThreads: threads,
  commits,
});

type Row = z.infer<typeof row>;

// Everything that Ducky shows of a pull request. Two lists never ask for the same one.
const rowFields = `number title url state body headRefName headRefOid baseRefName isDraft isCrossRepository
    reviewDecision mergeable mergeStateStatus updatedAt viewerDidAuthor isMergeQueueEnabled
    author { login }
    reviewRequests(first: 100) { nodes { requestedReviewer { __typename } } }
    latestReviews(first: 100) { nodes { state } }
    latestOpinionatedReviews(first: 100) { nodes { state } }
    closingIssuesReferences(first: 100) { nodes { url } }
    baseRepository { defaultBranchRef { name } }
    baseRef { name target { oid } associatedPullRequests(states: MERGED, first: 20, orderBy: { field: UPDATED_AT, direction: DESC }) { nodes { headRefOid } } }
    ${threadFields()}
    ${checkFields()}`;

const numbers = nodesOf(z.object({ number: z.int() }));

const list = nodesOf(row).extend({ totalCount: z.int(), pageInfo: page });

const listFields = (first: number, after?: string | null) =>
  `pullRequests(states: OPEN, first: ${first}${from(after)}, orderBy: { field: CREATED_AT, direction: DESC }) { totalCount ${pageFields} nodes { ${rowFields} } }`;

const openAnswer = z.object({
  data: z.object({
    requested: numbers,
    authored: numbers,
    repository: z.object({
      pullRequests: list,
      latestIssue: nodesOf(z.object({ updatedAt: z.string() })),
      openIssues: z.object({ totalCount: z.int() }),
      // A repository without a commit has none.
      defaultBranchRef: z
        .object({
          target: z.object({
            oid: z.string(),
            statusCheckRollup: z.object({ state: z.string() }).nullable(),
          }),
        })
        .nullable(),
    }),
  }),
});

const search = (repository: string, who: string) =>
  `search(type: ISSUE, first: 100, query: ${JSON.stringify(`repo:${repository} is:pr is:open ${who}:@me`)}) { nodes { ... on PullRequest { number } } }`;

// Enough for most repositories in one request.
const firstPage = 25;

// A project shows no more open pull requests than this.
const most = 50;

const checksOf = (found: Pick<Row, "commits">) =>
  found.commits.nodes.at(-1)?.commit.statusCheckRollup?.contexts;

function checkStatus(check: Context): CI {
  const state =
    check.__typename === "CheckRun"
      ? check.conclusion || check.status
      : check.state;
  switch (state) {
    case "FAILURE":
    case "ERROR":
    case "CANCELLED":
    case "ACTION_REQUIRED":
    case "TIMED_OUT":
    case "STARTUP_FAILURE":
    case "STALE":
      return "failed";
    case "EXPECTED":
    case "PENDING":
    case "QUEUED":
    case "WAITING":
    case "IN_PROGRESS":
    case "REQUESTED":
      return "pending";
    case "SUCCESS":
      return "passed";
    default:
      return "unknown";
  }
}

// GitHub also gives the runs that a newer one took the place of. gh pr checks finds the
// last one of each job in the same way.
function latestChecks(contexts: Context[]) {
  const startOf = (check: Context) =>
    Date.parse(
      (check.__typename === "CheckRun" ? check.startedAt : check.createdAt) ??
        "",
    ) || 0;
  const latest = new Map<string, Context>();
  for (const check of contexts) {
    const run =
      check.__typename === "CheckRun"
        ? check.checkSuite?.workflowRun
        : undefined;
    const key = JSON.stringify(
      check.__typename === "CheckRun"
        ? [check.name, run?.workflow.name, run?.event]
        : [check.context],
    );
    const known = latest.get(key);
    if (!known || startOf(check) >= startOf(known)) latest.set(key, check);
  }
  return [...latest.values()];
}

// GitHub works out conflicts only when asked, so its first answer is UNKNOWN.
const conflicts = new Map([
  ["CONFLICTING", true],
  ["MERGEABLE", false],
]);

const isIntoDefault = ({ baseRef, baseRepository }: Row) =>
  !!baseRef && baseRef.name === baseRepository?.defaultBranchRef?.name;

// GitHub can keep a branch after its merge. What is merged into it later does not
// reach the default branch.
const canBeLeftover = (found: Row) =>
  !!found.baseRef &&
  !longLived.has(found.baseRef.name) &&
  !isIntoDefault(found) &&
  found.baseRef.associatedPullRequests.nodes.some(
    (merged) => merged.headRefOid === found.baseRef?.target?.oid,
  );

// What the pages after the first one say. A part is undefined when it was not read.
type More = {
  contexts: Context[];
  // More checks exist, and GitHub did not give them.
  hidden: boolean;
  // The open review threads.
  unresolved?: number;
  leftover?: boolean;
};

function mergeStateOf(found: Row, leftover?: boolean): PR["mergeState"] {
  // Without it, "allowed" would be a guess.
  if (leftover === undefined) return;
  // It counts in every state, because gh would only add the pull request to it.
  if (found.isMergeQueueEnabled) return "queue";
  if (leftover) return "leftover";
  switch (found.mergeStateStatus) {
    case "CLEAN":
    case "HAS_HOOKS":
    // A check that is not required did not pass. `ci` says it.
    case "UNSTABLE":
      return "allowed";
    case "BEHIND":
      return "behind";
    case "BLOCKED":
      return found.reviewDecision === "REVIEW_REQUIRED"
        ? "approval"
        : "blocked";
    default:
      return "unknown";
  }
}

function toPR(
  found: Row,
  { contexts, hidden, unresolved, leftover }: More,
  requestedFromMe: boolean,
): Open {
  const checks = latestChecks(contexts)
    .filter(
      (check) =>
        check.__typename !== "CheckRun" ||
        !["SKIPPED", "NEUTRAL"].includes(check.conclusion ?? ""),
    )
    .map((check) => ({
      name: check.__typename === "CheckRun" ? check.name : check.context,
      status: checkStatus(check),
    }));
  if (hidden)
    checks.push({ name: "Checks beyond the first 100", status: "unknown" });
  const states = new Set(checks.map((c) => c.status));
  const ci = (["failed", "pending", "unknown", "passed"] as const).find(
    (status) => states.has(status),
  );
  const { reviewDecision: decision } = found;
  const said = (state: string, reviews: Row["latestReviews"]) =>
    !decision && reviews?.nodes.some((r) => r.state === state);
  const review =
    decision === "CHANGES_REQUESTED" ||
    said("CHANGES_REQUESTED", found.latestOpinionatedReviews) ||
    said("CHANGES_REQUESTED", found.latestReviews)
      ? "changes"
      : requestedFromMe ||
          found.reviewRequests?.nodes.some((r) => r.requestedReviewer)
        ? "requested"
        : decision === "APPROVED" || said("APPROVED", found.latestReviews)
          ? "approved"
          : decision === "REVIEW_REQUIRED"
            ? "pending"
            : "unknown";
  const taskIds = prTaskIds({
    body: found.body,
    closingIssuesReferences: found.closingIssuesReferences?.nodes,
  });
  return {
    author: found.author?.login,
    authored: found.viewerDidAuthor,
    pr: {
      number: found.number,
      title: found.title,
      url: found.url,
      branch: found.headRefName,
      headRefOid: found.headRefOid,
      baseRefName: found.baseRefName,
      baseRefOid: found.baseRef?.target?.oid,
      intoDefault: isIntoDefault(found),
      taskId: taskIds[0],
      taskIds,
      isCrossRepository: found.isCrossRepository,
      ci,
      checks,
      review,
      draft: found.isDraft,
      updatedAt: found.updatedAt,
      reviewRequestedFromMe: requestedFromMe,
      conflicts: conflicts.get(found.mergeable),
      mergeState: mergeStateOf(found, leftover),
      unresolved,
    },
  };
}

export type Open = {
  pr: PR & { taskIds: string[] };
  author?: string;
  // This account opened it.
  authored: boolean;
};

// What the lists of issues and the health of the default branch depend on. When a part
// stays the same, they do too.
export type Marks = { issues: string; branch: string; openIssues: number };

export type OpenPulls = { pulls: Open[]; marks: Marks };

const moreAnswer = z.object({
  data: z.object({
    repository: z.record(
      z.string(),
      z.object({
        reviewThreads: threads.optional(),
        commits: commits.optional(),
        totalCount: z.number().optional(),
      }),
    ),
  }),
});

// The rest of what the first page of each pull request does not hold. All of them share
// each request.
async function readMore(read: Read, repository: string, rows: Row[]) {
  const found = new Map<number, More>();
  let left = rows.flatMap((r) => {
    const contexts = checksOf(r);
    const { nodes, pageInfo } = r.reviewThreads;
    found.set(r.number, {
      contexts: [...(contexts?.nodes ?? [])],
      hidden: !!contexts?.pageInfo.hasNextPage,
      unresolved: pageInfo.hasNextPage
        ? undefined
        : nodes.filter((thread) => !thread.isResolved).length,
      leftover: canBeLeftover(r) ? undefined : false,
    });
    const next = {
      ...{ number: r.number, base: r.baseRefName },
      open: nodes.filter((thread) => !thread.isResolved).length,
      threads: pageInfo.hasNextPage ? pageInfo.endCursor : null,
      checks: contexts?.pageInfo.hasNextPage
        ? contexts.pageInfo.endCursor
        : null,
      leftover: canBeLeftover(r),
    };
    return next.threads || next.checks || next.leftover ? [next] : [];
  });
  while (left.length) {
    const fields = left.flatMap(
      ({ number, base, threads, checks, leftover }) => [
        threads || checks
          ? `p${number}: pullRequest(number: ${number}) { ${threads ? threadFields(threads) : ""} ${checks ? checkFields(checks) : ""} }`
          : "",
        // A branch that already received pull requests, such as `staging`, lasts after its
        // merge.
        leftover
          ? `b${number}: pullRequests(baseRefName: ${JSON.stringify(base)}, states: MERGED) { totalCount }`
          : "",
      ],
    );
    let answer: z.infer<typeof moreAnswer>["data"]["repository"];
    try {
      answer = moreAnswer.parse(
        await graphql(
          read,
          repository,
          `repository(owner: $owner, name: $name) { ${fields.join(" ")} }`,
          "PullPages",
        ),
      ).data.repository;
    } catch {
      // The pull requests are right without it, and say what they lack.
      return found;
    }
    left = left.flatMap((before) => {
      const known = found.get(before.number)!;
      const next = { ...before, leftover: false };
      if (before.leftover)
        known.leftover = answer["b" + before.number]?.totalCount === 0;
      const { reviewThreads, ...rest } = answer["p" + before.number] ?? {};
      if (before.threads && reviewThreads) {
        next.open += reviewThreads.nodes.filter((t) => !t.isResolved).length;
        const { hasNextPage, endCursor } = reviewThreads.pageInfo;
        next.threads = hasNextPage ? endCursor : null;
        if (!hasNextPage) known.unresolved = next.open;
      }
      if (before.checks && rest.commits) {
        const contexts = checksOf({ commits: rest.commits });
        known.contexts.push(...(contexts?.nodes ?? []));
        known.hidden = !!contexts?.pageInfo.hasNextPage;
        next.checks = known.hidden ? contexts!.pageInfo.endCursor : null;
      }
      return next.threads || next.checks ? [next] : [];
    });
  }
  return found;
}

export function createPulls(read: Read) {
  // How many each repository had, to ask for the right number at once.
  const sizes = new Map<string, number>();

  async function complete(
    repository: string,
    rows: Row[],
    requested = new Set<number>(),
  ) {
    const more = await readMore(read, repository, rows);
    return rows.map((r) =>
      toPR(r, more.get(r.number)!, requested.has(r.number)),
    );
  }

  // Undefined for each one that GitHub does not have.
  async function readRows(repository: string, wanted: number[]) {
    const fields = wanted.map(
      (number) => `p${number}: pullRequest(number: ${number}) { ${rowFields} }`,
    );
    const answer = z
      .object({
        data: z.object({
          repository: z.record(z.string(), row.nullable()),
        }),
      })
      .parse(
        await graphql(
          read,
          repository,
          `repository(owner: $owner, name: $name) { ${fields.join(" ")} }`,
          "Pull",
        ).catch(notFoundAnswer),
      ).data.repository;
    return wanted.map((number) => answer["p" + number] ?? undefined);
  }

  // The open pull requests of a repository, those of this account also when there are
  // too many, and what tells whether its other lists changed.
  async function readOpen(repository: string): Promise<OpenPulls> {
    if (!validRepository(repository)) throw Error("Invalid repository");
    const name = repository.toLowerCase();
    // A few more, so that a new one does not cost another request.
    const known = sizes.get(name);
    const size =
      known === undefined
        ? firstPage
        : Math.min(Math.ceil((known + 3) / 5) * 5, most);
    const {
      requested,
      authored,
      repository: about,
    } = openAnswer.parse(
      await graphql(
        read,
        repository,
        `requested: ${search(repository, "review-requested")}
  authored: ${search(repository, "author")}
  repository(owner: $owner, name: $name) {
    defaultBranchRef { target { oid ... on Commit { statusCheckRollup { state } } } }
    latestIssue: issues(first: 1, orderBy: { field: UPDATED_AT, direction: DESC }) { nodes { updatedAt } }
    openIssues: issues(states: OPEN) { totalCount }
    ${listFields(size)}
  }`,
        "Pulls",
      ),
    ).data;
    const { totalCount, nodes, pageInfo } = about.pullRequests;
    sizes.set(name, totalCount);
    const rows = [...nodes];
    if (pageInfo.hasNextPage && rows.length < most) {
      const rest = z
        .object({
          data: z.object({ repository: z.object({ pullRequests: list }) }),
        })
        .parse(
          await graphql(
            read,
            repository,
            `repository(owner: $owner, name: $name) { ${listFields(most - rows.length, pageInfo.endCursor)} }`,
            "Pulls",
          ),
        ).data.repository.pullRequests;
      rows.push(...rest.nodes);
    }
    const fromMe = new Set(requested.nodes.map((r) => r.number));
    const missing =
      totalCount > rows.length
        ? [...new Set([...authored.nodes, ...requested.nodes])]
            .map((r) => r.number)
            .filter((number) => !rows.some((r) => r.number === number))
        : [];
    if (missing.length)
      rows.push(
        ...(await readRows(repository, [...new Set(missing)])).flatMap((r) =>
          r?.state === "OPEN" ? r : [],
        ),
      );
    const branch = about.defaultBranchRef?.target;
    return {
      pulls: await complete(repository, rows, fromMe),
      marks: {
        // A pull request can say that it closes an issue without changing the issue.
        issues: JSON.stringify([
          about.latestIssue.nodes.at(0)?.updatedAt,
          about.openIssues.totalCount,
          rows.map((r) => [
            r.number,
            r.closingIssuesReferences?.nodes.map((i) => i.url),
          ]),
        ]),
        branch: `${branch?.oid} ${branch?.statusCheckRollup?.state}`,
        openIssues: about.openIssues.totalCount,
      },
    };
  }

  // The ones that are wanted together share a request.
  type Wanted = {
    number: number;
    resolve(found: Promise<Open | undefined>): void;
  };
  const queues = new Map<string, Wanted[]>();
  function flush(repository: string) {
    const queue = queues.get(repository)!;
    queues.delete(repository);
    const wanted = [...new Set(queue.map(({ number }) => number))];
    const answer = readRows(repository, wanted).then(async (rows) => {
      const found = rows.filter((r) => !!r);
      const open = found.filter(
        (r) => r.state === "OPEN" && matchesRepo(r, repository),
      );
      const prs = await complete(repository, open);
      return { known: new Set(found.map((r) => r.number)), prs };
    });
    for (const { number, resolve } of queue)
      resolve(
        answer.then(({ known, prs }) => {
          if (!known.has(number))
            throw Error("GitHub has no such pull request");
          return prs.find(({ pr }) => pr.number === number);
        }),
      );
  }
  return {
    readOpen,
    // Undefined when it is not open.
    readOne: (repository: string, number: number) =>
      new Promise<Open | undefined>((resolve) => {
        const queue = queues.get(repository);
        if (queue) queue.push({ number, resolve });
        else {
          queues.set(repository, [{ number, resolve }]);
          queueMicrotask(() => flush(repository));
        }
      }),
  };
}
