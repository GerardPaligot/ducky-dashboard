import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { type Ask, firstRequests } from "../services/paseo/timeline.ts";
import { connect as connectAll, requestLinks } from "./connections.ts";
import { agentPR, workspaceLinks, taskPRs } from "../shared/links.ts";
import { type Agent } from "../shared/schema/agents.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";

const askOf =
  (db: DatabaseSync): Ask =>
  async (sql, values) =>
    db.prepare(sql).all(...values) as Awaited<ReturnType<Ask>>;

// Ducky started none of the agents, unless a test says it.
const connect = (
  data: Snapshot,
  refs: Parameters<typeof connectAll>[1],
  started: ReadonlySet<string | null> = new Set(),
) => connectAll(data, refs, started);

const agent: Agent = {
  orchestrator: "paseo",
  canStop: true,
  canOpen: false,
  id: "a",
  workspace: { id: "w", name: "Android" },
  title: "Fix",
  provider: "codex",
  updatedAt: "",
  status: "idle",
  branch: "fix",
  branchRepository: "Org/Repo",
};
const data: Snapshot = {
  agents: [agent],
  tasks: [
    {
      id: "1",
      title: "Fix it",
      url: "",
      projects: [{ id: "a", name: "Android" }],
      prUrls: ["https://github.com/org/repo/pull/2"],
    },
  ],
  prs: [
    {
      number: 1,
      title: "Change",
      branch: "fix",
      url: "https://github.com/org/repo/pull/1",
      taskIds: ["1"],
      ci: "passed",
      review: "approved",
      isCrossRepository: false,
    },
    {
      number: 2,
      title: "Second",
      branch: "second",
      url: "https://github.com/org/repo/pull/2",
      ci: "passed",
      review: "approved",
    },
  ],
  errors: {},
};

test("Every agent on a branch links to its PR and tasks, and identifies the workspace's project", () => {
  const agents = connect(
    { ...data, agents: [agent, { ...agent, id: "b", taskId: "1" }] },
    new Map(),
  );
  assert.deepEqual(agents[0].taskLinks, [{ taskId: "1", via: "branch" }]);
  assert.deepEqual(agents[1].taskLinks, [{ taskId: "1", via: "agent" }]);
  for (const a of agents) {
    assert.equal(a.prNumber, 1);
    assert.deepEqual(a.branchPRs, [data.prs[0].url]);
  }
  assert.deepEqual(
    taskPRs("1", data).map((p) => p.number),
    [1, 2],
  );
  assert.deepEqual(workspaceLinks({ ...data, agents })[0].projects, [
    { id: "a", name: "Android", via: "task" },
  ]);
  assert.equal(workspaceLinks(data)[0].projects[0].via, "name");
  assert.equal(
    workspaceLinks({
      ...data,
      tasks: [
        ...data.tasks,
        { ...data.tasks[0], id: "2", projects: [{ id: "b", name: "Android" }] },
      ],
    })[0].projects.length,
    0,
  );
});
test("The name that Ducky gave to an agent suggests no task", () => {
  // Also one that the owner opened in a worktree of Ducky, which gives it a launch ID.
  const mine = { ...agent, title: "Fix it", launchId: "launch" };
  const link = (started: string[]) =>
    connect(
      { ...data, prs: [], agents: [mine] },
      new Map(),
      new Set(started),
    )[0].taskLinks;
  assert.deepEqual(link([]), [{ taskId: "1", via: "name" }]);
  assert.deepEqual(link([agent.id]), []);
});

test("A fork, another repository and an unknown repository cannot claim an agent's branch", () => {
  const link = (more: Partial<Agent>, isCrossRepository = false) => {
    const prs = [{ ...data.prs[0], isCrossRepository }];
    const agents = [{ ...agent, ...more }];
    const [linked] = connect({ ...data, agents, prs }, new Map());
    return [linked.prNumber, linked.branchPRs?.length, linked.taskLinks];
  };
  const none = [undefined, undefined, []];
  assert.deepEqual(link({}), [1, 1, [{ taskId: "1", via: "branch" }]]);
  assert.deepEqual(link({}, true), none);
  assert.deepEqual(link({ branchRepository: "org/else" }), none);
  assert.deepEqual(link({ branchRepository: undefined }), none);
});

