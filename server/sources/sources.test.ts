import "../../testing/setup.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type TaskSource } from "../../shared/schema/tasks.ts";
import { type AgentHints } from "./sources-reads.ts";
import {
  githubAnswer,
  queryOf,
  questionOf,
  repositoryOf,
  type Rows,
} from "../../services/github/github.fixture.ts";
import { withoutCommit } from "../../services/github/health.fixture.ts";
import { withServices } from "../../shared/services.ts";
import { Withheld } from "./roles.ts";
import { again, sourcesOf } from "./sources.fixture.ts";
import { type Read } from "./run.ts";
import { UnknownAsanaSource } from "../../services/asana/api.ts";

const android: TaskSource = { tracker: "asana", kind: "project", id: "7" };
const parentTask: TaskSource = { tracker: "asana", kind: "task", id: "91" };

// Links the Asana project 7, which these tests read.
function linkedSources(read: Read) {
  const sources = sourcesOf(read);
  return {
    ...sources,
    readSources: (ids?: string[], hints?: AgentHints) =>
      sources.readSources(ids, hints, [
        { tasks: android, repository: "example/app" },
      ]),
  };
}

// The issue that is read alone.
function askedIssues(args: string[]) {
  const repository = repositoryOf(args);
  return [...queryOf(args).matchAll(/issue\(number: (\d+)/g)].map(([, n]) => ({
    id: repository + "#" + n,
    number: Number(n),
    url: `https://github.com/${repository}/issues/${n}`,
  }));
}

const task = {
  assignee: { gid: "9" },
  gid: "42",
  name: "Search",
  permalink_url: "https://app.asana.com/0/1/42",
  projects: [{ gid: "7", name: "Android" }],
};
test("withholds sensitive assignments and distinguishes restricted data from missing credentials", async () => {
  const { readSources } = linkedSources(async (command, args) => {
    if (command === "asana-cli" && args.includes("tasks"))
      return { data: [{ ...task, name: "SILO private" }] };
    return fixture(command, args);
  });
  const data = await readSources();
  assert.deepEqual(data.tasks, []);
  assert.match(data.errors.asana ?? "", /Legal.*SILO/);
  assert.doesNotMatch(JSON.stringify(data), /private/);
});
const pr = {
  title: "Search",
  number: 5,
  url: "https://github.com/example/app/pull/5",
  headRefName: "search",
  body: "Asana: https://app.asana.com/1/2/project/1/task/42",
  reviewDecision: "CHANGES_REQUESTED",
  statusCheckRollup: [
    { name: "Build", status: "IN_PROGRESS" },
    { context: "Lint", state: "FAILURE" },
  ],
};

const onGitHub = (args: string[], rows: Rows) =>
  withoutCommit(args) ?? githubAnswer(args, rows);

function fixture(command: string, args: string[]) {
  if (args[0] === "projects") return { data: project };
  if (args[0] === "users") return { data: { gid: "9" } };
  if (command === "asana-cli")
    return {
      data: args.includes("workspaces")
        ? [{ gid: "1", name: "example" }]
        : [task],
    };
  if (command === "gh") return onGitHub(args, { pulls: [pr] });
  throw Error("Unexpected invocation");
}

test("uses GitHub's current attempts and keeps checks from different events", async () => {
  const name = "API Proposal check";
  const [first, second] = [1, 2].map((h) => ({
    startedAt: `2026-01-01T0${h}:00:00Z`,
  }));
  const { readSources } = linkedSources(async (command, args) =>
    command === "gh"
      ? onGitHub(args, {
          pulls: [
            {
              ...pr,
              statusCheckRollup: [
                // GitHub does not sort them.
                { name, conclusion: "SUCCESS", ...second },
                { name, conclusion: "CANCELLED", ...first },
                { name: "Sync", conclusion: "SUCCESS", event: "push" },
                { name: "Sync", conclusion: "FAILURE" },
                { name: "Optional", conclusion: "FAILURE", ...first },
                { name: "Optional", conclusion: "SKIPPED", ...second },
              ],
            },
          ],
        })
      : fixture(command, args),
  );
  const { prs } = await readSources();
  assert.equal(prs[0]?.ci, "failed");
  assert.deepEqual(prs[0]?.checks, [
    { name, status: "passed" },
    { name: "Sync", status: "passed" },
    { name: "Sync", status: "failed" },
  ]);
});

test("joins task references and preserves failure", async () => {
  const { readSources } = linkedSources(async (command, args) =>
    fixture(command, args),
  );
  const data = await readSources();
  assert.deepEqual(data.errors, {});
  assert.equal(data.tasks[0]?.project, "Android");
  assert.equal(data.prs[0]?.taskId, data.tasks[0]?.id);
  assert.equal(data.prs[0]?.ci, "failed");
  assert.equal(data.prs[0]?.review, "changes");
});

test("keeps working sources and never echoes provider errors", async () => {
  const { readSources } = linkedSources(async (command, args) => {
    if (command === "gh") throw Error("private");
    return fixture(command, args);
  });
  const data = await readSources();
  assert.ok(data.errors.github);
  assert.doesNotMatch(JSON.stringify(data), /private/);
  assert.equal(data.tasks[0]?.title, "Search");
});

test("finds the task of a pull request by the older form of its link", async () => {
  const { readSources } = linkedSources(async (command, args) => {
    const body = "https://app.asana.com/0/17/42/f";
    return command === "gh"
      ? onGitHub(args, { pulls: [{ ...pr, statusCheckRollup: [], body }] })
      : fixture(command, args);
  });
  assert.equal((await readSources()).prs[0]?.taskId, "42");
});

test("tracks review requests and distinguishes skipped checks from unknown results", async () => {
  const { readSources } = linkedSources(async (command, args) => {
    if (command !== "gh") return fixture(command, args);
    const [own, incoming] = ["UNRECOGNIZED", "SKIPPED"].map(
      (conclusion, i) => ({
        ...pr,
        number: i + 1,
        viewerDidAuthor: !i,
        reviewDecision: "",
        statusCheckRollup: [
          { name: "Lint", conclusion: "SUCCESS" },
          { name: "Test", conclusion },
        ],
      }),
    );
    return onGitHub(args, { pulls: [own], requested: [incoming] });
  });
  const { prs } = await readSources();
  assert.equal(prs.find((x) => x.number === 1)?.ci, "unknown");
  const incoming = prs.find((x) => x.number === 2);
  assert.equal(incoming?.reviewRequestedFromMe, true);
  assert.equal(incoming?.ci, "passed");
  assert.equal(incoming?.checks?.length, 1);
});

test("reports a CI result only when a check counts", async () => {
  const ci = async (statusCheckRollup: unknown) => {
    const { readSources } = linkedSources(async (command, args) =>
      command === "gh"
        ? onGitHub(args, { pulls: [{ ...pr, statusCheckRollup }] })
        : fixture(command, args),
    );
    const { prs } = await readSources();
    assert.equal(prs.length, 1);
    return prs[0].ci;
  };
  const skipped = [
    { name: "Lint", conclusion: "SKIPPED" },
    { name: "Test", conclusion: "NEUTRAL" },
  ];
  assert.equal(await ci([]), undefined);
  assert.equal(await ci(null), undefined);
  assert.equal(await ci(skipped), undefined);
  assert.equal(
    await ci([...skipped, { name: "Build", status: "QUEUED" }]),
    "pending",
  );
  assert.equal(
    await ci([...skipped, { name: "Build", conclusion: "UNRECOGNIZED" }]),
    "unknown",
  );
});

test("keeps all project memberships, same-repository PR references and multiple Asana links", async () => {
  const { readSources } = linkedSources(async (command, args) => {
    if (args.includes("tasks"))
      return {
        data: [
          {
            ...task,
            projects: [
              { gid: "7", name: "Team" },
              { gid: "8", name: "Team" },
            ],
            html_notes:
              '<a href="https://github.com/Example/App/pull/5">private</a> https://github.com/example/app/pull/5/files https://github.com/example/app/pull/8 https://github.com/other/app/pull/3',
          },
          {
            ...task,
            gid: "44",
            projects: [{ gid: "7", name: "Team" }],
            parent: { projects: [{ gid: "9", name: "Platform" }] },
          },
        ],
      };
    if (command === "gh")
      return onGitHub(args, {
        pulls: [
          {
            ...pr,
            isCrossRepository: true,
            body:
              pr.body +
              " https://app.asana.com/0/1/44/f\nOther: https://app.asana.com/1/2/task/99",
          },
        ],
      });
    return fixture(command, args);
  });
  const result = await readSources();
  assert.deepEqual(result.tasks[0]?.projects, [
    { id: "7", name: "Team" },
    { id: "8", name: "Team" },
  ]);
  assert.deepEqual(result.tasks[0]?.prUrls, [
    "https://github.com/example/app/pull/5",
    "https://github.com/example/app/pull/8",
  ]);
  assert.deepEqual(result.prs[0]?.taskIds, ["42", "44"]);
  assert.equal(result.prs[0]?.isCrossRepository, true);
  assert.doesNotMatch(JSON.stringify(result), /private/);
});

test("resolves only missing workspace tasks and marks them as only linked", async () => {
  const lookups: string[] = [];
  const { readSources } = linkedSources(async (command, args) => {
    if (args[0] === "tasks" && args[1] === "get") {
      const id = args[args.indexOf("--task") + 1]!;
      lookups.push(id);
      return {
        data: {
          ...task,
          gid: id,
          workspace: { gid: id === "55" ? "2" : "1" },
          completed: true,
        },
      };
    }
    if (command === "gh")
      return onGitHub(args, {
        pulls: [{ ...pr, body: "https://app.asana.com/1/2/task/77" }],
      });
    return fixture(command, args);
  });
  const ids = ["42", "55", "66", "66", "--help"];
  await readSources(ids);
  const data = await readSources(ids);
  assert.deepEqual(lookups.sort(), ["55", "66", "77"]);
  assert.deepEqual(
    data.tasks
      .filter((t) => t.linkedOnly)
      .map((t) => t.id)
      .sort(),
    ["66", "77"],
  );
  assert.equal(data.tasks.find((t) => t.id === "66")?.completed, true);
});

test("keeps the tasks of a project available when referenced tasks are inaccessible and filters sensitive parent projects", async () => {
  const { readSources } = linkedSources(async (command, args) => {
    if (args[0] === "tasks" && args[1] === "get") {
      if (args.includes("81")) throw Error("private");
      return {
        data: {
          ...task,
          gid: "82",
          workspace: { gid: "1" },
          parent: { projects: [{ gid: "2", name: "ACP private" }] },
        },
      };
    }
    return fixture(command, args);
  });
  const missing = await readSources(["81"]);
  assert.deepEqual(
    missing.tasks.map((t) => t.id),
    ["42"],
  );
  const restricted = await readSources(["81", "82"]);
  assert.deepEqual(restricted.tasks, []);
  assert.match(restricted.errors.asana ?? "", /Legal.*ACP/);
  assert.doesNotMatch(JSON.stringify([missing, restricted]), /private/);
});

test("prioritizes agent and PR intersections ahead of the task lookup limit", async () => {
  const { readSources } = linkedSources(async (command, args) => {
    if (args[0] === "tasks" && args[1] === "get") {
      const gid = args[args.indexOf("--task") + 1];
      return { data: { ...task, gid, workspace: { gid: "1" } } };
    }
    if (command === "gh")
      return onGitHub(args, {
        pulls: [
          { ...pr, body: "Asana: https://app.asana.com/1/2/task/88" },
          {
            ...pr,
            number: 6,
            body: "Asana: https://app.asana.com/1/2/task/89",
            headRefName: "other",
          },
        ],
      });
    return fixture(command, args);
  });
  const { tasks } = await readSources(
    ["1", "2", "3", "4", "5", "6", "7", "8", "88"],
    { prNumbers: [], prUrls: [], branches: ["other"] },
  );
  const ids = tasks.filter((t) => t.linkedOnly).map((t) => t.id);
  assert.equal(ids.length, 8);
  assert.ok(ids.includes("88"));
  assert.ok(ids.includes("89"));
  assert.ok(ids.includes("1"));
});

test("shares the lookup limit between trackers and hides restricted Asana tasks only", async () => {
  const lookups: string[] = [];
  let restricted = false;
  const { readSources } = linkedSources(async (command, args) => {
    if (args[0] === "tasks" && args[1] === "get") {
      const gid = args[args.indexOf("--task") + 1];
      lookups.push(gid);
      const name = restricted ? "SILO private" : "Search";
      return { data: { ...task, gid, name, workspace: { gid: "1" } } };
    }
    if (questionOf(args) === "Issue") {
      const rows = askedIssues(args);
      lookups.push(...rows.map((row) => row.id));
      return githubAnswer(args, {
        issues: rows.map((row) => ({
          ...row,
          ...{ title: "Issue", author: { login: "stranger" } },
        })),
      });
    }
    if (args[1] === "user") return { login: "owner" };
    return fixture(command, args);
  });
  const ids = ["1", "2", "3", "4", "5", "6", "7"].flatMap((n) => [
    n,
    "example/other#" + n,
  ]);
  await readSources(ids);
  // Those of one repository share a call, so they come together.
  assert.deepEqual([...lookups].sort(), ids.slice(0, 8).sort());
  restricted = true;
  const data = await readSources(ids);
  assert.ok(data.errors.asana);
  assert.equal(data.errors.githubTasks, undefined);
  assert.deepEqual(
    data.tasks.map((t) => [t.id, t.linkedOnly, t.author]),
    ["1", "2", "3", "4", "5", "6", "7"].map((n) => [
      "example/other#" + n,
      true,
      "stranger",
    ]),
  );
});

test("a number that is a pull request, or an issue that moved, is not a task", async () => {
  const { readSources } = linkedSources(async (command, args) => {
    if (questionOf(args) !== "Issue") return fixture(command, args);
    // GitHub says the same for the number of a pull request.
    const url = "https://github.com/example/new/issues/9";
    const moved = askedIssues(args).filter((row) => row.number === 2);
    return githubAnswer(args, {
      issues: moved.map((row) => ({ ...row, url })),
    });
  });
  const data = await readSources([1, 2, 3].map((n) => "example/other#" + n));
  assert.deepEqual(data.errors, {});
  assert.deepEqual(
    data.tasks.map((t) => t.id),
    ["42"],
  );
});

test("fills missing task details across refreshes without duplicating lookups for simultaneous readers", async () => {
  const calls: string[] = [];
  const { readSources } = linkedSources(async (command, args) => {
    if (args[0] === "tasks" && args[1] === "get") {
      const gid = args[args.indexOf("--task") + 1]!;
      calls.push(gid);
      await new Promise((resolve) => setImmediate(resolve));
      return { data: { ...task, gid, workspace: { gid: "1" } } };
    }
    return fixture(command, args);
  });
  const ids = Array.from({ length: 19 }, (_, i) => String(i + 1));
  const first = await Promise.all([readSources(ids), readSources(ids)]);
  assert.deepEqual(
    first.map((s) => s.tasks.filter((t) => t.linkedOnly).length),
    [8, 8],
  );
  assert.equal(calls.length, 8);
  assert.equal(
    (await readSources(ids)).tasks.filter((t) => t.linkedOnly).length,
    16,
  );
  assert.deepEqual(
    (await readSources(ids)).tasks.filter((t) => t.linkedOnly).map((t) => t.id),
    ids,
  );
  assert.deepEqual(calls, ids);
});

const project = { gid: "7", name: "Android", workspace: { gid: "1" } };
test("two reads of a project at once share one request, also for the checks", async () => {
  const asked: string[] = [];
  const sources = sourcesOf(async (command, args) => {
    if (args[0] === "projects") return { data: project };
    if (command !== "gh") return fixture(command, args);
    asked.push(questionOf(args) ?? args.join(" "));
    return onGitHub(args, {
      pulls: pullRows([5, 6]).map((row) => ({
        ...row,
        body: row.number === 5 ? pr.body : "",
        statusCheckRollup: [{ name: "Build", status: "IN_PROGRESS" }],
      })),
    });
  });
  const load = () => sources.readProjectSources(android, "example/app");
  const results = await Promise.all([load(), load()]);
  assert.deepEqual(
    results.map((r) => r.prs.map((p) => [p.number, p.ci])),
    [[[5, "pending"]], [[5, "pending"]]],
  );
  assert.deepEqual(asked, ["Pulls"]);
});

test("resolves missing assignments without changing the project's cached launch tasks", async () => {
  const calls: string[] = [];
  const sources = sourcesOf(async (command, args) => {
    if (args[0] === "projects") return { data: project };
    if (args[0] === "tasks" && args[1] === "get") {
      calls.push(args[3]);
      return {
        data: {
          ...task,
          gid: args[3],
          workspace: project.workspace,
          html_notes: "https://github.com/team/mobile/pull/9",
        },
      };
    }
    return fixture(command, args);
  });
  const load = (repo: string) =>
    sources.readProjectSources(android, repo, ["42", "51", "51", "--help"]);
  const { tasks } = await load("team/mobile");
  assert.deepEqual(
    tasks.map((t) => [t.id, t.linkedOnly, t.prUrls]),
    [
      ["42", undefined, []],
      ["51", true, ["https://github.com/team/mobile/pull/9"]],
    ],
  );
  assert.deepEqual((await load("team/mobile")).tasks, tasks);
  assert.deepEqual(calls, ["51"]);
  assert.deepEqual((await load("example/app")).tasks[1]?.prUrls, []);
  const launch = await sources.readProjectSources(android, "team/mobile");
  assert.deepEqual(
    launch.tasks.map((t) => t.id),
    ["42"],
  );
});

test("keeps notes out of task details and snapshots while resolving links", async () => {
  const row = {
    ...task,
    workspace: project.workspace,
    parent: { gid: "123" },
    notes:
      "Line one\nhttps://files.example.org/doc?X-Amz-Signature=secret\nhttps://github.com/team/mobile/pull/9",
    html_notes:
      "<a href='https://github.com/team/mobile/pull/9'>private markup</a>",
  };
  const sources = sourcesOf(async (command, args) => {
    if (args[0] === "projects") return { data: project };
    if (args[0] === "tasks") {
      const fields = args.at(-1)?.split(",");
      if (args[1] === "list") {
        assert.ok(!fields?.includes("notes"));
        return { data: [row] };
      }
      assert.equal(args[3], "42");
      assert.ok(!fields?.includes("notes"));
      return { data: row };
    }
    return fixture(command, args);
  });
  const dashboard = await sources.readProjectSources(android, "team/mobile");
  assert.doesNotMatch(
    JSON.stringify(dashboard),
    /Line one|secret|private markup/,
  );
  const detail = await sources.readTaskDetail("42", "team/mobile");
  assert.ok(!("description" in detail));
  assert.equal(detail.parentId, "123");
  assert.deepEqual(detail.prUrls, ["https://github.com/team/mobile/pull/9"]);
  assert.doesNotMatch(JSON.stringify(detail), /secret|private markup/);
  row.parent.gid = "222";
  assert.equal((await sources.readTaskDetail("42")).parentId, "222");
});

test("refuses sensitive, foreign, mismatched and hidden task details", async () => {
  const row = { ...task, workspace: project.workspace };
  for (const data of [
    { ...row, notes: "ACP private" },
    { ...row, workspace: { gid: "2" } },
    { ...row, gid: "43" },
    { ...row, is_rendered_as_separator: true },
    { ...row, memberships: [{ section: { name: "Meta" } }] },
  ]) {
    const sources = sourcesOf(async (command, args) =>
      args[0] === "tasks" ? { data } : fixture(command, args),
    );
    await assert.rejects(
      sources.readTaskDetail("42"),
      "notes" in data ? Withheld : UnknownAsanaSource,
    );
  }
});

test("checks explicit PR links outside the recent list and returns only matching open PRs", async () => {
  const sources = sourcesOf(async (command, args) => {
    assert.equal(command, "gh");
    assert.ok(args.includes("owner=team") && args.includes("name=mobile"));
    // GitHub does not have 9.
    return onGitHub(args, {
      pulls: [6, 7, 8].map((number) => ({
        ...pr,
        number,
        url:
          "https://github.com/" +
          (number === 8 ? "other/app" : "team/mobile") +
          "/pull/" +
          number,
        state: number === 7 ? "MERGED" : "OPEN",
        headRefOid: "a".repeat(40),
        baseRefName: "main",
      })),
    });
  });
  const { prs: rows, partial } = await sources.readTaskPRs(
    {
      id: "42",
      title: "Search",
      url: task.permalink_url,
      prUrls: [6, 7, 8, 9].map(
        (n) => "https://github.com/team/mobile/pull/" + n,
      ),
    },
    "team/mobile",
    [],
  );
  assert.deepEqual(
    rows.map((p) => p.number),
    [6],
  );
  assert.equal(partial, true);
  assert.equal(rows[0]?.headRefOid, "a".repeat(40));
  assert.equal(rows[0]?.baseRefName, "main");
  assert.doesNotMatch(JSON.stringify(rows), /body|private/);
});

test("launch checks the current PR head and link even when the project already lists the PR", async () => {
  let body = pr.body;
  const { readTaskPRs } = sourcesOf(async (command, args) => {
    assert.equal(command, "gh");
    const headRefOid = "f".repeat(40);
    return onGitHub(args, { pulls: [{ ...pr, body, headRefOid }] });
  });
  const task = { id: "42", title: "Search", url: "" };
  const stale = [
    {
      ...pr,
      taskId: "42",
      headRefOid: "b".repeat(40),
      branch: "search",
      ci: "unknown" as const,
      review: "unknown" as const,
    },
  ];
  assert.equal(
    (await readTaskPRs(task, "example/app", stale, 5)).prs[0]?.headRefOid,
    "f".repeat(40),
  );
  body = "";
  assert.deepEqual(await readTaskPRs(task, "example/app", stale, 5), {
    prs: [],
    partial: false,
  });
});

test("searches the workspace and resolves project links by ID without disclosing unrelated fields", async () => {
  const sources = sourcesOf(async (command, args) => {
    if (args[0] === "typeahead") {
      assert.ok(args.includes("project") && args.includes("Android"));
      return { data: [project] };
    }
    if (args[0] === "projects")
      return { data: { ...project, notes: "private" } };
    return fixture(command, args);
  });
  const expected = [{ id: "7", name: "Android", kind: "project" }];
  assert.deepEqual(await sources.searchTasks("asana", "Android"), expected);
  assert.deepEqual(
    await sources.searchTasks(
      "asana",
      "https://app.asana.com/1/1/project/7/list",
    ),
    expected,
  );
  assert.deepEqual(
    await sources.checkTasks({
      repository: "example/app",
      tasks: { tracker: "asana", kind: "project", id: "7" },
    }),
    expected[0],
  );
  await assert.rejects(
    sources.checkTasks({
      repository: "example/app",
      tasks: { tracker: "asana", kind: "project", id: "99" },
    }),
  );
  await assert.rejects(sources.searchTasks("asana", "--help"));
});

test("project reads include unassigned tasks and only linked open PRs for the selected repository", async () => {
  const sources = sourcesOf(async (command, args) => {
    if (args[0] === "projects") return { data: project };
    if (args[0] === "tasks") {
      assert.ok(args.includes("--project") && args.includes("7"));
      assert.ok(!args.includes("--assignee"));
      return {
        data: [
          {
            ...task,
            assignee: null,
            html_notes:
              "https://github.com/team/mobile/pull/9 https://github.com/example/app/pull/8",
          },
        ],
      };
    }
    if (command === "gh") {
      assert.ok(args.includes("owner=team") && args.includes("name=mobile"));
      // 10 is from the branch of 8, and 11 from the same name in a fork.
      return onGitHub(args, {
        pulls: [5, 8, 9, 10, 11].map((number) => ({
          ...pr,
          number,
          headRefName: "feature-" + (number > 9 ? 8 : number),
          isCrossRepository: number === 11,
          url: "https://github.com/team/mobile/pull/" + number,
          body: number === 5 ? pr.body : "",
        })),
      });
    }
    return fixture(command, args);
  });
  const data = await sources.readProjectSources(android, "team/mobile");
  assert.deepEqual(data.errors, {});
  assert.deepEqual(
    data.tasks.map((t) => t.id),
    ["42"],
  );
  assert.deepEqual(
    data.prs.map((p) => p.number),
    [5, 9],
  );
  const workspace = await sources.readProjectSources(
    android,
    "team/mobile",
    [],
    {
      branches: ["feature-8"],
      prNumbers: [],
    },
  );
  assert.deepEqual(
    workspace.prs.map((p) => p.number),
    [5, 8, 9, 10],
  );
  assert.deepEqual(data.tasks[0]?.prUrls, [
    "https://github.com/team/mobile/pull/9",
  ]);
  assert.equal(data.prs[0]?.ci, "failed");
});

const answers = [
  ["CONFLICTING", true],
  ["MERGEABLE", false],
  ["UNKNOWN", undefined],
] as const;

test("says which of the owner's pull requests have conflicts, and when GitHub has not decided", async () => {
  const row = (number: number, mergeable?: string) => ({
    ...pr,
    number,
    mergeable,
    url: "https://github.com/example/app/pull/" + number,
  });
  const { readSources } = linkedSources(async (command, args) => {
    if (command !== "gh") return fixture(command, args);
    // The list of the owner needs no login.
    assert.notEqual(args[1], "user");
    return onGitHub(args, {
      pulls: answers.map(([mergeable], i) => row(i + 1, mergeable)),
      requested: [{ ...row(9, "CONFLICTING"), author: { login: "colleague" } }],
    });
  });
  const { prs, errors } = await readSources();
  assert.equal(errors.github, undefined);
  assert.deepEqual(
    prs.map((p) => [p.number, p.mine, p.conflicts]),
    [...answers.map(([, known], i) => [i + 1, true, known]), [9, false, true]],
  );
});

test("finds the owner's pull requests among those of a project, or says that it cannot", async () => {
  let signedIn = true;
  const read = async (command: string, args: string[]) => {
    if (args[0] === "projects") return { data: project };
    if (command !== "gh") return fixture(command, args);
    if (args[1] === "user") {
      if (!signedIn) throw Error("private");
      return { login: "Owner" };
    }
    return onGitHub(args, {
      pulls: ["owner", "colleague"].map((login, i) => ({
        ...pr,
        number: 5 + i,
        url: "https://github.com/example/app/pull/" + (5 + i),
        mergeable: "CONFLICTING",
        author: { login },
      })),
    });
  };
  const load = async () => {
    const sources = sourcesOf(read);
    const { prs, errors } = await sources.readProjectSources(
      android,
      "example/app",
    );
    return {
      prs: prs.map((p) => [p.number, p.mine, p.conflicts]),
      errors,
      one: (await sources.readOpenPR("example/app", 5))?.mine,
    };
  };
  assert.deepEqual(await load(), {
    prs: [
      [5, true, true],
      [6, false, true],
    ],
    errors: {},
    one: true,
  });
  signedIn = false;
  const { prs, errors, one } = await load();
  assert.deepEqual(prs, [
    [5, undefined, true],
    [6, undefined, true],
  ]);
  // The list itself was read, so "github" must not say that it failed.
  assert.deepEqual(Object.keys(errors), ["githubAccount"]);
  assert.match(errors.githubAccount ?? "", /cannot tell which/);
  assert.equal(one, undefined);
});

test("rejects foreign and sensitive project IDs and refuses malformed GitHub remotes", async () => {
  let requested = false;
  const sources = sourcesOf(async (command, args) => {
    if (args[0] === "projects")
      return {
        data: args.includes("8")
          ? { ...project, gid: "8", name: "SILO private" }
          : { ...project, workspace: { gid: "2" } },
      };
    if (args[0] === "tasks" || command === "gh") requested = true;
    return fixture(command, args);
  });
  await assert.rejects(
    sources.checkTasks({
      repository: "example/app",
      tasks: { tracker: "asana", kind: "project", id: "7" },
    }),
  );
  await assert.rejects(
    sources.checkTasks({
      repository: "example/app",
      tasks: { tracker: "asana", kind: "project", id: "8" },
    }),
    /Legal.*SILO/,
  );
  const data = await sources.readProjectSources(android, "../other");
  assert.equal(requested, false);
  assert.deepEqual(data.tasks, []);
  assert.deepEqual(data.prs, []);
  assert.ok(data.errors.asana);
  assert.ok(data.errors.github);
});

test("two project dashboards keep their own tasks and PRs when issue numbers overlap", async () => {
  const sources = sourcesOf(async (command, args) => {
    if (args[0] === "projects") return { data: project };
    if (args[0] === "tasks")
      return {
        data: [
          { ...task, html_notes: "https://github.com/example/app/pull/5" },
          { ...task, gid: "49", projects: [{ gid: "2", name: "Other" }] },
        ],
      };
    if (command === "gh") return onGitHub(args, { pulls: [pr] });
    return fixture(command, args);
  });
  const a = await sources.readProjectSources(android, "example/app");
  const b = await sources.readProjectSources(android, "team/mobile");
  assert.deepEqual(
    a.prs.map((p) => p.number),
    [5],
  );
  assert.deepEqual(b.prs, []);
  assert.deepEqual(
    b.tasks.map((t) => t.id),
    ["42"],
  );
  assert.deepEqual(b.tasks[0].prUrls, []);
});

test("keeps project tasks available when GitHub is inaccessible without exposing CLI diagnostics", async () => {
  const sources = sourcesOf(async (command, args) => {
    if (args[0] === "projects") return { data: project };
    if (command === "gh") throw Error("private");
    return fixture(command, args);
  });
  const data = await sources.readProjectSources(android, "example/app");
  assert.deepEqual(
    data.tasks.map((t) => t.id),
    ["42"],
  );
  assert.ok(data.errors.github);
  assert.doesNotMatch(JSON.stringify(data), /private/);
});

test("parent IDs and task permalinks select the task even when the link includes a project", async () => {
  const sources = sourcesOf(async (command, args) => {
    if (args[0] === "projects")
      throw Object.assign(new Error(), {
        stderr: "Asana API returned HTTP 404: project",
      });
    if (args[0] === "tasks") {
      assert.equal(args[3], "91");
      return { data: { ...project, gid: "91" } };
    }
    return fixture(command, args);
  });
  for (const q of [
    "91",
    "https://app.asana.com/1/1/project/7/task/91?focus=true",
    "https://app.asana.com/1/1/task/91",
    "https://app.asana.com/0/7/91/f",
  ]) {
    assert.deepEqual(await sources.searchTasks("asana", q), [
      { id: "91", name: "Android", kind: "task" },
    ]);
  }
  await assert.rejects(
    sources.searchTasks(
      "asana",
      "https://app.asana.com/1/1/project/7/task/bad",
    ),
  );
  await assert.rejects(
    sources.searchTasks("asana", "https://other.invalid/1/1/task/91"),
  );
});

test("inaccessible resources give no match, while network errors remain errors", async () => {
  const missing = sourcesOf(async () => {
    throw Object.assign(new Error(), {
      stderr: "Asana API returned HTTP 404: task",
    });
  });
  assert.deepEqual(await missing.searchTasks("asana", "91"), []);
  const offline = sourcesOf(async () => {
    throw new Error("offline");
  });
  await assert.rejects(offline.searchTasks("asana", "91"), /offline/);
});

test("parent details show open and completed children and related PRs, even for an unassigned child with no project", async () => {
  const child = {
    ...task,
    projects: [],
    workspace: { gid: "1" },
    completed: false,
    parent: { gid: "91" },
    assignee: null,
  };
  const sources = sourcesOf(async (command, args) => {
    if (args[0] === "tasks" && args[1] === "get")
      return { data: { ...project, gid: "91" } };
    if (args[0] === "tasks" && args.includes("--subtasks"))
      return {
        data: [
          child,
          { ...child, gid: "45", completed: true },
          { ...child, gid: "46", parent: { gid: "18" } },
          { ...child, gid: "47", workspace: { gid: "2" } },
        ],
      };
    return fixture(command, args);
  });
  const result = await sources.readProjectSources(parentTask, "example/app");
  assert.deepEqual(result.errors, {});
  assert.deepEqual(
    result.tasks.map((t) => t.id),
    ["42", "45"],
  );
  assert.deepEqual(
    result.prs.map((p) => p.number),
    [5],
  );
});

test("parent task sections scope siblings, traverse completed tasks, and keep deep PR links", async () => {
  const sources = sourcesOf(async (command, args) => {
    if (args[0] !== "tasks") return fixture(command, args);
    const id = args[3];
    if (args[1] === "get") return { data: { ...project, gid: id } };
    assert.ok(!args.includes("--max-results"));
    const row = (
      gid: string,
      name: string,
      num_subtasks = 0,
      is_rendered_as_separator = false,
    ) => ({
      ...task,
      gid,
      name,
      num_subtasks,
      is_rendered_as_separator,
      workspace: { gid: "1" },
      parent: { gid: id },
    });
    if (id === "91")
      return {
        data: [
          row("1", "Meta:", 0, true),
          row("2", "Ignored", 1),
          row("3", "Work", 0, true),
          { ...row("4", "Meta", 1), completed: true },
          row("5", "More"),
        ],
      };
    if (id === "4")
      return {
        data: [
          row("6", "Child", 1),
          row("7", " meta ", 0, true),
          row("8", "Omit"),
        ],
      };
    if (id === "6") return { data: [row("42", "Leaf")] };
    throw Error("Unexpected read");
  });
  const result = await sources.readProjectSources(parentTask, "example/app");
  assert.deepEqual(result.errors, {});
  assert.deepEqual(
    result.tasks.map((t) => [t.id, t.parentId]),
    [
      ["4", "91"],
      ["6", "4"],
      ["42", "6"],
      ["5", "91"],
    ],
  );
  assert.equal(result.tasks[0]?.completed, true);
  assert.deepEqual(
    result.prs.map((p) => p.number),
    [5],
  );
});

test("project membership scopes Meta and nested tasks precede their duplicate direct memberships", async () => {
  const member = (gid: string, section: string) => ({
    project: { gid },
    section: { name: section },
  });
  const child = {
    ...task,
    gid: "49",
    parent: { gid: "42" },
    workspace: { gid: "1" },
  };
  const sources = sourcesOf(async (command, args) => {
    if (args[0] === "projects") return { data: project };
    if (args[0] !== "tasks") return fixture(command, args);
    if (args[1] === "show") return { data: [child] };
    assert.ok(!args.includes("--completed-since"));
    return {
      data: [
        child,
        {
          ...task,
          num_subtasks: 1,
          memberships: [member("7", "Work"), member("8", "Meta")],
        },
        {
          ...task,
          gid: "50",
          memberships: [member("7", "Meta"), member("8", "Work")],
        },
      ],
    };
  });
  const result = await sources.readProjectSources(android, "example/app");
  assert.deepEqual(result.errors, {});
  assert.deepEqual(
    result.tasks.map((t) => [t.id, t.parentId]),
    [
      ["42", undefined],
      ["49", "42"],
    ],
  );
});

test("one unavailable branch leaves the other tasks visible with a safe warning", async () => {
  const sources = sourcesOf(async (command, args) => {
    if (args[0] === "projects") return { data: project };
    if (args[0] !== "tasks") return fixture(command, args);
    if (args[1] === "show") throw Error("private");
    return { data: [{ ...task, num_subtasks: 2 }] };
  });
  const result = await sources.readProjectSources(android, "example/app");
  assert.deepEqual(
    result.tasks.map((t) => t.id),
    ["42"],
  );
  assert.match(result.errors.asana ?? "", /subtasks/);
  assert.doesNotMatch(JSON.stringify(result), /private/);
});

test("personal and linked tasks skip headings and Meta-only membership in the linked project", async () => {
  const meta = { project: { gid: "7" }, section: { name: "Meta" } };
  const sources = linkedSources(async (command, args) => {
    if (args[0] !== "tasks") return fixture(command, args);
    if (args.includes("--task"))
      return {
        data: {
          ...task,
          gid: args[3],
          workspace: { gid: "1" },
          memberships: [meta],
        },
      };
    return {
      data: [
        { ...task, gid: "1", is_rendered_as_separator: true },
        { ...task, gid: "2", memberships: [meta] },
        {
          ...task,
          gid: "3",
          memberships: [
            { ...meta, project: { gid: "8" } },
            { project: { gid: "7" }, section: { name: "Other" } },
          ],
        },
      ],
    };
  });
  const result = await sources.readSources(["42"]);
  assert.deepEqual(result.errors, {});
  assert.deepEqual(
    result.tasks.map((t) => t.id),
    ["3"],
  );
});

test("the overview gives the tasks of the owner in the order of each project, and nothing else of Asana", async () => {
  const row = (gid: string, more: object = {}) => ({
    ...task,
    gid,
    name: "Task " + gid,
    parent: { gid: "91" },
    workspace: project.workspace,
    ...more,
  });
  const lists: string[][] = [];
  const sources = sourcesOf(async (command, args) => {
    if (command === "gh") return onGitHub(args, {});
    if (args[0] !== "tasks") return fixture(command, args);
    if (args[1] === "get")
      return { data: { ...project, gid: "91", name: "Parent" } };
    lists.push(args);
    if (args.includes("--subtasks"))
      return {
        data: [
          row("63", {
            projects: [],
            parent: { gid: "91", projects: [{ gid: "9", name: "Platform" }] },
          }),
          row("61", { assignee: { gid: "8" } }),
          // Another project has it too.
          row("52"),
          row("64", { name: "Meta:", is_rendered_as_separator: true }),
          row("65"),
        ],
      };
    return {
      data: [
        { ...task, gid: "53", due_on: "2026-03-01" },
        { ...task, gid: "51", completed: true },
        { ...task, gid: "54", assignee: null },
        { ...task, gid: "55", assignee: { gid: "8" } },
        { ...task, gid: "52" },
      ],
    };
  });
  const data = await sources.readSources(["55"], undefined, [
    { tasks: android, repository: "example/app" },
    { tasks: parentTask, repository: "example/app" },
  ]);
  assert.deepEqual(data.errors, {});
  assert.deepEqual(
    data.tasks.map((t) => [t.id, t.linkedOnly]),
    [
      ["53", undefined],
      // An agent works on this one, which belongs to a colleague.
      ["55", true],
      ["52", undefined],
      ["63", undefined],
    ],
  );
  assert.deepEqual(data.taskLists, {
    "project:7": ["53", "52"],
    "task:91": ["63", "52"],
  });
  assert.ok(lists.every((args) => !args.includes("--assignee")));
  // Without a project of its own, a subtask has the one of its parent.
  assert.deepEqual(data.tasks.find((t) => t.id === "63")?.projects, [
    { id: "9", name: "Platform", inherited: true },
  ]);
});

test("a task of two linked projects keeps its pull requests in both repositories", async () => {
  const link = (name: string) => `https://github.com/example/${name}/pull/9`;
  const { readSources } = sourcesOf(async (command, args) => {
    if (command === "gh") return [];
    if (args[0] !== "tasks") return fixture(command, args);
    return { data: [{ ...task, html_notes: link("app") + " " + link("web") }] };
  });
  const { tasks } = await readSources(
    [],
    undefined,
    ["app", "web"].map((name) => ({
      tasks: android,
      repository: "example/" + name,
    })),
  );
  assert.deepEqual(
    tasks.map((t) => [t.id, t.prUrls]),
    [["42", [link("app"), link("web")]]],
  );
});

test("a restricted project is not read again at each refresh, and comes back once it is allowed", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  let name = "SILO private";
  let reads = 0;
  const { arrived, readProjectSources, readSources } = linkedSources(
    async (command, args) => {
      if (command === "gh") return onGitHub(args, {});
      if (args[0] === "tasks") reads++;
      return args[0] === "tasks"
        ? { data: [{ ...task, name }] }
        : fixture(command, args);
    },
  );
  const refused = async () => {
    const { errors, tasks } = await readSources();
    assert.deepEqual(tasks, []);
    assert.match(errors.asana ?? "", /Legal.*SILO/);
  };
  await refused();
  t.mock.timers.tick(15_000);
  await refused();
  // The page of the project and a launch say the same.
  const project = await readProjectSources(android, "example/app");
  assert.match(project.errors.asana ?? "", /Legal.*SILO/);
  assert.equal(reads, 1);
  name = "Search";
  t.mock.timers.tick(300_000);
  // This one does not wait for the new list.
  await refused();
  await arrived();
  const { errors, tasks } = await readSources();
  assert.deepEqual([errors, tasks.map((x) => x.id)], [{}, ["42"]]);
  assert.equal(reads, 2);
});

