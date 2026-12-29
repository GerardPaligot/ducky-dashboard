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
      g.commits
        .filter((c) => query.includes(sha(c.id)))
        .map((c) => ["c" + sha(c.id), rollup(c)]),
    ),
  });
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
    const count = Number(query.match(/history\(first: (\d+)\)/)?.[1] ?? 0);
    const isChecks = query.includes("contexts(");
    if (!count && !isChecks) return [];
    if (g.down) throw Error("private");
    g.asked.push(!count ? "checks" : count === 1 ? "latest" : "history");
    return { data: count ? history(count) : checksOf(query) };
  };
  return Object.assign(g, { read });
}
