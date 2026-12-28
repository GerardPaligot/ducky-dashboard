import { setImmediate } from "node:timers/promises";
import {
  githubAnswer,
  pointsOf,
  queryOf,
  questionOf,
  repositoryOf,
  type Rows,
} from "./github.fixture.ts";
import { sha } from "./health.fixture.ts";
import { type Read } from "./run.ts";

type Pull = {
  number: number;
  url: string;
  headRefName: string;
  state: string;
  [field: string]: unknown;
};

type Repository = Omit<Rows, "pulls"> & { pulls: Pull[]; issues: object[] };

const at = "2026-01-01T00:00:00Z";

// GitHub with several repositories, which counts the points like the real one.
export function hub() {
  const repositories = new Map<string, Repository>();
  // The last ones can be refused, for 0 points.
  const uses: {
    at: number;
    question: string;
    repository: string;
    points: number;
  }[] = [];
  // The points of this hour, and its end.
  const hour = { left: 5000, until: 0 };
  const link = (name: string, kind: string, number: number) =>
    `https://github.com/${name}/${kind}/${number}`;
  const pull = (
    name: string,
    number: number,
    headRefName: string,
    headRefOid: string,
    login: string,
  ): Pull => ({
    ...{ number, headRefName, headRefOid, state: "OPEN" },
    ...{ title: "Change " + number, url: link(name, "pull", number) },
    ...{ mergeable: "MERGEABLE", mergeStateStatus: "CLEAN" },
    author: { login },
    statusCheckRollup: [{ name: "CI", conclusion: "SUCCESS" }],
  });
  const answers = (args: string[]): unknown => {
    const query = queryOf(args);
    const about = repositories.get(repositoryOf(args).toLowerCase())!;
    const form = ({ number, url, state }: Pull) => ({
      ...{ number, url, state, title: "Change " + number },
      isCrossRepository: false,
    });
    const variable = (name: string) =>
      args.find((arg) => arg.startsWith(name + "="))?.slice(name.length + 1);
    switch (questionOf(args)) {
      case "Health":
        return {
          data: {
            viewer: { login: "owner" },
            repository: {
              viewerPermission: "ADMIN",
              defaultBranchRef: {
                name: "main",
                target: {
                  statusCheckRollup: {
                    state: "SUCCESS",
                    contexts: {
                      totalCount: 1,
                      nodes: [
                        {
                          ...{ __typename: "StatusContext", context: "CI" },
                          ...{ state: "SUCCESS", targetUrl: null },
                          createdAt: at,
                        },
                      ],
                    },
                  },
                  history: {
                    nodes: [
                      {
                        ...{ oid: sha("1"), committedDate: at },
                        ...{ messageHeadline: "First", author: null },
                        parents: { nodes: [] },
                        statusCheckRollup: { state: "SUCCESS" },
                        associatedPullRequests: { nodes: [] },
                      },
                    ],
                  },
                },
              },
            },
          },
        };
      case "Outcomes": {
        const parts = query.matchAll(
          /(p\d+): pullRequests?\((?:number|headRefName): ("[^"]*"|\d+)/g,
        );
        const found = [...parts].map(([, key, value]) => {
          const is: unknown = JSON.parse(value);
          const rows = about.pulls.filter(
            (p) => p.number === is || p.headRefName === is,
          );
          return [
            key,
            typeof is === "number"
              ? rows.map(form)[0]
              : { nodes: rows.map(form) },
          ];
        });
        return { data: { repository: Object.fromEntries(found) } };
      }
      case "Branch": {
        const on = about.pulls.filter(
          (p) => p.headRefName === variable("branch") && p.state === "OPEN",
        );
        return {
          data: {
            repository: {
              pullRequests: { nodes: on.map(form) },
              object: about.pulls.some(
                (p) => p.headRefOid === variable("commit"),
              )
                ? { oid: variable("commit") }
                : null,
            },
          },
        };
      }
      case "Commenter":
        return {
          data: {
            viewer: { login: "owner" },
            repository: { visibility: "PUBLIC" },
          },
        };
      case "Findings": {
        const number = Number(query.match(/pullRequest\(number: (\d+)/)![1]);
        const { headRefOid } = about.pulls.find((p) => p.number === number)!;
        return {
          data: {
            repository: {
              pullRequest: {
                ...{ headRefOid, state: "OPEN", mergedAt: null },
                ...{ title: "Change", additions: 1, deletions: 1 },
                ...{ changedFiles: 1, baseRefOid: sha("b") },
                reviews: { nodes: [] },
                reviewThreads: {
                  nodes: [],
                  pageInfo: { hasNextPage: false, endCursor: null },
                },
              },
            },
          },
        };
      }
      default:
        return githubAnswer(args, about);
    }
  };
  const run: Read = async (command, args, heard) => {
    if (command === "uv")
      return { type: args.includes("ANR") ? "ANR" : "CRASH", issues: [] };
    if (command !== "gh") throw Error("Only GitHub is here");
    await setImmediate();
    if (args[1] === "user") return { login: "owner" };
    if (args[1] === "rate_limit") return {};
    if (Date.now() >= hour.until)
      Object.assign(hour, { left: 5000, until: Date.now() + 3_600_000 });
    const query = queryOf(args);
    const use = {
      at: Date.now(),
      question: questionOf(args) ?? args.slice(0, 2).join(" "),
      repository: query ? repositoryOf(args).toLowerCase() : "",
    };
    const points = query ? pointsOf(args) : 1;
    const refused = hour.left < points;
    hour.left = refused ? 0 : hour.left - points;
    uses.push({ ...use, points: refused ? 0 : points });
    if (query)
      heard?.(
        new Map([
          ["x-ratelimit-resource", "graphql"],
          ["x-ratelimit-limit", "5000"],
          ["x-ratelimit-remaining", String(hour.left)],
          ["x-ratelimit-reset", String(Math.ceil(hour.until / 1000))],
        ]),
      );
    if (refused)
      throw Object.assign(Error("private"), {
        stderr: "API rate limit already exceeded for user ID 1.",
      });
    const { question } = use;
    if (question === "issue view") {
      const about = repositories.get(args[4].toLowerCase())!;
      return about.issues.find(
        (row) => (row as { number: number }).number === Number(args[2]),
      );
    }
    // The pull requests of a branch.
    if (question === "pr list") return [];
    const answer = answers(args) as { data: object };
    return { data: { rateLimit: { cost: points }, ...answer.data } };
  };
  return {
    hour,
    run,
    uses,
    points: () => uses.reduce((n, use) => n + use.points, 0),
    repository: (name: string) => repositories.get(name)!,
    // With so many open pull requests, three of them of the owner, and so many open and 50
    // closed issues.
    add(name: string, pulls: number, issues: number) {
      const row = (number: number, state: string) => ({
        ...{ number, state, title: "Issue " + number, updatedAt: at },
        url: link(name, "issues", number),
        author: { login: "owner" },
        assignees: [],
      });
      repositories.set(name, {
        branch: { oid: sha("1"), state: "SUCCESS" },
        pulls: Array.from({ length: pulls }, (_, i) =>
          pull(
            ...([name, 200 + i, "topic-" + i, sha("a")] as const),
            i < 3 ? "owner" : "colleague",
          ),
        ),
        issues: [
          ...Array.from({ length: issues }, (_, i) => row(i + 1, "OPEN")),
          ...Array.from({ length: 50 }, (_, i) => row(i + 1001, "CLOSED")),
        ],
      });
    },
    open(name: string, branch: string, head: string) {
      const { pulls } = repositories.get(name)!;
      pulls.unshift(pull(name, 500 + pulls.length, branch, head, "owner"));
    },
  };
}