test("An agent keeps its own task and gains those of its named PR, then of its branch", () => {
  const prs = [data.prs[0], { ...data.prs[1], taskIds: ["2", "1"] }];
  const tasks = ["1", "2", "3"].map((id) => ({ id, title: id, url: "" }));
  const link = (more: Partial<Agent>, prUrl?: string) =>
    connect(
      { ...data, prs, tasks, agents: [{ ...agent, ...more }] },
      new Map(prUrl ? [[agent.id, { prUrl }]] : []),
    )[0];
  const own = link({ taskId: "3" });
  assert.deepEqual(own.taskLinks, [
    { taskId: "3", via: "agent" },
    { taskId: "1", via: "branch" },
  ]);
  assert.deepEqual([own.taskId, own.prNumber, own.prVia], ["3", 1, "branch"]);
  const named = link({ taskId: "3", prNumber: 2, prRepository: "org/repo" });
  assert.deepEqual(named.taskLinks, [
    { taskId: "3", via: "agent" },
    { taskId: "2", via: "title" },
    { taskId: "1", via: "title" },
  ]);
  assert.deepEqual([named.prNumber, named.branchPRs], [2, [prs[0].url]]);
  const asked = link({}, prs[1].url);
  assert.deepEqual([asked.prNumber, asked.prVia], [2, "request"]);
  assert.deepEqual(asked.branchPRs, [prs[0].url]);
  // A PR that is not open does not hide the one of the branch.
  assert.equal(link({ prNumber: 99 }).prNumber, 1);
  assert.equal(link({ prNumber: 99, branch: "other" }).prNumber, 99);
});

test("An agent links to every PR of its branch", () => {
  const prs = data.prs.map((p) => ({
    ...p,
    branch: "fix",
    isCrossRepository: false,
  }));
  const [linked] = connect({ ...data, prs }, new Map());
  assert.equal(linked.prNumber, 1);
  assert.deepEqual(
    linked.branchPRs,
    prs.map((p) => p.url),
  );
});

test("Paseo request lookup keeps only an unambiguous initial reference from eligible agents", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`CREATE TABLE timeline_scopes(id INTEGER,agent_id TEXT,subagent_id TEXT);
 CREATE TABLE timeline_rows(scope_id INTEGER,seq_start INTEGER,item_type TEXT,retired_by INTEGER,row TEXT);
 INSERT INTO timeline_scopes VALUES (1,'a',NULL),(2,'b',NULL),(3,'c',NULL);`);
    const insert = db.prepare(
      "INSERT INTO timeline_rows VALUES (?,?,'user_message',NULL,?)",
    );
    const url = "https://app.asana.com/1/9/task/";
    for (const [scope, seq, text] of [
      [1, 1, "private\nAsana task: " + url + "1"],
      [1, 2, url + "2"],
      [2, 1, url + "2 " + url + "3"],
      [3, 1, url + "4"],
    ])
      insert.run(scope, seq, JSON.stringify({ item: { text } }));
    const refs = await requestLinks(
      (ids) => firstRequests(askOf(db), ids),
      [agent, { ...agent, id: "b" }, { ...agent, id: "c", branch: undefined }],
      () => true,
    );
    assert.deepEqual([...refs], [["a", { taskId: "1" }]]);
    assert.deepEqual(connect(data, refs)[0].taskLinks, [
      { taskId: "1", via: "request" },
    ]);
  } finally {
    db.close();
  }
});

test("Only a unique title can suggest a task, and only this repository's PR URL can suggest a PR", () => {
  const a = { ...agent, title: " fix   IT " };
  assert.deepEqual(
    connect({ ...data, agents: [a], prs: [] }, new Map())[0].taskLinks,
    [{ taskId: "1", via: "name" }],
  );
  // A name that matches does not hide the branch.
  const named = { ...data.tasks[0], id: "2", prUrls: [] };
  const tasks = [{ ...data.tasks[0], title: "Other" }, named];
  const [both] = connect({ ...data, agents: [a], tasks }, new Map());
  assert.deepEqual(both.taskLinks, [
    { taskId: "1", via: "branch" },
    { taskId: "2", via: "name" },
  ]);
  assert.equal(both.prNumber, 1);
  const duplicate = {
    ...data,
    agents: [a],
    tasks: [...data.tasks, { ...data.tasks[0], id: "2" }],
    prs: [],
  };
  assert.deepEqual(connect(duplicate, new Map())[0].taskLinks, []);
  // The PR of another repository links nothing, so only the branch remains.
  assert.deepEqual(
    connect(
      data,
      new Map([[agent.id, { prUrl: "https://github.com/else/repo/pull/1" }]]),
    )[0].taskLinks,
    [{ taskId: "1", via: "branch" }],
  );
  assert.deepEqual(
    connect(data, new Map([[agent.id, { prUrl: data.prs[0].url }]]))[0]
      .taskLinks,
    [{ taskId: "1", via: "request" }],
  );
});

