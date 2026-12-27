import { z } from "zod";
import { commenter, type Commenter } from "../../shared/schema/comments.ts";
import { type CI, type PR } from "../../shared/schema/pulls.ts";
import { longLived } from "../../shared/links.ts";
import { asanaReferences, issueReferences } from "../../shared/tasks.ts";
import { repository as followed } from "../config.ts";
import { type Git } from "../git.ts";
import { Refusal } from "../refusal.ts";
import { cached } from "./cache.ts";
import { type Read } from "./run.ts";

const check = z.object({
  name: z.string().optional(),
  workflowName: z.string().nullish(),
  context: z.string().optional(),
  conclusion: z.string().nullish(),
  state: z.string().optional(),
  status: z.string().optional(),
});

export const pullRequest = z.object({
  number: z.number().int(),
  title: z.string(),
  url: z.string().regex(/^https:\/\/github\.com\//),
  headRefName: z.string(),
  headRefOid: z
    .string()
    .regex(/^[a-f0-9]{40}$/)
    .optional(),
  baseRefName: z.string().optional(),
  body: z.string().nullish(),
  reviewDecision: z.string().nullish(),
  reviewRequests: z.array(z.unknown()).nullish(),
  latestReviews: z.array(z.object({ state: z.string() })).nullish(),
  isDraft: z.boolean().optional(),
  mergeable: z.string().nullish(),
  mergeStateStatus: z.string().nullish(),
  author: z.object({ login: z.string() }).nullish(),
  isCrossRepository: z.boolean().optional(),
  updatedAt: z.string().optional(),
  statusCheckRollup: z.array(check).nullish(),
  closingIssuesReferences: z
    .array(z.object({ url: z.string().regex(/^https:\/\/github\.com\//) }))
    .nullish(),
});

function checkStatus(c: z.infer<typeof check>): CI {
  switch (c.conclusion || c.state || c.status) {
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

// The rollup includes superseded runs and omits the event that distinguishes
// same-name jobs. gh pr checks resolves both on the current PR head.
async function currentChecks(
  read: Read,
  repo: string,
  row: z.infer<typeof pullRequest>,
): Promise<z.infer<typeof check>[]> {
  const checks = row.statusCheckRollup ?? [];
  const unique = new Map<string, z.infer<typeof check>>();
  for (const [index, run] of checks.entries()) {
    const key = run.name
      ? JSON.stringify([run.workflowName, run.name])
      : String(index);
    unique.set(key, unique.has(key) ? { name: run.name } : run);
  }
  // gh exposes the rollup as a bare list capped at one 100-context page, with
  // no totalCount or pageInfo, so a full page may hide later reruns.
  if (unique.size === checks.length && checks.length < 100) return checks;
  try {
    const current = await read("gh", [
      "pr",
      "checks",
      String(row.number),
      "--repo",
      repo,
      "--json",
      "name,state",
    ]);
    return z
      .array(z.object({ name: z.string(), state: z.string() }))
      .nonempty()
      .parse(current)
      .map(({ name, state }) => ({ name, conclusion: state }));
  } catch {
    const known = [...unique.values()];
    return checks.length < 100
      ? known
      : [...known, { name: "Checks beyond the first 100" }];
  }
}

// An issue that the description only mentions is not a link.
export function prTaskIds(
  row: Pick<z.infer<typeof pullRequest>, "body" | "closingIssuesReferences">,
) {
  const body = row.body ?? "";
  const headers = body.match(/^[ \t]*[*_]*asana[*_]*[ \t]*:.*$/gim);
  const closing = row.closingIssuesReferences?.map((issue) => issue.url) ?? [];
  return [
    ...asanaReferences(headers?.join("\n") ?? body),
    ...issueReferences(closing.join("\n")),
  ];
}

// GitHub works out conflicts only when asked, so its first answer is UNKNOWN.
const conflicts = new Map([
  ["CONFLICTING", true],
  ["MERGEABLE", false],
]);

// GitHub names ignore case.
export const wrote = (author?: string, me?: string) =>
  author && me ? author.toLowerCase() === me.toLowerCase() : undefined;

export async function graphql(
  read: Read,
  repo: string,
  fields: string,
): Promise<unknown> {
  const [owner, name] = repo.split("/");
  return read("gh", [
    ...["api", "graphql", "-f", "owner=" + owner, "-f", "name=" + name],
    "-f",
    `query=query($owner: String!, $name: String!) { ${fields} }`,
  ]);
}

const detailPages = z.object({
  data: z.object({
    repository: z.record(
      z.string(),
      z.object({
        isMergeQueueEnabled: z.boolean(),
        baseRepository: z
          .object({
            defaultBranchRef: z.object({ name: z.string() }).nullable(),
            pullRequests: z.object({ totalCount: z.number() }),
          })
          .nullable(),
        baseRef: z
          .object({
            name: z.string(),
            target: z.object({ oid: z.string() }).nullable(),
            associatedPullRequests: z.object({
              nodes: z.array(z.object({ headRefOid: z.string() })),
            }),
          })
          .nullable(),
        // Unlike "latestReviews", without the comments that came after them.
        latestOpinionatedReviews: z
          .object({ nodes: z.array(z.object({ state: z.string() })) })
          .nullish(),
        reviewThreads: z.object({
          nodes: z.array(z.object({ isResolved: z.boolean() })),
          pageInfo: z.object({
            hasNextPage: z.boolean(),
            endCursor: z.string().nullable(),
          }),
        }),
      }),
    ),
  }),
});

// What gh pr list does not say: the open review threads of a pull request, and
// whether its base branch has a merge queue, is left over from a merge or is the
// default branch, and the commit of that branch.
export type Details = {
  base?: string;
  unresolved: number;
  // Somebody asked for changes, and did not take it back.
  changes: boolean;
  queue: boolean;
  leftover: boolean;
  intoDefault: boolean;
};

type Page = z.infer<typeof detailPages>["data"]["repository"][string];

const isIntoDefault = ({ baseRef, baseRepository }: Page) =>
  !!baseRef && baseRef.name === baseRepository?.defaultBranchRef?.name;

// GitHub can keep a branch after its merge. What is merged into it later does not
// reach the default branch. A branch that already received pull requests, such as
// `staging`, lasts after its merge.
const isLeftover = (page: Page) =>
  !!page.baseRef &&
  !longLived.has(page.baseRef.name) &&
  !isIntoDefault(page) &&
  !page.baseRepository?.pullRequests.totalCount &&
  page.baseRef.associatedPullRequests.nodes.some(
    (merged) => merged.headRefOid === page.baseRef?.target?.oid,
  );

export async function readDetails(
  read: Read,
  repo: string,
  rows: Pick<z.infer<typeof pullRequest>, "number" | "baseRefName">[],
): Promise<Map<number, Details>> {
  const details = new Map<number, Details>();
  let pages = rows.map(({ number, baseRefName = "" }) => ({
    number,
    base: baseRefName,
    after: "",
  }));
  while (pages.length) {
    const fields = pages.map(
      ({ number, base, after }) =>
        `p${number}: pullRequest(number: ${number}) { isMergeQueueEnabled baseRepository { defaultBranchRef { name } pullRequests(baseRefName: ${JSON.stringify(base)}, states: MERGED) { totalCount } } baseRef { name target { oid } associatedPullRequests(states: MERGED, first: 20, orderBy: { field: UPDATED_AT, direction: DESC }) { nodes { headRefOid } } } latestOpinionatedReviews(first: 100) { nodes { state } } reviewThreads(first: 100${after && ", after: " + JSON.stringify(after)}) { nodes { isResolved } pageInfo { hasNextPage endCursor } } }`,
    );
    const { repository } = detailPages.parse(
      await graphql(
        read,
        repo,
        `repository(owner: $owner, name: $name) { ${fields.join(" ")} }`,
      ),
    ).data;
    pages = pages.flatMap(({ number, base }) => {
      const page = repository["p" + number];
      const { nodes, pageInfo } = page.reviewThreads;
      const open = nodes.filter((thread) => !thread.isResolved).length;
      const unresolved = (details.get(number)?.unresolved ?? 0) + open;
      details.set(number, {
        base: page.baseRef?.target?.oid,
        unresolved,
        changes: !!page.latestOpinionatedReviews?.nodes.some(
          (r) => r.state === "CHANGES_REQUESTED",
        ),
        queue: page.isMergeQueueEnabled,
        leftover: isLeftover(page),
        intoDefault: isIntoDefault(page),
      });
      if (!pageInfo.hasNextPage) return [];
      if (!pageInfo.endCursor) throw Error("Incomplete review threads");
      return [{ number, base, after: pageInfo.endCursor }];
    });
  }
  return details;
}

export async function readCommenter(
  read: Read,
  repo: string,
): Promise<Commenter> {
  const { viewer, repository } = z
    .object({
      data: z.object({
        viewer: z.object({ login: z.string() }),
        repository: z.object({ visibility: z.string() }),
      }),
    })
    .parse(
      await graphql(
        read,
        repo,
        "viewer { login } repository(owner: $owner, name: $name) { visibility }",
      ),
    ).data;
  return commenter.parse({
    account: viewer.login,
    audience: repository.visibility.toLowerCase(),
  });
}

// Without these details, "allowed" would be a guess. A queue counts in every state,
// because gh would only add the pull request to it.
function mergeStateOf(
  { mergeStateStatus, reviewDecision }: z.infer<typeof pullRequest>,
  detail?: Details,
): PR["mergeState"] {
  if (!mergeStateStatus || !detail) return;
  if (detail.queue) return "queue";
  if (detail.leftover) return "leftover";
  switch (mergeStateStatus) {
    case "CLEAN":
    case "HAS_HOOKS":
    // A check that is not required did not pass. `ci` says it.
    case "UNSTABLE":
      return "allowed";
    case "BEHIND":
      return "behind";
    case "BLOCKED":
      return reviewDecision === "REVIEW_REQUIRED" ? "approval" : "blocked";
    default:
      return "unknown";
  }
}

export async function toPR(
  read: Read,
  repo: string,
  row: z.infer<typeof pullRequest>,
  reviewRequestedFromMe: boolean,
  mine: boolean | undefined,
  details: () => Promise<Map<number, Details>>,
  taskIds = prTaskIds(row),
): Promise<PR> {
  const [current, detail] = await Promise.all([
    currentChecks(read, repo, row),
    details().then(
      (all) => all.get(row.number),
      () => undefined,
    ),
  ]);
  const checks = current
    .filter((c) => c.conclusion !== "SKIPPED" && c.conclusion !== "NEUTRAL")
    .map((c) => ({
      name: c.name || c.context || "Check",
      status: checkStatus(c),
    }));
  const states = new Set(checks.map((c) => c.status));
  const ci = (["failed", "pending", "unknown", "passed"] as const).find(
    (status) => states.has(status),
  );
  const decision = row.reviewDecision;
  const changes =
    decision === "CHANGES_REQUESTED" ||
    (!decision && detail?.changes) ||
    (!decision &&
      row.latestReviews?.some((r) => r.state === "CHANGES_REQUESTED"));
  const approved =
    decision === "APPROVED" ||
    (!decision && row.latestReviews?.some((r) => r.state === "APPROVED"));
  const requested = reviewRequestedFromMe || row.reviewRequests?.length;
  const review = changes
    ? "changes"
    : requested
      ? "requested"
      : approved
        ? "approved"
        : decision === "REVIEW_REQUIRED"
          ? "pending"
          : "unknown";
  return {
    number: row.number,
    title: row.title,
    url: row.url,
    branch: row.headRefName,
    headRefOid: row.headRefOid,
    baseRefName: row.baseRefName,
    baseRefOid: detail?.base,
    intoDefault: detail?.intoDefault,
    taskId: taskIds[0],
    taskIds,
    isCrossRepository: row.isCrossRepository,
    ci,
    checks,
    review,
    draft: row.isDraft,
    updatedAt: row.updatedAt,
    reviewRequestedFromMe,
    mine,
    conflicts: conflicts.get(row.mergeable ?? ""),
    mergeState: mergeStateOf(row, detail),
    unresolved: detail?.unresolved,
  };
}

// The one of the checkout that Ducky follows.
export async function repository(git: Pick<Git, "originUrl">) {
  const remote = await git.originUrl(followed, 18_000);
  const repo = remote.match(
    /^(?:https:\/\/github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/,
  )?.[1];
  if (!repo)
    throw new Refusal(
      409,
      "The checkout that Ducky follows has no GitHub origin.",
    );
  return repo;
}

export const prFields =
  "number,title,url,headRefName,headRefOid,baseRefName,isDraft,isCrossRepository,reviewDecision,reviewRequests,latestReviews,statusCheckRollup,updatedAt,closingIssuesReferences,mergeable,mergeStateStatus,author";

export function validRepository(repository: string) {
  return (
    /^[a-z0-9][a-z0-9-]*\/[\w.-]+$/i.test(repository) &&
    !/\/\.{1,2}$/.test(repository)
  );
}

const published = z.object({
  number: z.number().int(),
  title: z.string(),
  url: z.string().regex(/^https:\/\/github\.com\//),
  state: z.enum(["OPEN", "CLOSED", "MERGED"]),
  headRefOid: z.string(),
  isCrossRepository: z.boolean(),
});

const publishedList = z.object({ nodes: z.array(published) });

const publishedFields =
  "nodes { number title url state headRefOid isCrossRepository }";

export interface Published {
  // The pull requests that contain each commit. Empty when GitHub does not have it.
  heads: Map<string, z.infer<typeof published>[]>;
  // The open pull requests from each branch name, which can be in a fork.
  branches: Map<string, z.infer<typeof published>[]>;
  // The commits that a branch on GitHub still contains.
  pushed: Set<string>;
}

// A branch that contained the commit in the last fetch, and where it was then.
export type Push = { head: string; branch: string; tip: string };

// What GitHub has now of these commits and branches. Throws when any part failed.
export async function readPublished(
  read: Read,
  repository: string,
  wanted: { heads: string[]; branches: string[]; pushes: Push[] },
): Promise<Published> {
  if (!validRepository(repository)) throw Error("Invalid repository");
  const [owner, name] = repository.split("/");
  const found: Published = {
    heads: new Map(),
    branches: new Map(),
    pushed: new Set(),
  };
  const known = new Set<string>();
  const tips = new Map<string, string>();
  const ask = async (fields: string[]) =>
    z
      .object({
        data: z.object({ repository: z.record(z.string(), z.unknown()) }),
      })
      .parse(
        await read("gh", [
          ...["api", "graphql", "-f", "owner=" + owner, "-f", "name=" + name],
          "-f",
          `query=query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    ${fields.join("\n    ")}
  }
}`,
        ]),
      ).data.repository;
  const size = 25;
  for (let i = 0; i < wanted.heads.length; i += size) {
    const heads = wanted.heads.slice(i, i + size);
    const answer = await ask(
      heads.map(
        (head, n) =>
          `h${n}: object(oid: ${JSON.stringify(head)}) { ... on Commit { associatedPullRequests(first: 20) { ${publishedFields} } } }`,
      ),
    );
    heads.forEach((head, n) => {
      const commit = z
        .object({ associatedPullRequests: publishedList })
        .nullable()
        .parse(answer["h" + n]);
      if (commit) known.add(head);
      found.heads.set(head, commit?.associatedPullRequests.nodes ?? []);
    });
  }
  const names = [
    ...new Set([...wanted.branches, ...wanted.pushes.map((p) => p.branch)]),
  ];
  for (let i = 0; i < names.length; i += size) {
    const branches = names.slice(i, i + size);
    const answer = await ask(
      branches.flatMap((branch, n) => [
        `b${n}: ref(qualifiedName: ${JSON.stringify("refs/heads/" + branch)}) { target { oid } }`,
        `p${n}: pullRequests(headRefName: ${JSON.stringify(branch)}, states: OPEN, first: 20) { ${publishedFields} }`,
      ]),
    );
    branches.forEach((branch, n) => {
      const ref = z
        .object({ target: z.object({ oid: z.string() }) })
        .nullable()
        .parse(answer["b" + n]);
      if (ref) tips.set(branch, ref.target.oid);
      found.branches.set(branch, publishedList.parse(answer["p" + n]).nodes);
    });
  }
  for (const { head, branch, tip } of wanted.pushes)
    if (tips.get(branch) === tip) found.pushed.add(head);
  // The branch moved since. A forced push can have dropped the commit.
  const moved = wanted.pushes.filter(
    ({ head, branch }) =>
      !found.pushed.has(head) && known.has(head) && tips.has(branch),
  );
  for (let i = 0; i < moved.length; i += size) {
    const pushes = moved.slice(i, i + size);
    const answer = await ask(
      pushes.map(
        ({ head, branch }, n) =>
          `c${n}: ref(qualifiedName: ${JSON.stringify("refs/heads/" + branch)}) { compare(headRef: ${JSON.stringify(head)}) { aheadBy } }`,
      ),
    );
    pushes.forEach(({ head }, n) => {
      const { compare } = z
        .object({ compare: z.object({ aheadBy: z.number() }) })
        .parse(answer["c" + n]);
      if (compare.aheadBy === 0) found.pushed.add(head);
    });
  }
  return found;
}

export function matchesRepo(
  row: { url: string; number: number },
  repo: string,
) {
  return (
    row.url.toLowerCase() ===
    `https://github.com/${repo.toLowerCase()}/pull/${row.number}`
  );
}

export async function github(read: Read, repo: string, team = false) {
  const list = async (args: string[]) =>
    z
      .array(pullRequest)
      .parse(
        await read("gh", [
          "pr",
          "list",
          "--repo",
          repo,
          "--state",
          "open",
          "--limit",
          "50",
          "--json",
          prFields + ",body",
          ...args,
        ]),
      );
  const [mine, requests] = team
    ? [(await list([])).filter((row) => matchesRepo(row, repo)), []]
    : await Promise.all([
        list(["--author", "@me"]),
        list(["--search", "review-requested:@me"]),
      ]);
  const rows = new Map(mine.map((row) => [row.number, row]));
  for (const row of requests) rows.set(row.number, row);
  const requested = new Set(requests.map((row) => row.number));
  const authored = new Set(mine.map((row) => row.number));
  // One call for all of them, only when one is resolved.
  // They last as long as the list, so an older list asks for nothing.
  const details = cached(
    () => readDetails(read, repo, [...rows.values()]),
    Infinity,
  );
  return [...rows.values()].map((row) => {
    const taskIds = prTaskIds(row);
    return {
      number: row.number,
      url: row.url,
      author: row.author?.login,
      branch: row.isCrossRepository === false ? row.headRefName : undefined,
      taskIds,
      resolve: cached(
        () =>
          toPR(
            read,
            repo,
            row,
            requested.has(row.number),
            // The list of a team holds the pull requests of everyone.
            team ? undefined : authored.has(row.number),
            details,
            taskIds,
          ),
        Infinity,
      ),
    };
  });
}

// Defer extra GitHub calls until the project has filtered unrelated PRs.
export async function resolvePRs(pending: Awaited<ReturnType<typeof github>>) {
  const prs: PR[] = [];
  while (pending.length) {
    const batch = pending.splice(0, 5);
    prs.push(...(await Promise.all(batch.map((row) => row.resolve()))));
  }
  return prs;
}

const branchAnswer = z.object({
  data: z.object({
    repository: z.object({
      pullRequests: z.object({
        nodes: z.array(
          z.object({
            number: z.number().int(),
            isCrossRepository: z.boolean(),
          }),
        ),
      }),
      object: z.object({ oid: z.string() }).nullable(),
    }),
  }),
});

const branchQuery = `query($owner: String!, $name: String!, $branch: String!, $commit: GitObjectID!) {
  repository(owner: $owner, name: $name) {
    pullRequests(headRefName: $branch, states: OPEN, first: 10) {
      nodes { number isCrossRepository }
    }
    object(oid: $commit) { oid }
  }
}`;

// The open pull request of a branch, and whether GitHub has a commit.
export async function readBranch(
  read: Read,
  repository: string,
  branch: string,
  commit: string,
): Promise<Branch> {
  if (!validRepository(repository)) throw Error("Invalid GitHub repository");
  const [owner, name] = repository.split("/");
  const { pullRequests, object } = branchAnswer.parse(
    // -f sends a string as it is. -F would read a file or convert a number.
    await read("gh", [
      ...["api", "graphql", "-f", "owner=" + owner, "-f", "name=" + name],
      ...["-f", "branch=" + branch, "-f", "commit=" + commit],
      ...["-f", "query=" + branchQuery],
    ]),
  ).data.repository;
  return {
    prNumber: pullRequests.nodes.find((pr) => !pr.isCrossRepository)?.number,
    pushed: !!object,
  };
}

export type Branch = { prNumber?: number; pushed: boolean };
