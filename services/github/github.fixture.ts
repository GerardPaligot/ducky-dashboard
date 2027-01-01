// Answers the questions of pulls.ts and issues.ts as GitHub does, from short rows.
// A list of a row can be a plain array, and what a test does not say has a usual value.
type Row = { number: number; url: string; [field: string]: unknown };

export type Rows = {
  // The open pull requests, the latest first, or others that are asked for alone.
  pulls?: object[];
  // Also in `pulls`. The ones that wait for a review of the owner.
  requested?: object[];
  issues?: object[];
  issuesOff?: boolean;
  // "PUBLIC" when a test does not say it.
  visibility?: string | null;
  // The pull requests that were merged into each branch.
  mergedInto?: Record<string, number>;
  // What the owner is called.
  me?: string;
  // The commit of the default branch and the state of its checks.
  branch?: { oid: string; state?: string };
};

const nodes = (value: unknown, empty: unknown[] = []) =>
  Array.isArray(value) || value == null
    ? { nodes: (value as unknown[]) ?? empty }
    : value;

// One page of a list, after a cursor that is a place in it.
function pageOf<T>(all: T[], first: number, after = 0) {
  const end = after + first;
  return {
    totalCount: all.length,
    nodes: all.slice(after, end),
    pageInfo: { hasNextPage: end < all.length, endCursor: String(end) },
  };
}

const toContext = (check: Record<string, unknown>) =>
  "context" in check
    ? {
        __typename: "StatusContext",
        createdAt: "2026-01-01T00:00:00Z",
        ...check,
      }
    : {
        __typename: "CheckRun",
        name: check.name,
        status: check.status ?? "COMPLETED",
        conclusion: check.conclusion ?? null,
        startedAt: check.startedAt ?? null,
        checkSuite: {
          workflowRun: {
            event: check.event ?? "pull_request",
            workflow: { name: check.workflowName ?? "" },
          },
        },
      };

const checksOf = (row: Row, after?: number) => {
  const checks = row.statusCheckRollup as Record<string, unknown>[] | null;
  const statusCheckRollup = checks && {
    contexts: pageOf(checks.map(toContext), 100, after),
  };
  return {
    nodes: [{ commit: { statusCheckRollup: statusCheckRollup ?? null } }],
  };
};

// `threads` says for each review thread if it is resolved.
const threadsOf = (row: Row, after?: number) =>
  pageOf(
    ((row.threads as boolean[]) ?? []).map((isResolved) => ({ isResolved })),
    100,
    after,
  );

const pullNode = (row: Row, me: string) => {
  const author = (row.author as { login: string } | null | undefined) ?? null;
  return {
    title: "",
    state: "OPEN",
    headRefOid: "a".repeat(40),
    isDraft: false,
    isCrossRepository: false,
    mergeable: "UNKNOWN",
    mergeStateStatus: "UNKNOWN",
    updatedAt: "2026-01-01T00:00:00Z",
    isMergeQueueEnabled: false,
    baseRepository: { defaultBranchRef: { name: "main" } },
    ...row,
    body: row.body ?? "",
    baseRefName: row.baseRefName ?? "main",
    reviewDecision: row.reviewDecision || null,
    author,
    // Most tests are about the pull requests of the owner.
    viewerDidAuthor:
      row.viewerDidAuthor ??
      (!author || author.login.toLowerCase() === me.toLowerCase()),
    reviewRequests: {
      nodes: ((row.reviewRequests as unknown[]) ?? []).map(() => ({
        requestedReviewer: {},
      })),
    },
    latestReviews: nodes(row.latestReviews),
    latestOpinionatedReviews: nodes(row.latestOpinionatedReviews),
    closingIssuesReferences: nodes(row.closingIssuesReferences),
    baseRef:
      row.baseRef === undefined
        ? {
            name: row.baseRefName ?? "main",
            target: { oid: "b".repeat(40) },
            associatedPullRequests: { nodes: [] },
          }
        : row.baseRef,
    reviewThreads: threadsOf(row),
    commits: checksOf(row),
  };
};

// Absent when GitHub does not say it.
const related = (value: unknown) =>
  Array.isArray(value)
    ? { nodes: value, totalCount: value.length }
    : (value ?? null);