test("the linked projects share one limit of Asana commands", async () => {
  let now = 0;
  let most = 0;
  let reads = 0;
  const { readSources } = sourcesOf(async (command, args) => {
    if (command === "gh") return [];
    if (args[0] === "projects") {
      const gid = args[args.indexOf("--project") + 1];
      return { data: { gid, name: "List", workspace: { gid: "1" } } };
    }
    if (args[0] !== "tasks") return fixture(command, args);
    most = Math.max(most, ++now);
    reads++;
    await new Promise((resolve) => setImmediate(resolve));
    now--;
    const list = args[args.indexOf("--project") + 1];
    // One that fails must leave its place to the next.
    if (args.includes("105")) throw Error("private");
    return {
      data: args.includes("--subtasks")
        ? []
        : Array.from({ length: 20 }, (_, i) => ({
            ...task,
            gid: String(100 + i),
            projects: [{ gid: list, name: "List" }],
            num_subtasks: 1,
          })),
    };
  });
  const projects = ["7", "8", "9"].map((id) => ({
    tasks: { ...android, id },
    repository: "example/app",
  }));
  assert.equal((await readSources([], undefined, projects)).tasks.length, 20);
  assert.equal(reads, 63);
  assert.equal(most, 8);
});

test("Asana is not asked without a project or a link that uses it", async () => {
  const asked: string[] = [];
  const { readSources } = sourcesOf(async (command, args) => {
    if (command === "asana-cli") {
      asked.push(args.join(" "));
      throw Error("not installed");
    }
    if (command === "gh")
      return onGitHub(args, { pulls: [{ ...pr, body: "" }] });
    return fixture(command, args);
  });
  const { errors, tasks } = await readSources();
  assert.deepEqual([errors, tasks, asked], [{}, [], []]);
  assert.ok((await readSources(["42"])).errors.asana);
});

