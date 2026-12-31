import { githubAnswer, questionOf } from "./github.fixture.ts";
import { type Read } from "../../server/sources/run.ts";

export const minute = 60_000;

// A commit ID from a short name, such as "a" or "01".
export const sha = (name: string) => name.repeat(40).slice(0, 40);

type Job = {
  name: string;
  status?: string;
  conclusion?: string | null;
  workflow?: number;
  event?: string;
  run?: number;
  // How many steps ran. GitHub gives none to a job that it did not start.
  steps?: number;
  note?: string;
  // The address of its details, instead of the one of a job.
  details?: string;
  suite?: string;
  // Minutes ago.
  created?: number;
  completed?: number;
  // A later attempt has a higher one.
  id?: number;
};

type Status = { context: string; state: string; url?: string };

export type Commit = {
  id: string;
  // Minutes ago.
  at: number;
  checks?: (Job | Status)[];
  // Absent for a commit without a pull request.
  pull?: { number: number; title?: string; by?: string; base?: string };
  // Who wrote a commit without a pull request.
  by?: string;
  // Whether it is a commit of the branch that the one before it merged.
  merged?: true;
  // Its whole text. Without one, it only has a title.
  message?: string;
};

// A pull request that was merged, with its commits, the oldest first.
export type MergedPull = {
  number: number;
  // Minutes ago.
  at: number;
  updated?: number;
  base?: string;
  title?: string;
  body?: string;
  commits?: { id: string; message?: string }[];
  // The one of the merge, with its text.
  merge?: { id: string; message: string };
  // How many commits it has, when the list is cut.
  total?: number;
  // Its branch. Without one, a body that takes something back is from the button of GitHub.
  head?: string;
  // Not merged yet, so no list has it.
  open?: true;
};

export const job = (name: string, conclusion = "SUCCESS", more = {}): Job => ({
  ...{ name, conclusion, steps: 4 },
  ...more,
});

export const red = (name = "Tests", more: Partial<Job> = {}) =>
  job(name, "FAILURE", more);

export const refused = (note = "", more: Partial<Job> = {}) =>
  job("Tests", "FAILURE", { steps: 0, note, ...more });

export const queued = (more: Partial<Job> = {}) =>
  job("Tests", undefined, {
    ...{ status: "QUEUED", conclusion: null, suite: "QUEUED", steps: 0 },
    ...more,
  });

export const running = (name = "Tests") =>
  queued({ name, status: "IN_PROGRESS", suite: "IN_PROGRESS" });

const isJob = (check: Job | Status): check is Job => "name" in check;

function rollupOf(checks: (Job | Status)[]) {
  if (!checks.length) return null;
  const said = checks.map((c) => (isJob(c) ? c.conclusion : c.state));
  if (said.every((s) => ["SUCCESS", "SKIPPED", "NEUTRAL"].includes(s ?? "")))
    return "SUCCESS";
  return said.some((s) => s && s !== "SUCCESS" && s !== "PENDING")
    ? "FAILURE"
    : "PENDING";
}

// What GitHub says of the default branch of a repository without a commit, or nothing
// when Ducky asked something else.
export const withoutCommit = (args: string[]) =>
  args.at(-1)?.includes("viewerPermission")
    ? {
        data: {
          viewer: { login: "Owner" },
          repository: { viewerPermission: "ADMIN", defaultBranchRef: null },
        },
      }
    : undefined;