const issueNode = (row: Row) => ({
  title: "",
  state: "OPEN",
  stateReason: null,
  parent: null,
  milestone: null,
  lastEditedAt: null,
  // Most tests are about the people of the project.
  authorAssociation: "MEMBER",
  ...row,
  author: row.author ? { __typename: "User", ...row.author } : null,
  assignees: nodes(row.assignees),
  closedByPullRequestsReferences: nodes(row.closedByPullRequestsReferences),
  blockedBy: related(row.blockedBy),
  blocking: related(row.blocking),
  subIssues: related(row.subIssues),
});

export const queryOf = (args: string[]) =>
  args.find((arg) => arg.startsWith("query="))?.slice(6) ?? "";

// What a question is about, such as "Pulls". Undefined for a command without a query.
export const questionOf = (args: string[]) =>
  queryOf(args).match(/^query (\w+)/)?.[1];

export const repositoryOf = (args: string[]) =>
  ["owner=", "name="]
    .map((name) => args.find((arg) => arg.startsWith(name))?.slice(name.length))
    .join("/");

const numberIn = (text: string, field: string) =>
  Number(text.match(new RegExp(`${field}: "?(\\d+)`))?.[1] ?? 0);

// GitHub gives the rest of the answer, and gh fails.
const missing = (repository: object, fields: string[]) =>
  Object.assign(Error("private"), {
    stderr: "gh: Could not resolve to a PullRequest",
    stdout: JSON.stringify({
      data: { repository },
      errors: fields.map((field) => ({
        type: "NOT_FOUND",
        path: ["repository", field],
      })),
    }),
  });