test("one Asana project that fails leaves the others, and a restricted one hides them all", async () => {
  const workspace = { workspace: project.workspace };
  const load = (children: () => object[]) =>
    sourcesOf(async (command, args) => {
      if (args[0] !== "tasks") return fixture(command, args);
      if (args[1] === "list") return { data: [task] };
      if (args.includes("--subtasks")) return { data: children() };
      return { data: { ...task, ...workspace, gid: args[3] } };
    }).readSources(["81"], undefined, [
      { tasks: android, repository: "example/app" },
      { tasks: parentTask, repository: "example/app" },
    ]);
  const failed = await load(() => {
    throw Error("private");
  });
  assert.ok(failed.errors.asana);
  assert.deepEqual(
    failed.tasks.map((t) => t.id),
    ["42", "81"],
  );
  assert.deepEqual(failed.taskLists, { "project:7": ["42"] });
  assert.deepEqual(failed.withheld, []);
  const restricted = await load(() => [
    { ...task, ...workspace, name: "SILO private", parent: { gid: "91" } },
  ]);
  assert.deepEqual([restricted.tasks, restricted.taskLists], [[], {}]);
  assert.deepEqual(restricted.withheld, ["asana"]);
  assert.match(restricted.errors.asana ?? "", /Legal.*SILO/);
  assert.doesNotMatch(JSON.stringify([failed, restricted]), /private/);
});