test("A PR on the first line survives a related Asana link in a later sentence", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`CREATE TABLE timeline_scopes(id INTEGER,agent_id TEXT,subagent_id TEXT);
 CREATE TABLE timeline_rows(scope_id INTEGER,seq_start INTEGER,item_type TEXT,retired_by INTEGER,row TEXT);
 INSERT INTO timeline_scopes VALUES (1,'a',NULL);`);
    const prUrl = "https://github.com/org/repo/pull/1";
    db.prepare(
      "INSERT INTO timeline_rows VALUES (1,1,'user_message',NULL,?)",
    ).run(
      JSON.stringify({
        item: {
          text: prUrl + "\nThe design is at https://app.asana.com/1/9/task/4",
        },
      }),
    );
    assert.deepEqual(
      [
        ...(await requestLinks(
          (ids) => firstRequests(askOf(db), ids),
          [agent],
          () => true,
        )),
      ],
      [["a", { prUrl }]],
    );
  } finally {
    db.close();
  }
});

test("An issue on the first line, or on its own labelled line, links the agent", async () => {
  const issue = "https://github.com/Org/Repo/issues/";
  const pr = "https://github.com/org/repo/pull/1";
  const asana = "https://app.asana.com/1/9/task/4";
  const seven = { taskId: "org/repo#7" };
  for (const [text, reference] of [
    [`Fix ${issue}7#issuecomment-1 please`, seven],
    [`Fix this\nTask: ${issue}7`, seven],
    [`Fix this\n- Issue: ${issue}7`, seven],
    [`Fix this\nas in ${issue}7`, undefined],
    [`${issue}7 or ${issue}8`, undefined],
    [`Review ${pr} for ${issue}7`, { prUrl: pr }],
    [`${pr}\nIssue: ${issue}7`, { prUrl: pr }],
    // Mentioning an issue does not make an Asana request ambiguous.
    [`${asana}\nRelated to ${issue}7`, { taskId: "4" }],
    // The issue of a library is not a task, so the request keeps its PR.
    ["Avoid https://github.com/else/library/issues/3", undefined],
    [`https://github.com/else/library/issues/3 broke ${pr}`, { prUrl: pr }],
  ] as const) {
    const db = new DatabaseSync(":memory:");
    db.exec(`CREATE TABLE timeline_scopes(id INTEGER,agent_id TEXT,subagent_id TEXT);
 CREATE TABLE timeline_rows(scope_id INTEGER,seq_start INTEGER,item_type TEXT,retired_by INTEGER,row TEXT);
 INSERT INTO timeline_scopes VALUES (1,'a',NULL);`);
    db.prepare(
      "INSERT INTO timeline_rows VALUES (1,1,'user_message',NULL,?)",
    ).run(JSON.stringify({ item: { text } }));
    const refs = await requestLinks(
      (ids) => firstRequests(askOf(db), ids),
      [agent],
      (id) => !id.startsWith("else/"),
    );
    assert.deepEqual(refs.get("a"), reference, text);
    db.close();
  }
});

test("An agent never links to a PR of another repository", () => {
  const source = (repository: string) => ({
    id: "/work",
    name: "Work",
    orchestrators: ["paseo" as const],
    repository,
    workspaceCount: 1,
    workspaces: [{ id: "w", name: "Android" }],
  });
  for (const from of [agent, { ...agent, branch: "other", prNumber: 1 }]) {
    const link = (repository: string) => {
      const agents = [{ ...from, branchRepository: repository }];
      const [linked] = connect(
        { ...data, agents, sources: [source(repository)] },
        new Map(),
      );
      return [linked.taskLinks?.length, agentPR(linked, data.prs)?.number];
    };
    assert.deepEqual(link("Org/Repo"), [1, 1]);
    assert.deepEqual(link("org/else"), [0, undefined]);
  }
});