// Undefined for another question.
export function githubAnswer(args: string[], rows: Rows): unknown {
  const query = queryOf(args);
  const { me = "owner", mergedInto = {}, branch, visibility = "PUBLIC" } = rows;
  const requested = (rows.requested ?? []) as Row[];
  const pulls = [
    ...((rows.pulls ?? []) as Row[]),
    ...requested.filter((r) => !rows.pulls?.includes(r)),
  ];
  const open = pulls.filter((r) => (r.state ?? "OPEN") === "OPEN");
  const issues = (rows.issues ?? []) as Row[];
  const inState = (state: string) =>
    issues.filter((r) => (r.state ?? "OPEN") === state).map(issueNode);
  const onBranch = (branch: string) =>
    open.filter((p) => (p as { headRefName?: string }).headRefName === branch);
  switch (questionOf(args)) {
    case "Pulls": {
      const [list] = query.match(/pullRequests\(.*?\)/)!;
      const page = pageOf(
        open,
        numberIn(list, "first"),
        numberIn(list, "after"),
      );
      const pullRequests = {
        ...page,
        nodes: page.nodes.map((row) => pullNode(row, me)),
      };
      if (!query.includes("latestIssue"))
        return { data: { repository: { pullRequests } } };
      const times = issues.map((r) => String(r.updatedAt ?? ""));
      return {
        data: {
          requested: { nodes: requested.map(({ number }) => ({ number })) },
          authored: {
            nodes: open
              .filter((row) => pullNode(row, me).viewerDidAuthor)
              .map(({ number }) => ({ number })),
          },
          repository: {
            pullRequests,
            latestIssue: {
              nodes: times.length ? [{ updatedAt: times.sort().at(-1)! }] : [],
            },
            openIssues: { totalCount: inState("OPEN").length },
            defaultBranchRef: branch
              ? {
                  target: {
                    oid: branch.oid,
                    statusCheckRollup: branch.state
                      ? { state: branch.state }
                      : null,
                  },
                }
              : null,
          },
        },
      };
    }
    case "Pull": {
      const wanted = [...query.matchAll(/\bp(\d+): /g)].map(([, n]) => n);
      const found = Object.fromEntries(
        wanted.map((number) => {
          const row = pulls.find((r) => r.number === Number(number));
          return ["p" + number, row ? pullNode(row, me) : null];
        }),
      );
      const lacking = Object.keys(found).filter((key) => !found[key]);
      if (lacking.length) throw missing(found, lacking);
      return { data: { repository: found } };
    }
    case "PullPages": {
      const parts = query.matchAll(/\b(p|b)(\d+): (.*?)(?= [pb]\d+: |$)/gs);
      const answers = [...parts].map(([, kind, number, text]) => {
        const row = pulls.find((r) => r.number === Number(number))!;
        const partOf = (field: string) =>
          text.match(new RegExp(`${field}\\(.*?\\)`))?.[0];
        const threads = partOf("reviewThreads");
        const checks = partOf("contexts");
        return [
          kind + number,
          kind === "b"
            ? { totalCount: mergedInto[String(row.baseRefName)] ?? 0 }
            : {
                ...(threads && {
                  reviewThreads: threadsOf(row, numberIn(threads, "after")),
                }),
                ...(checks && {
                  commits: checksOf(row, numberIn(checks, "after")),
                }),
              },
        ];
      });
      return { data: { repository: Object.fromEntries(answers) } };
    }
    case "Origin": {
      const number = numberIn(query, "issue\\(number");
      const row = issues.find((r) => r.number === number);
      if (!row) throw missing({ issue: null }, ["issue"]);
      return {
        data: {
          repository: {
            visibility,
            issue: { body: "", ...issueNode(row) },
          },
        },
      };
    }
    case "Branch":
      return branchesAnswer(args, onBranch, () => false);
    // Only the open pull requests of branches.
    case "Outcomes": {
      const wanted = query.matchAll(
        /(p\d+): pullRequests\(headRefName: ("(?:[^"\\]|\\.)*"), states: OPEN/g,
      );
      const repository = Object.fromEntries(
        [...wanted].map(([, key, value]) => [
          key,
          { nodes: onBranch(JSON.parse(value) as string) },
        ]),
      );
      return Object.keys(repository).length
        ? { data: { repository } }
        : undefined;
    }
    case "Issue": {
      const wanted = [...query.matchAll(/(i\d+): issue\(number: (\d+)/g)].map(
        ([, key, number]) =>
          [key, issues.find((r) => r.number === Number(number))] as const,
      );
      const found = Object.fromEntries(
        wanted.map(([key, row]) => [
          key,
          row ? { body: "", ...issueNode(row) } : null,
        ]),
      );
      const repository = {
        ...{ hasIssuesEnabled: !rows.issuesOff, visibility },
        ...found,
      };
      const [lost] = wanted.find(([, row]) => !row) ?? [];
      if (lost) throw missing(repository, [lost]);
      return { data: { repository } };
    }
    case "Issues": {
      const [list] = query.match(/issues\(states: OPEN.*?\)/)!;
      return {
        data: {
          repository: {
            hasIssuesEnabled: !rows.issuesOff,
            visibility,
            open: pageOf(
              inState("OPEN"),
              numberIn(list, "first"),
              numberIn(list, "after"),
            ),
            ...(query.includes("closed: ") && {
              closed: { nodes: inState("CLOSED").slice(0, 50) },
            }),
          },
        },
      };
    }
  }
}

// What GitHub says to one query about several branches and commits.
export function branchesAnswer(
  args: string[],
  openOf: (branch: string) => object[],
  has: (oid: string) => boolean,
) {
  const parts = (pattern: RegExp) =>
    [...queryOf(args).matchAll(pattern)].map(
      ([, key, value]) => [key, JSON.parse(value) as string] as const,
    );
  const branches = parts(
    /(b\d+): pullRequests\(headRefName: ("(?:[^"\\]|\\.)*")/g,
  ).map(([key, branch]) => [key, { nodes: openOf(branch) }]);
  const commits = parts(/(c\d+): object\(oid: ("[^"]*")/g).map(([key, oid]) => [
    key,
    has(oid) ? { oid } : null,
  ]);
  return {
    data: { repository: Object.fromEntries([...branches, ...commits]) },
  };
}

// What GitHub counts for a query: one request for each list of each parent, divided by
// 100. Compared with what GitHub said for ten queries of Ducky.
export function pointsOf(args: string[]) {
  const query = queryOf(args);
  const tokens: string[] =
    query.match(/"(?:[^"\\]|\\.)*"|\.{3}|[\w$]+|[{}():]/g) ?? [];
  let at = tokens.indexOf("{");
  // Reads one set of fields, and counts the lists in it for so many parents.
  function count(parents: number): number {
    let lists = 0;
    at++;
    while (tokens[at] !== "}") {
      if (tokens[at + 1] === ":") at += 2;
      if (tokens[at] === "...") at += tokens[at + 1] === "on" ? 2 : 1;
      at++;
      let size = 0;
      if (tokens[at] === "(") {
        for (let depth = 0; ; at++) {
          if (tokens[at] === "(") depth++;
          if (tokens[at] === ")" && !--depth) break;
          if (["first", "last"].includes(tokens[at]))
            size = Number(tokens[at + 2]);
        }
        at++;
      }
      if (size) lists += parents;
      if (tokens[at] === "{") lists += count(parents * (size || 1));
    }
    at++;
    return lists;
  }
  return Math.max(1, Math.round(count(1) / 100));
}