test("a rerun beyond the first 100 checks replaces the superseded failure", async () => {
  const name = "API Proposal check";
  const jobs = Array.from({ length: 99 }, (_, i) => ({
    name: "Job " + i,
    conclusion: "SUCCESS",
  }));
  const asked: unknown[] = [];
  const { readSources } = linkedSources(async (command, args) => {
    if (command !== "gh") return fixture(command, args);
    asked.push(questionOf(args));
    return onGitHub(args, {
      pulls: [
        {
          ...pr,
          statusCheckRollup: [
            { name, conclusion: "FAILURE", startedAt: "2026-01-01T01:00:00Z" },
            ...jobs,
            { name, conclusion: "SUCCESS", startedAt: "2026-01-01T02:00:00Z" },
          ],
        },
      ],
    });
  });
  const [item] = (await readSources()).prs;
  assert.equal(asked.filter((a) => a === "PullPages").length, 1);
  assert.equal(item.checks?.find((c) => c.name === name)?.status, "passed");
  assert.deepEqual([item.checks?.length, item.ci], [100, "passed"]);
});

test("a truncated check list is not reported as passed when the refresh fails", async () => {
  const { readSources } = linkedSources(async (command, args) => {
    if (command !== "gh") return fixture(command, args);
    if (questionOf(args) === "PullPages") throw Error("timeout");
    return onGitHub(args, {
      pulls: [
        {
          ...pr,
          statusCheckRollup: Array.from({ length: 101 }, (_, i) => ({
            name: "Job " + i,
            conclusion: "SUCCESS",
          })),
        },
      ],
    });
  });
  assert.equal((await readSources()).prs[0]?.ci, "unknown");
});