// GitHub with one repository. `commits` has the latest one first, and `asked` what
// Ducky sent.
export function branch(commits: Commit[], me = "Owner") {
  const g = {
    commits,
    branch: "main" as string | undefined,
    permission: "ADMIN",
    down: false,
    asked: [] as string[],
    reruns: [] as string[],
    // What GitHub does with a run to start again.
    rerun: undefined as ((run: string) => void) | undefined,
    // More checks than one answer holds.
    more: 0,
    // GitHub has older commits than its list.
    cut: false,
    // In any order.
    merged: [] as MergedPull[],
  };
  const ago = (minutes: number) =>
    new Date(Date.now() - minutes * minute).toISOString();
  const context = (check: Job | Status, i: number, at: number) =>
    isJob(check)
      ? {
          ...{ __typename: "CheckRun", databaseId: check.id ?? i + 1 },
          ...{ name: check.name, status: check.status ?? "COMPLETED" },
          conclusion: check.conclusion ?? null,
          completedAt: check.conclusion ? ago(check.completed ?? at) : null,
          url: `https://github.com/example/app/runs/${i + 1}`,
          detailsUrl:
            check.details ??
            `https://github.com/example/app/actions/runs/${check.run ?? 1}/job/${i + 1}`,
          steps: { totalCount: check.steps ?? 0 },
          annotations: { nodes: check.note ? [{ message: check.note }] : [] },
          checkSuite: {
            createdAt: ago(check.created ?? at),
            status: check.suite ?? "COMPLETED",
            app: { slug: "github-actions" },
            workflowRun: {
              databaseId: check.run ?? 1,
              event: check.event ?? "push",
              workflow: { databaseId: check.workflow ?? 1 },
            },
          },
        }
      : {
          ...{ __typename: "StatusContext", context: check.context },
          ...{ state: check.state, targetUrl: check.url ?? null },
          createdAt: ago(at),
        };
  const rollup = ({ at, checks = [] }: Commit) => ({
    statusCheckRollup: checks.length
      ? {
          state: rollupOf(checks),
          contexts: {
            totalCount: checks.length + g.more,
            nodes: checks.map((check, i) => context(check, i, at)),
          },
        }
      : null,
  });
  const history = (count: number) => ({
    viewer: { login: me },
    repository: {
      viewerPermission: g.permission,
      defaultBranchRef: g.branch
        ? {
            name: g.branch,
            target: {
              ...rollup(g.commits[0]),
              history: {
                nodes: g.commits.slice(0, count).map((c, i) => {
                  const parent = g.commits.slice(i + 1).find((p) => !p.merged);
                  const state = rollupOf(c.checks ?? []);
                  return {
                    ...{ oid: sha(c.id), committedDate: ago(c.at) },
                    messageHeadline: "Commit " + c.id,
                    author: { user: c.by ? { login: c.by } : null },
                    parents: {
                      nodes: parent
                        ? [{ oid: sha(parent.id) }]
                        : g.cut
                          ? [{ oid: sha("0ff") }]
                          : [],
                    },
                    statusCheckRollup: state && { state },
                    associatedPullRequests: {
                      nodes: c.pull
                        ? [
                            {
                              number: c.pull.number,
                              title: c.pull.title ?? "Change " + c.id,
                              url: `https://github.com/example/app/pull/${c.pull.number}`,
                              baseRefName: c.pull.base ?? "main",
                              mergedAt: ago(c.at),
                              mergedBy: { login: c.pull.by ?? me },
                            },
                          ]
                        : [],
                    },
                  };
                }),
              },
            },
          }
        : null,
    },
  });
  const checksOf = (query: string) => ({
    repository: Object.fromEntries(
      [...query.matchAll(/oid: "([0-9a-f]{40})"/g)].map(([, id]) => {
        const commit = g.commits.find((c) => sha(c.id) === id);
        return ["c" + id, commit ? rollup(commit) : null];
      }),
    ),
  });
  const pageOf = <Row>(rows: Row[], query: string) => {
    const [, first, after = "0"] = query.match(
      /(?:history\(|MERGED, )first: (\d+)(?:, after: "(\d+)")?/,
    )!;
    const end = Number(after) + Number(first);
    return {
      nodes: rows.slice(Number(after), end),
      pageInfo: { hasNextPage: rows.length > end, endCursor: String(end) },
    };
  };
  const base = () => (g.branch ? { name: g.branch } : null);
  const mergedPage = (query: string) => {
    const { nodes, pageInfo } = pageOf(
      g.merged
        .filter((p) => !p.open)
        .toSorted((a, b) => (a.updated ?? a.at) - (b.updated ?? b.at)),
      query,
    );
    return {
      repository: {
        defaultBranchRef: base(),
        pullRequests: {
          nodes: nodes.map((p) => ({
            ...{ title: p.title ?? "Change", ...landed(p) },
            ...{ updatedAt: ago(p.updated ?? p.at), body: p.body ?? "" },
            headRefName:
              p.head ?? `revert-${p.body?.match(/#(\d+)/)?.[1] ?? 0}-work`,
            mergeCommit: p.merge
              ? { oid: sha(p.merge.id), message: p.merge.message }
              : null,
            commits: {
              totalCount: p.total ?? p.commits?.length ?? 0,
              nodes: (p.commits ?? []).map(({ id, message = "Work" }) => ({
                commit: { oid: sha(id), message },
              })),
            },
          })),
          pageInfo,
        },
      },
    };
  };
  const landed = ({ at, base = "main", number, open }: MergedPull) => ({
    ...{ number, mergedAt: open ? null : ago(at), baseRefName: base },
  });
  const line = (query: string) => {
    const { nodes } = history(g.commits.length).repository.defaultBranchRef
      ?.target.history ?? { nodes: [] };
    const { nodes: shown, pageInfo } = pageOf(nodes, query);
    const messages = new Map(g.commits.map((c) => [sha(c.id), c.message]));
    return {
      repository: {
        defaultBranchRef: g.branch
          ? {
              name: g.branch,
              target: {
                history: {
                  nodes: shown.map((c) => ({
                    ...c,
                    message: messages.get(c.oid) ?? c.messageHeadline,
                  })),
                  pageInfo,
                },
              },
            }
          : null,
      },
    };
  };
  // The pull requests of some numbers and commits. gh fails when one number is not there.
  const names = (query: string) => {
    const pulls: MergedPull[] = [
      ...g.merged,
      ...g.commits.flatMap(({ at, id, pull }) =>
        pull ? { ...pull, at, commits: [{ id }] } : [],
      ),
    ];
    const unknown: string[] = [];
    const found = [
      ...query.matchAll(
        /(n\d+): (?:pullRequest\(number: (\d+)\)|object\(expression: "(\w+)"\))/g,
      ),
    ].map(([, key, number, id]) => {
      if (number) {
        const pull = pulls.find((p) => p.number === Number(number));
        if (!pull) unknown.push(key);
        return [key, pull ? landed(pull) : null];
      }
      const holding = pulls.filter((p) =>
        [...(p.commits ?? []), ...(p.merge ? [p.merge] : [])].some((c) =>
          sha(c.id).startsWith(id),
        ),
      );
      return [
        key,
        holding.length
          ? { associatedPullRequests: { nodes: holding.map(landed) } }
          : null,
      ];
    });
    const data = { repository: Object.fromEntries(found) };
    if (unknown.length)
      throw Object.assign(Error("private"), {
        stdout: JSON.stringify({
          data,
          errors: unknown.map((key) => ({
            ...{ type: "NOT_FOUND", path: ["repository", key] },
          })),
        }),
      });
    return data;
  };
  const read: Read = async (command, args) => {
    const query = args.at(-1)!;
    if (command !== "gh") throw Error("private");
    if (args.includes("--method")) {
      g.reruns.push(query);
      g.rerun?.(query);
      return {};
    }
    // The lists stay empty, and only say what the default branch is at.
    if (["Pulls", "Issues"].includes(questionOf(args) ?? "")) {
      const [latest] = g.commits;
      const state = latest && rollupOf(latest.checks ?? []);
      return githubAnswer(args, {
        branch: latest && { oid: sha(latest.id), state: state ?? undefined },
      });
    }
    const asks = questionOf(args) ?? "";
    const count = Number(query.match(/history\(first: (\d+)\)/)?.[1] ?? 0);
    const isChecks = query.includes("contexts(");
    if (!count && !isChecks && !/^(Aftermath|Mainline)$/.test(asks)) return [];
    if (g.down) throw Error("private");
    if (asks === "Aftermath") {
      const isList = query.includes("states: MERGED");
      g.asked.push(isList ? "merged" : "names");
      return { data: isList ? mergedPage(query) : names(query) };
    }
    if (asks === "Mainline" && !isChecks) {
      g.asked.push("line");
      return { data: line(query) };
    }
    g.asked.push(!count ? "checks" : count === 1 ? "latest" : "history");
    return { data: count ? history(count) : checksOf(query) };
  };
  return Object.assign(g, { read });
}