test("a failed linked task lookup is reported, while a missing task is not an outage", async () => {
  const load = (error: Error) =>
    linkedSources(async (command, args) => {
      if (args[0] === "tasks" && args[1] === "get") throw error;
      return fixture(command, args);
    }).readSources(["81"]);
  const failed = await load(Error("private"));
  assert.deepEqual(
    failed.tasks.map((t) => t.id),
    ["42"],
  );
  assert.match(failed.errors.asana ?? "", /linked/);
  assert.doesNotMatch(JSON.stringify(failed), /private/);
  const gone = await load(
    Object.assign(Error(), { stderr: "Asana API returned HTTP 404: task" }),
  );
  assert.deepEqual(gone.errors, {});
});

test("a failed source is read again on a later refresh, not kept for the full cache lifetime", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  let down = true;
  let reads = 0;
  const { readSources } = linkedSources(async (command, args) => {
    if (args[0] === "tasks" && args[1] === "list") {
      reads++;
      if (down) throw Error("blip");
    }
    return fixture(command, args);
  });
  assert.ok((await readSources()).errors.asana);
  down = false;
  await readSources();
  assert.equal(reads, 1);
  t.mock.timers.tick(15_000);
  const data = await again(readSources);
  assert.equal(data.errors.asana, undefined);
  assert.equal(data.tasks.length, 1);
  t.mock.timers.tick(15_000);
  await readSources();
  assert.equal(reads, 2);
});

test("a confidential parent task cannot be found or bound by ID", async () => {
  const row = {
    gid: "70",
    name: "Settlement plan",
    workspace: { gid: "1" },
    projects: [{ gid: "8", name: "ACP matters" }],
    html_notes: "attorney-client privilege",
  };
  const sources = sourcesOf(async (command, args) => {
    if (args[0] !== "tasks") return fixture(command, args);
    const fields = args
      .at(-1)!
      .split(",")
      .map((f) => f.split(".")[0]);
    return {
      data: Object.fromEntries(
        Object.entries(row).filter(([k]) => k === "gid" || fields.includes(k)),
      ),
    };
  });
  await assert.rejects(
    sources.checkTasks({
      repository: "example/app",
      tasks: { tracker: "asana", kind: "task", id: "70" },
    }),
    Withheld,
  );
  await assert.rejects(
    sources.searchTasks("asana", "https://app.asana.com/1/1/task/70"),
    Withheld,
  );
});

test("a list with a failed part is read again on a later refresh", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  let down = true;
  const child = { ...task, gid: "43", name: "Child", parent: { gid: "42" } };
  const inWorkspace = { workspace: { gid: "1" } };
  const meta = {
    ...child,
    ...inWorkspace,
    gid: "44",
    name: "Meta",
    is_rendered_as_separator: true,
  };
  const { arrived, readSources, readProjectSources } = linkedSources(
    async (command, args) => {
      if (args[0] === "projects")
        return { data: { gid: "7", name: "Android", ...inWorkspace } };
      if (args[0] !== "tasks") return fixture(command, args);
      if (args[1] === "show") {
        if (down) throw Error("private");
        return { data: [meta, { ...child, ...inWorkspace }] };
      }
      return { data: [{ ...task, num_subtasks: 1 }] };
    },
  );
  const read = async () => ({
    mine: await readSources(),
    project: await readProjectSources(android, "example/app"),
  });
  const failed = await read();
  assert.deepEqual(
    failed.mine.tasks.map((x) => x.id),
    ["42"],
  );
  // Later, the child must not look like a new task.
  assert.deepEqual(failed.mine.taskLists, {});
  assert.ok(failed.mine.errors.asana);
  assert.ok(failed.project.errors.asana);
  assert.doesNotMatch(JSON.stringify(failed), /private/);
  down = false;
  t.mock.timers.tick(15_000);
  await read();
  await arrived();
  const healthy = await read();
  assert.deepEqual(
    healthy.mine.tasks.map((x) => x.id),
    ["42"],
  );
  assert.equal(healthy.mine.errors.asana, undefined);
  assert.equal(healthy.project.errors.asana, undefined);
});

test("counts the open subtasks of an Asana task, without headings and Meta work", async () => {
  const subtask = (gid: string, completed = false) => ({
    gid,
    name: "Subtask " + gid,
    completed,
    is_rendered_as_separator: false,
  });
  const heading = (gid: string, name: string) => ({
    ...subtask(gid),
    name,
    is_rendered_as_separator: true,
  });
  const { readSources } = linkedSources(async (command, args) => {
    if (args[0] !== "tasks") return fixture(command, args);
    // Asana returns only the fields that a command names.
    const subtasks = args.at(-1)?.includes("subtasks.completed")
      ? [
          subtask("60"),
          subtask("61", true),
          heading("62", "Meta:"),
          subtask("63"),
          heading("64", "Later"),
          subtask("65"),
        ]
      : undefined;
    return {
      data: [
        { ...task, subtasks },
        { ...task, gid: "43", subtasks: [] },
        { ...task, gid: "44" },
      ],
    };
  });
  const { tasks } = await readSources();
  assert.deepEqual(
    tasks.map((x) => x.openSubtasks),
    [2, 0, undefined],
  );
});

test("reads what blocks an Asana task once per refresh, and says what it could not read", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const more: Record<string, object> = {
    "50": { name: "Outside", completed: false },
    "51": { name: "SILO private", completed: false },
  };
  let reads: string[] = [];
  const { arrived, readSources } = linkedSources(async (command, args) => {
    if (args[0] !== "tasks") return fixture(command, args);
    if (args[0] === "tasks" && args[1] === "get") {
      const gid = args[args.indexOf("--task") + 1]!;
      reads.push(gid);
      if (!more[gid])
        throw Object.assign(Error("private"), {
          stderr: "Asana API returned HTTP 403",
        });
      const permalink_url = "https://app.asana.com/0/1/" + gid;
      return { data: { ...task, gid, permalink_url, ...more[gid] } };
    }
    const refs = (...ids: string[]) => ids.map((gid) => ({ gid }));
    return {
      data: [
        { ...task, dependencies: refs("43", "50", "51", "52"), dependents: [] },
        {
          ...task,
          gid: "43",
          dependencies: refs("50"),
          dependents: refs("42"),
        },
        { ...task, gid: "44" },
      ],
    };
  });
  const data = await readSources();
  const relations = (id: string) =>
    data.tasks.find((x) => x.id === id)?.relations;
  assert.deepEqual(reads.sort(), ["50", "51", "52"]);
  assert.deepEqual(
    relations("42")?.blockedBy.tasks.map((x) => [x.id, x.title, x.completed]),
    [
      ["43", "Search", false],
      ["50", "Outside", false],
      ["51", "Sensitive task · Title withheld", false],
    ],
  );
  assert.equal(relations("42")?.blockedBy.unchecked, 1);
  assert.deepEqual(
    relations("43")?.blocking.tasks.map((x) => x.id),
    ["42"],
  );
  // Asana did not say, which is not the same as nothing.
  assert.equal(relations("44"), undefined);
  assert.equal(data.errors.asana, undefined);
  assert.doesNotMatch(JSON.stringify(data), /private/);

  // A refusal is final until the next refresh, which sees what was completed.
  more["50"] = { name: "Outside", completed: true };
  reads = [];
  t.mock.timers.tick(299_000);
  await readSources();
  assert.deepEqual(reads, []);
  t.mock.timers.tick(1_000);
  await readSources();
  await arrived();
  const next = await readSources();
  assert.equal(
    next.tasks.find((x) => x.id === "43")?.relations?.blockedBy.tasks[0]
      ?.completed,
    true,
  );
});

test("reads a blocking Asana task again soon after a failure", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  let down = true;
  const { readSources } = linkedSources(async (command, args) => {
    if (args[0] !== "tasks") return fixture(command, args);
    if (args[1] !== "get")
      return {
        data: [{ ...task, dependencies: [{ gid: "50" }], dependents: [] }],
      };
    if (down) throw Error("private");
    return { data: { ...task, gid: "50", completed: true } };
  });
  const blockedBy = async () =>
    (await readSources()).tasks[0]?.relations?.blockedBy;
  assert.deepEqual(await blockedBy(), { tasks: [], unchecked: 1 });
  down = false;
  t.mock.timers.tick(15_000);
  const healthy = await again(blockedBy);
  assert.equal(healthy?.unchecked, 0);
  assert.equal(healthy?.tasks[0]?.completed, true);
});

test("linked Asana tasks share one read of what blocks them, and retry a failed one", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  let down = true;
  let reads = 0;
  const { readSources } = linkedSources(async (command, args) => {
    if (args[0] !== "tasks" || args[1] !== "get") return fixture(command, args);
    const gid = args[args.indexOf("--task") + 1]!;
    const row = { ...task, gid, workspace: { gid: "1" } };
    if (gid !== "90")
      return {
        data: { ...row, dependencies: [{ gid: "90" }], dependents: [] },
      };
    reads++;
    if (down) throw Error("private");
    return { data: { ...row, completed: true } };
  });
  const unchecked = async () =>
    (await readSources(["81", "82"])).tasks
      .filter((x) => x.linkedOnly)
      .map((x) => x.relations?.blockedBy.unchecked);
  assert.deepEqual(await unchecked(), [1, 1]);
  assert.equal(reads, 1);
  down = false;
  t.mock.timers.tick(15_000);
  assert.deepEqual(await again(unchecked), [0, 0]);
  assert.equal(reads, 2);
});

test("the overview and the page of a project share one read of a linked Asana task", async () => {
  const link = (repository: string) =>
    `https://github.com/example/${repository}/pull/5`;
  let reads = 0;
  const { gate, readSources, readProjectSources } = sourcesOf(
    async (command, args) => {
      if (args[0] === "projects")
        return { data: { ...project, workspace: { gid: "1" } } };
      if (args[0] !== "tasks") return fixture(command, args);
      if (args[1] !== "get") return { data: [] };
      if (args.includes("81")) reads++;
      const notes = ["app", "web"].map(link).join(" ");
      return { data: { ...task, gid: "81", workspace: { gid: "1" }, notes } };
    },
  );
  const projects = [
    { tasks: android, repository: "example/app" },
    { tasks: parentTask, repository: "example/web" },
  ].map((home, i) =>
    withServices({
      ...{ ...home, name: "App", sourceId: "/app" + i },
      ...{ workspaceId: "/app" + i, workspaceName: "Main" },
    }),
  );
  gate.follow(projects);
  const { tasks } = await readSources(["81"], undefined, projects);
  assert.deepEqual(tasks[0]?.prUrls, ["app", "web"].map(link));
  // Each project still has only the pull requests of its repository.
  const page = await readProjectSources(android, "example/app", ["81"]);
  assert.deepEqual(page.tasks[0]?.prUrls, [link("app")]);
  assert.equal(reads, 1);
});

test("a linked Asana task that was withheld is read again soon", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  let name = "SILO private";
  const { readSources } = linkedSources(async (command, args) => {
    if (args[0] !== "tasks" || args[1] !== "get") return fixture(command, args);
    return { data: { ...task, gid: "81", name, workspace: { gid: "1" } } };
  });
  const linked = async () => (await readSources(["81"])).tasks[1]?.title;
  assert.equal(await linked(), undefined);
  name = "Open";
  t.mock.timers.tick(15_000);
  assert.equal(await again(linked), "Open");
});

test("a related task that cannot be read does not reload the list or the other related tasks", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const refs = Array.from({ length: 40 }, (_, i) => ({ gid: String(100 + i) }));
  let reads: string[] = [];
  const { readSources } = linkedSources(async (command, args) => {
    if (args[0] !== "tasks") return fixture(command, args);
    if (args[1] !== "get") {
      reads.push("list");
      return { data: [{ ...task, dependencies: refs, dependents: [] }] };
    }
    const gid = args[args.indexOf("--task") + 1]!;
    reads.push(gid);
    if (gid === "100") throw Error("private");
    return { data: { ...task, gid, completed: false } };
  });
  const unchecked = async () =>
    (await readSources()).tasks[0]?.relations?.blockedBy.unchecked;
  assert.equal(await unchecked(), 1);
  assert.equal(reads.length, 41);
  reads = [];
  t.mock.timers.tick(15_000);
  assert.equal(await unchecked(), 1);
  assert.deepEqual(reads, ["100"]);
});

test("reads at most 64 related tasks, first the ones that block an open task", async () => {
  const refs = (from: number, length: number) =>
    Array.from({ length }, (_, i) => ({ gid: String(from + i) }));
  const reads: string[] = [];
  const { readSources } = linkedSources(async (command, args) => {
    if (args[0] !== "tasks") return fixture(command, args);
    if (args[1] !== "get")
      return {
        data: [
          { ...task, dependencies: [], dependents: refs(100, 70) },
          { ...task, gid: "43", dependencies: refs(300, 2), dependents: [] },
        ],
      };
    const gid = args[args.indexOf("--task") + 1]!;
    reads.push(gid);
    return { data: { ...task, gid, completed: true } };
  });
  const { tasks } = await readSources();
  assert.equal(reads.length, 64);
  assert.equal(tasks[1]?.relations?.blockedBy.unchecked, 0);
  assert.equal(tasks[0]?.relations?.blocking.unchecked, 8);
});

test("what a linked Asana task relates to is read several at a time", async () => {
  const dependents = Array.from({ length: 24 }, (_, i) => ({
    gid: String(100 + i),
  }));
  let now = 0;
  let most = 0;
  const { readSources } = linkedSources(async (command, args) => {
    if (args[0] !== "tasks" || args[1] !== "get") return fixture(command, args);
    const gid = args[args.indexOf("--task") + 1]!;
    const row = { ...task, gid, workspace: { gid: "1" }, completed: false };
    if (gid === "81") return { data: { ...row, dependencies: [], dependents } };
    most = Math.max(most, ++now);
    await new Promise((resolve) => setImmediate(resolve));
    now--;
    return { data: row };
  });
  const { tasks } = await readSources(["81"]);
  const linked = tasks.find((x) => x.id === "81");
  assert.equal(linked?.relations?.blocking.tasks.length, 24);
  assert.equal(most, 8);
});

test("a project's tasks say what blocks them", async () => {
  const { readProjectSources } = sourcesOf(async (command, args) => {
    if (args[0] === "projects")
      return { data: { ...project, workspace: { gid: "1" } } };
    if (args[0] !== "tasks") return fixture(command, args);
    if (args[1] === "get")
      return { data: { ...task, gid: "50", completed: false } };
    return {
      data: [{ ...task, dependencies: [{ gid: "50" }], dependents: [] }],
    };
  });
  const { tasks } = await readProjectSources(android, "example/app");
  assert.deepEqual(
    tasks[0]?.relations?.blockedBy.tasks.map((x) => x.id),
    ["50"],
  );
});

test("drops a task's link to a pull request that is no longer open", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const link = (number: number) =>
    "https://github.com/example/app/pull/" + number;
  const states: Record<string, string> = {
    11: "MERGED",
    12: "CLOSED",
    13: "OPEN",
  };
  const row = { ...task, notes: [5, 11, 12, 13, 14].map(link).join(" ") };
  const reads: number[][] = [];
  const { readSources, readProjectSources } = linkedSources(
    async (command, args) => {
      const query = args.find((arg) => arg.startsWith("query=")) ?? "";
      const numbers = [
        ...query.matchAll(/(p\d+): pullRequest\(number: (\d+)/g),
      ];
      if (numbers.length && !query.includes("isMergeQueueEnabled")) {
        reads.push(numbers.map(([, , number]) => Number(number)));
        const rows = numbers.map(([, name, number]) => [
          name,
          states[number!]
            ? {
                number: Number(number),
                title: "Topic",
                url: link(Number(number)),
                state: states[number!],
                isCrossRepository: false,
              }
            : null,
        ]);
        return { data: { repository: Object.fromEntries(rows) } };
      }
      if (args[0] === "projects")
        return { data: { ...project, workspace: { gid: "1" } } };
      return args[0] === "tasks" ? { data: [row] } : fixture(command, args);
    },
  );
  // 5 is in the list. 13 is open, and 14 could be.
  const left = [5, 13, 14].map(link);
  assert.deepEqual((await readSources()).tasks[0]?.prUrls, left);
  // One call for all of them.
  assert.deepEqual(reads, [[11, 12, 13, 14]]);
  const { tasks } = await readProjectSources(android, "example/app");
  assert.deepEqual(tasks[0]?.prUrls, left);
  t.mock.timers.tick(15_000);
  await readSources();
  assert.equal(reads.length, 1);
});

test("says when a linked pull request could not be read and none is known to be open", async () => {
  const link = (number: number) =>
    "https://github.com/example/app/pull/" + number;
  const unchecked = async (...numbers: number[]) => {
    const row = { ...task, notes: numbers.map(link).join(" ") };
    const { readSources } = linkedSources(async (command, args) => {
      const query = args.find((arg) => arg.startsWith("query=")) ?? "";
      const asked = [...query.matchAll(/(p\d+): pullRequest\(number: (\d+)/g)];
      if (asked.length && !query.includes("isMergeQueueEnabled")) {
        const rows = asked.map(([, name, number]) => [
          name,
          // GitHub does not give 14.
          number === "14"
            ? null
            : {
                number: Number(number),
                title: "Topic",
                url: link(Number(number)),
                state: number === "13" ? "OPEN" : "CLOSED",
                isCrossRepository: false,
              },
        ]);
        return { data: { repository: Object.fromEntries(rows) } };
      }
      return args[0] === "tasks" ? { data: [row] } : fixture(command, args);
    });
    return !!(await readSources()).tasks[0]?.prsUnchecked;
  };
  assert.equal(await unchecked(14), true);
  assert.equal(await unchecked(12, 14), true);
  assert.equal(await unchecked(12), false);
  assert.equal(await unchecked(13), false);
  // 5 is in the list, so the task has started anyway.
  assert.equal(await unchecked(5, 14), false);
  assert.equal(await unchecked(13, 14), false);
});

test("A branch gives the open pull requests of its repository, not those of forks", async () => {
  const url = "https://github.com/team/mobile/pull/";
  const calls: string[][] = [];
  const { readBranchPRs } = sourcesOf(async (_, args) => {
    calls.push(args);
    return githubAnswer(args, {
      pulls: [
        { number: 8, url: url + 8, isCrossRepository: false },
        { number: 9, url: url + 9, isCrossRepository: true },
      ].map((pull) => ({ ...pull, headRefName: "fix/search" })),
    });
  });
  assert.deepEqual(await readBranchPRs("team/mobile", "fix/search"), [url + 8]);
  await readBranchPRs("team/mobile", "fix/search");
  assert.equal(calls.length, 1);
  assert.equal(repositoryOf(calls[0]), "team/mobile");
  assert.match(queryOf(calls[0]), /headRefName: "fix\/search", states: OPEN/);
});

test("reads which commits and branches GitHub has, in batches", async () => {
  const row = {
    ...{ number: 5, title: "Search", state: "MERGED" },
    url: "https://github.com/example/app/pull/5",
    headRefOid: "a".repeat(40),
    isCrossRepository: false,
  };
  const heads = Array.from({ length: 30 }, (_, i) =>
    i.toString(16).padStart(40, "0"),
  );
  // Git allows quotes in a branch name.
  const branches = ['say-"hi"', "gone"];
  const queries: string[] = [];
  let answers = true;
  const { readPublished } = sourcesOf(async (command, args) => {
    assert.equal(command, "gh");
    assert.ok(args.includes("owner=example") && args.includes("name=app"));
    const query = args.at(-1)!;
    queries.push(query);
    if (!answers) return { data: { repository: null } };
    const repository: Record<string, unknown> = {};
    for (const [, key] of query.matchAll(/(h\d+): object/g))
      repository[key] = query.includes(heads[29])
        ? { associatedPullRequests: { nodes: [row] } }
        : null;
    if (query.includes("b0:"))
      Object.assign(repository, {
        b0: { target: { oid: "e".repeat(40) } },
        p0: { nodes: [{ ...row, state: "OPEN" }] },
        b1: null,
        p1: { nodes: [] },
      });
    return { data: { repository } };
  });
  const found = await readPublished("example/app", {
    heads,
    branches,
    pushes: [],
  });
  assert.equal(queries.length, 3);
  assert.ok(queries[2].includes('qualifiedName: "refs/heads/say-\\"hi\\""'));
  assert.deepEqual(found.heads.get(heads[0]), []);
  assert.deepEqual(found.heads.get(heads[29]), [row]);
  assert.deepEqual(found.branches.get(branches[0]), [
    { ...row, state: "OPEN" },
  ]);
  assert.deepEqual(found.branches.get("gone"), []);
  answers = false;
  await assert.rejects(
    readPublished("example/app", { heads, branches: [], pushes: [] }),
  );
});

const pullRows = (numbers: number[]) =>
  numbers.map((number) => ({
    ...pr,
    number,
    url: "https://github.com/example/app/pull/" + number,
  }));

test("still sees asked changes after the reviewer only commented", async () => {
  const { readProjectSources } = sourcesOf(async (command, args) => {
    if (args[0] === "projects") return { data: project };
    if (command !== "gh") return fixture(command, args);
    const [first, second] = pullRows([5, 6]).map((row) => ({
      ...row,
      reviewDecision: "",
      latestReviews: [{ state: "COMMENTED" }],
    }));
    const latestOpinionatedReviews = [{ state: "CHANGES_REQUESTED" }];
    return onGitHub(args, {
      pulls: [{ ...first, latestOpinionatedReviews }, second],
    });
  });
  const { prs } = await readProjectSources(android, "example/app");
  assert.deepEqual(
    [5, 6].map((n) => prs.find((p) => p.number === n)?.review),
    ["changes", "unknown"],
  );
});

// Review threads, more than one page of them when `open` is over 100.
const threads = (open: number, resolved: number) => [
  ...Array<boolean>(open).fill(false),
  ...Array<boolean>(resolved).fill(true),
];

test("counts the unresolved comments of all pull requests with one call for each page", async () => {
  const queries: string[] = [];
  const { readProjectSources } = sourcesOf(async (command, args) => {
    if (args[0] === "projects") return { data: project };
    if (command !== "gh") return fixture(command, args);
    if (args[1] === "graphql") queries.push(args.at(-1)!);
    const [five, six, seven] = pullRows([5, 6, 7]);
    return onGitHub(args, {
      pulls: [
        { ...five, threads: threads(103, 2) },
        { ...six, threads: threads(0, 1) },
        seven,
      ],
    });
  });
  const load = () => readProjectSources(android, "example/app");
  const [{ prs }] = await Promise.all([load(), load()]);
  assert.deepEqual(
    prs.map((p) => [p.number, p.unresolved]),
    [
      [5, 103],
      [6, 0],
      [7, 0],
    ],
  );
  assert.equal(queries.length, 2);
  assert.match(queries[1], /number: 5\).*after: "100"/);
  assert.doesNotMatch(queries[1], /number: [67]/);
});

test("a count that is not complete is absent, and the pull request stays", async () => {
  for (const second of ["fails", "has no cursor"]) {
    const { readProjectSources } = sourcesOf(async (command, args) => {
      if (args[0] === "projects") return { data: project };
      if (command !== "gh") return fixture(command, args);
      if (questionOf(args) === "PullPages") throw Error("private");
      const answer = onGitHub(args, {
        pulls: [{ ...pullRows([5])[0], threads: threads(101, 0) }],
      });
      return second === "fails"
        ? answer
        : JSON.parse(
            JSON.stringify(answer).replaceAll(
              '"endCursor":"100"',
              '"endCursor":null',
            ),
          );
    });
    const { prs, errors } = await readProjectSources(android, "example/app");
    assert.deepEqual(errors, {}, second);
    assert.equal(prs[0].number, 5);
    assert.equal(prs[0].unresolved, undefined);
    assert.equal(prs[0].ci, "failed");
  }
});

test("a pull request read alone counts its own comments", async () => {
  const { readOpenPR } = sourcesOf(async (_, args) =>
    onGitHub(args, { pulls: [{ ...pr, threads: threads(1, 1) }] }),
  );
  assert.equal((await readOpenPR("example/app", 5))?.unresolved, 1);
});

test("a pull request read alone has the latest commit of its base branch", async () => {
  const oid = "e".repeat(40);
  const baseRef = {
    ...{ name: "main", target: { oid } },
    associatedPullRequests: { nodes: [] },
  };
  const { readOpenPR } = sourcesOf(async (_, args) =>
    onGitHub(args, { pulls: [{ ...pr, baseRef }] }),
  );
  const found = await readOpenPR("example/app", 5);
  assert.deepEqual([found?.baseRefOid, found?.intoDefault], [oid, true]);
});

test("reads the account that posts and who can read the repository", async () => {
  let visibility = "INTERNAL";
  const { readCommenter } = sourcesOf(async (command, args) => {
    assert.deepEqual([command, ...args.slice(0, 2)], ["gh", "api", "graphql"]);
    assert.ok(args.includes("owner=example") && args.includes("name=app"));
    return {
      data: { viewer: { login: "sample-owner" }, repository: { visibility } },
    };
  });
  assert.deepEqual(await readCommenter("example/app"), {
    account: "sample-owner",
    audience: "internal",
  });
  // An audience that the form cannot explain is a failure.
  visibility = "OTHER";
  await assert.rejects(readCommenter("example/app"));
});

test("The state of a task is read again when a decision needs it", async () => {
  const states: Record<string, string> = { "12": "OPEN" };
  let completed = false;
  let reads = 0;
  const { readTaskState } = sourcesOf(async (command, args) => {
    reads++;
    if (command === "asana-cli")
      // Its title is withheld, but not its state.
      return { data: { ...task, name: "SILO private", completed } };
    const issues = askedIssues(args).flatMap((row) => {
      const state = states[row.number];
      return state ? [{ ...row, title: "Sync", state }] : [];
    });
    return githubAnswer(args, { issues });
  });
  assert.equal(await readTaskState("example/app#404"), undefined);
  for (const id of ["example/app#12", "42"])
    assert.equal((await readTaskState(id))?.state, "open");
  states["12"] = "CLOSED";
  completed = true;
  const before = reads;
  for (const id of ["example/app#12", "42"]) {
    assert.equal((await readTaskState(id))?.state, "open");
    assert.equal((await readTaskState(id, true))?.state, "complete");
  }
  assert.equal(reads, before + 2);
  // The state and the title come from the same read.
  assert.equal((await readTaskState("example/app#12"))?.title, "Sync");
  assert.equal(
    (await readTaskState("42"))?.title,
    "Sensitive task · Title withheld",
  );
  assert.equal(reads, before + 2);
});

test("The overview knows what the page of an Asana project lists, without a request", async () => {
  const theirs = {
    ...{ ...task, gid: "43", name: "Someone else's", assignee: { gid: "8" } },
  };
  const link = (id: string) =>
    `Asana: https://app.asana.com/1/2/project/1/task/${id}`;
  const pull = (number: number, body: string, headRefName: string) => ({
    ...{ ...pr, number, body, headRefName, viewerDidAuthor: false },
    url: `https://github.com/example/app/pull/${number}`,
  });
  let asked = 0;
  const sources = sourcesOf(async (command, args) => {
    asked++;
    if (command === "asana-cli" && args.includes("tasks"))
      return { data: [task, theirs] };
    if (command !== "gh") return fixture(command, args);
    return onGitHub(args, {
      pulls: [
        pull(5, link("43"), "theirs"),
        pull(6, "", "of-an-agent"),
        pull(7, link("44"), "of-another-project"),
      ],
    });
  });
  const repository = "example/app";
  const hints = { prNumbers: [], branches: ["of-an-agent"] };
  await sources.readSources([], undefined, [{ tasks: android, repository }]);
  const before = asked;
  const known = sources.lastListed(android, repository, [], hints);
  assert.equal(asked, before);
  const page = await sources.readProjectSources(android, repository, [], hints);
  const ids = (data: Pick<Snapshot, "prs" | "tasks">) => [
    data.tasks.map((t) => t.id),
    data.prs.map((p) => p.number),
  ];
  assert.deepEqual(ids(known), [
    ["42", "43"],
    [5, 6],
  ]);
  assert.deepEqual(ids(known), ids(page));
  // A task that only an agent has here.
  const linked = [{ id: "44", title: "Elsewhere", url: "" }];
  const more = sources.lastListed(android, repository, linked, hints);
  assert.deepEqual(ids(more)[1], [5, 6, 7]);
  assert.equal(more.tasks[2].linkedOnly, true);
  // GitHub still lists a pull request some seconds after its merge.
  sources.settleMerge(known.prs[0].url, []);
  await sources.readSources([], undefined, [{ tasks: android, repository }]);
  assert.deepEqual(
    ids(sources.lastListed(android, repository, [], hints))[1],
    [6],
  );
  // Nothing was read of another project yet.
  const none = sources.lastListed(parentTask, "example/new", []);
  assert.deepEqual(none, { tasks: [], prs: [], unread: true });
  // One of its lists is there, also for a name that is written in another way.
  const half = sources.lastListed(parentTask, "Example/App", [], hints);
  assert.deepEqual([ids(half)[1], half.unread], [[6], true]);
  assert.equal(known.unread, false);
});
