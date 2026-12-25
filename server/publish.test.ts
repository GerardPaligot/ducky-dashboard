import { checkout } from "./fixture.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { request as call } from "node:http";
import { join } from "node:path";
import { publicationState, publishPrompt } from "../shared/publish.ts";
import { type Agent } from "../shared/schema/agents.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { queue } from "../browser/lib/work.ts";
import { fixture, serve, type Fixture } from "./worktrees.fixture.ts";

type Server = Awaited<ReturnType<typeof serve>>;

// The worktree has one commit that is not on GitHub, by an agent of task 42.
function authored(followed?: string) {
  const f = fixture(followed);
  f.paseo.agents.push(f.paseoAgent("author", { labels: { asana: "42" } }));
  return f;
}

const update = (f: Fixture, id: string, change: object) =>
  Object.assign(
    f.paseo.agents.find((a) => "id" in a && a.id === id)!,
    change,
  );

const write = (f: Fixture, name = "new.txt", tree = f.tree) =>
  writeFileSync(join(tree, name), "new");

// What `git push` leaves behind.
function push(f: Fixture) {
  f.git(f.tree, "update-ref", "refs/remotes/origin/topic", "HEAD");
  f.github.commits.add(f.git(f.tree, "rev-parse", "HEAD"));
}

const pull = { number: 13, isCrossRepository: false, branch: "topic" };

const snapshot = (s: Server): Promise<Snapshot> => s.get("snapshot");

const read = async (s: Server, id: string) =>
  (await snapshot(s)).agents.find((a) => a.id === id)!;

const offered = async (s: Server) =>
  (await snapshot(s)).agents.filter((a) => a.unsent).map((a) => a.id);

const reasons = async (s: Server) =>
  (await snapshot(s)).agents.flatMap((a) => a.unsent?.blocked ?? []);

const confirm = (agent: Agent, draft = false) => ({
  requestId: crypto.randomUUID(),
  agentId: agent.id,
  updatedAt: agent.updatedAt,
  draft,
  prompt: publishPrompt(agent.unsent!, draft),
});

const needs = async (s: Server) =>
  queue(await snapshot(s)).flatMap(({ entry, reason }) =>
    entry.kind === "Agent" ? [reason] : [],
  );

test("Commits that are not pushed are offered as a new pull request", async (t) => {
  const f = authored();
  write(f);
  f.git(f.tree, "add", ".");
  f.commit();
  const s = await serve(t, f);
  assert.deepEqual((await read(s, "author")).unsent, {
    repository: "example/app",
    branch: "topic",
    base: "main",
    files: 1,
    taskId: "42",
    draft: false,
  });
  // Branch names and commits are sent as they are.
  const [args] = f.github.calls;
  assert.deepEqual(args.slice(0, 3), ["gh", "api", "graphql"]);
  assert.ok(!args.includes("-F"));
});

test("Uncommitted changes are offered for the open pull request", async (t) => {
  const f = authored();
  push(f);
  f.github.pulls.push(pull);
  write(f);
  write(f, "other.txt");
  f.git(f.tree, "add", "other.txt");
  const s = await serve(t, f);
  const { unsent } = await read(s, "author");
  assert.deepEqual([unsent?.prNumber, unsent?.files], [13, 2]);
});

test("Only the files that the pushed branch does not have are counted", async (t) => {
  const f = authored();
  write(f, "pushed.txt");
  f.git(f.tree, "add", ".");
  f.commit();
  push(f);
  write(f, "later.txt");
  const s = await serve(t, f);
  assert.equal((await read(s, "author")).unsent?.files, 1);
});

test("A pull request of a fork with the same branch name does not count", async (t) => {
  const f = authored();
  f.github.pulls.push({ ...pull, isCrossRepository: true });
  const s = await serve(t, f);
  const { unsent } = await read(s, "author");
  assert.ok(unsent);
  assert.equal(unsent.prNumber, undefined);
});

test("Pushed work is not offered, and GitHub is not asked", async (t) => {
  const f = authored();
  push(f);
  const s = await serve(t, f);
  assert.deepEqual(await offered(s), []);
  assert.deepEqual(f.github.calls, []);
});

test("Merged work is not offered when its remote branch was deleted", async (t) => {
  const f = authored();
  f.github.commits.add(f.git(f.tree, "rev-parse", "HEAD"));
  const s = await serve(t, f);
  assert.deepEqual(await offered(s), []);
  assert.equal(f.github.calls.length, 1);
  await snapshot(s);
  assert.equal(f.github.calls.length, 1);
});

const never: [string, (f: Fixture) => unknown][] = [
  ["a detached HEAD", (f) => f.git(f.tree, "checkout", "-q", "--detach")],
  [
    "the default branch",
    (f) => {
      f.git(f.root, "checkout", "-q", "--detach");
      f.git(f.tree, "checkout", "-q", "main");
      f.commit();
    },
  ],
  [
    "the main checkout",
    (f) => {
      f.git(f.root, "checkout", "-q", "-b", "elsewhere");
      write(f, "new.txt", f.root);
      update(f, "author", { workspaceId: "base", cwd: f.root });
    },
  ],
  [
    "a folder outside the workspace of the agent",
    (f) => update(f, "author", { cwd: f.root }),
  ],
  [
    "a checkout without a known default branch",
    (f) =>
      f.git(f.root, "symbolic-ref", "--delete", "refs/remotes/origin/HEAD"),
  ],
];

for (const [name, change] of never)
  test("Nothing is offered in " + name, async (t) => {
    const f = authored();
    write(f);
    const s = await serve(t, f);
    const agent = await read(s, "author");
    assert.ok(agent.unsent);
    const value = confirm(agent);
    change(f);
    assert.deepEqual(await offered(s), []);
    assert.equal((await s.post("publish", value)).status, 409);
    assert.deepEqual(f.state.writes, []);
  });

test("The main checkout has no button when the project is one of its worktrees", async (t) => {
  const f = authored();
  const linked = f.tree + "-project";
  f.git(f.tree, "checkout", "-q", "--detach");
  f.git(f.root, "checkout", "-q", "topic");
  f.git(f.root, "worktree", "add", "-q", "--detach", linked);
  f.paseo.projects[0].path = linked;
  f.orca.rows = [];
  update(f, "author", { workspaceId: "base", cwd: f.root });
  const s = await serve(t, { ...f, root: linked });
  assert.ok(await read(s, "author"));
  assert.deepEqual(await offered(s), []);
});

test("A reviewer that shares the worktree has nothing to send, its author does", async (t) => {
  const f = authored();
  const s = await serve(t, f);
  assert.equal((await s.launch(await s.request())).status, 200);
  assert.deepEqual(await reasons(s), [
    "Another agent is working in this worktree.",
  ]);
  update(f, "new-1", { status: "idle", updatedAt: "2026-02-01" });
  assert.deepEqual(await offered(s), ["author"]);
  assert.deepEqual(await reasons(s), []);
});

test("The latest agent that edited a shared worktree sends the work", async (t) => {
  const f = authored();
  const s = await serve(t, f);
  assert.equal(
    (await s.launch(await s.request({ profile: "ci-fixer" }))).status,
    200,
  );
  update(f, "new-1", { status: "idle", updatedAt: "2026-02-01" });
  assert.deepEqual(await offered(s), ["new-1"]);
  update(f, "new-1", { status: "failed" });
  assert.deepEqual(await offered(s), ["author"]);
});

// Ducky asks a reused agent to work in a new worktree.
const reuse = async (s: Server, extra: object) => {
  const value = await s.request({
    existingAgentId: "author",
    worktreeId: undefined,
    prNumber: undefined,
    revision: undefined,
    ...extra,
  });
  assert.equal((await s.launch(value)).status, 200);
};

test("An agent from outside Ducky keeps its work after a request to read", async (t) => {
  const f = authored();
  const s = await serve(t, f);
  await reuse(s, { profile: "investigator" });
  update(f, "author", { updatedAt: "2026-01-02" });
  assert.deepEqual(await offered(s), ["author"]);
});

test("Work keeps its task when its agent is reused for another one", async (t) => {
  const f = authored();
  const s = await serve(t, f);
  await reuse(s, { profile: "auto", taskId: "43" });
  update(f, "author", { updatedAt: "2026-01-02" });
  const agent = await read(s, "author");
  assert.equal(agent.taskId, "43");
  assert.equal(agent.unsent?.taskId, "42");
  assert.equal((await s.post("publish", confirm(agent))).status, 200);
  assert.match(f.state.writes[1].at(-1)!, /^Asana: .*\/42$/m);
});

test("Work without a known task does not get the task of a later request", async (t) => {
  const f = authored();
  update(f, "author", { labels: {} });
  const s = await serve(t, f);
  await reuse(s, { profile: "auto", taskId: "43" });
  update(f, "author", { updatedAt: "2026-01-02" });
  const { unsent } = await read(s, "author");
  assert.ok(unsent);
  assert.equal(unsent.taskId, undefined);
});

test("Two agents in two worktrees each have their work", async (t) => {
  const f = authored();
  const second = f.tree + "-second";
  f.git(f.root, "worktree", "add", "-q", "-b", "second", second);
  write(f, "new.txt", second);
  f.paseo.workspaces.push({
    workspaceId: "second",
    name: "Second",
    project: "App",
    cwd: second,
  });
  f.paseo.agents.push(
    f.paseoAgent("other", { workspaceId: "second", cwd: second }),
  );
  const s = await serve(t, f);
  const { agents } = await snapshot(s);
  assert.deepEqual(
    agents.map((a) => [a.id, a.unsent?.branch]),
    [
      ["author", "topic"],
      ["other", "second"],
    ],
  );
});

const blocked: [string, string, (f: Fixture) => unknown][] = [
  [
    "another agent works in the worktree",
    "Another agent is working in this worktree.",
    (f) => f.orca.rows[1].agents.push(f.orcaAgent("busy", true)),
  ],
  [
    "an agent of a hidden project works in a folder of it",
    "Another agent is working in this worktree.",
    (f) => {
      mkdirSync(join(f.tree, "src"));
      f.paseo.agents.push(
        f.paseoAgent("busy", {
          status: "running",
          workspaceId: "far",
          cwd: join(f.tree, "src"),
        }),
      );
    },
  ],
  [
    "GitHub does not answer",
    "Ducky could not check the branch on GitHub.",
    (f) => {
      f.github.down = true;
      // A new commit is not in the cache.
      f.commit();
    },
  ],
];

for (const [name, reason, change] of blocked)
  test("The work cannot be sent when " + name, async (t) => {
    const f = authored();
    const s = await serve(t, f);
    const value = confirm(await read(s, "author"));
    change(f);
    assert.deepEqual(await reasons(s), [reason]);
    assert.deepEqual(await s.post("publish", value), {
      status: 409,
      body: { error: reason + " Ducky sent nothing." },
    });
    assert.deepEqual(f.state.writes, []);
  });

test("The work cannot be sent while a tool does not answer", async (t) => {
  const f = fixture();
  f.orca.rows[1].agents.push(f.orcaAgent("writer"));
  const s = await serve(t, f);
  const value = confirm(await read(s, "writer"));
  f.state.paseoDown = true;
  await reasons(s);
  assert.match((await reasons(s))[0]!, /^Ducky could not check Paseo\. /);
  assert.equal((await s.post("publish", value)).status, 409);
  assert.deepEqual(f.state.writes, []);
});

test("A terminal agent of Orca shows why it cannot send its work", async (t) => {
  const f = fixture();
  f.orca.rows[1].agents.push({
    ...f.orcaAgent("writer"),
    orcaSessionId: null,
  });
  const s = await serve(t, f);
  assert.deepEqual(await reasons(s), [
    "Orca sends messages to chat agents only.",
  ]);
});

for (const tool of ["paseo", "orca"] as const)
  test(`The previewed prompt reaches the ${tool} agent once, with a dirty checkout`, async (t) => {
    const f = fixture();
    if (tool === "paseo") f.paseo.agents.push(f.paseoAgent("author"));
    else f.orca.rows[1].agents.push(f.orcaAgent("author"));
    write(f);
    const s = await serve(t, f);
    const value = confirm(await read(s, "author"), true);
    const [first, second] = await Promise.all([
      s.post("publish", value),
      s.post("publish", value),
    ]);
    assert.equal(first.status, 200);
    assert.equal(first.body.publication.status, "started");
    assert.deepEqual(second, first);
    assert.deepEqual(await s.post("publish", value), first);
    assert.deepEqual(
      f.state.writes,
      tool === "paseo"
        ? [
            [
              ...["send", "--json", "--no-wait", "--behavior", "queue"],
              ...["--", "author", value.prompt],
            ],
          ]
        : [["agent", "send", "orca_session_id:author", value.prompt]],
    );
    const { agents, publications } = await snapshot(s);
    assert.equal(publicationState(agents[0], publications), "sent");
    assert.equal(
      agents[0].unsent?.blocked,
      "The agent has not started on the last message yet.",
    );
  });

test("Changes discarded since the last refresh are not sent", async (t) => {
  const f = authored();
  push(f);
  write(f);
  const s = await serve(t, f);
  const value = confirm(await read(s, "author"));
  f.git(f.tree, "clean", "-fq");
  const { status, body } = await s.post("publish", value);
  assert.equal(status, 409);
  assert.match(body.error, /no work to send/);
  assert.deepEqual(f.state.writes, []);
});

test("Two confirmations at once send one message", async (t) => {
  const f = authored();
  const s = await serve(t, f);
  const agent = await read(s, "author");
  const replies = await Promise.all([
    s.post("publish", confirm(agent)),
    s.post("publish", confirm(agent)),
  ]);
  assert.deepEqual(replies.map((r) => r.status).sort(), [200, 409]);
  assert.equal(f.state.writes.length, 1);
});

test("A request that no longer matches is refused and sends nothing", async (t) => {
  const f = authored();
  const s = await serve(t, f);
  const value = confirm(await read(s, "author"));
  const refused = async (change: object = {}, status = 409) => {
    const reply = await s.post("publish", { ...value, ...change });
    assert.equal(reply.status, status);
    assert.deepEqual(f.state.writes, []);
  };
  await refused({ prompt: value.prompt + " And merge it." });
  await refused({ draft: true });
  await refused({ agentId: "missing" });
  await refused({ extra: true }, 400);
  // The cache still says that there is no pull request.
  f.github.pulls.push(pull);
  await refused();
  f.github.pulls.pop();
  update(f, "author", { updatedAt: "2026-01-02" });
  await refused();
  update(f, "author", { updatedAt: "2026-01-01", status: "running" });
  await refused();
  update(f, "author", { status: "idle" });
  assert.equal((await s.post("publish", value)).status, 200);
  assert.equal(
    (await s.post("publish", { ...value, draft: true })).status,
    409,
  );
  assert.equal(f.state.writes.length, 1);
});

test("A request that is not confirmed is kept and never sent again", async (t) => {
  const f = authored();
  f.state.fails = true;
  const s = await serve(t, f);
  const agent = await read(s, "author");
  const value = confirm(agent);
  const reply = await s.post("publish", value);
  assert.equal(reply.status, 200);
  assert.equal(reply.body.publication.status, "uncertain");
  f.state.fails = false;
  assert.deepEqual(await s.post("publish", value), reply);
  assert.equal((await s.post("publish", confirm(agent))).status, 409);
  const { agents, publications } = await snapshot(s);
  assert.equal(publicationState(agents[0], publications), "uncertain");
  assert.deepEqual(await reasons(s), [
    "The last message was not confirmed. Check the agent in Paseo.",
  ]);
  // The message may have arrived, so no other agent may enter the worktree.
  assert.deepEqual(await s.offer("orca"), {
    reason: "An agent is working there.",
  });
  assert.equal((await s.launch(await s.request())).status, 409);
  const reuse = await s.request({
    existingAgentId: "author",
    worktreeId: undefined,
  });
  assert.equal((await s.launch(reuse)).status, 409);
  assert.equal(f.state.writes.length, 1);
});

// An Orca agent with a known account. `during` runs at each command of a send.
async function withAccount(t: TestContext) {
  const f = fixture();
  f.orca.accounts.push({ id: "work", email: "work@example.com" });
  const hook = { during: (_: string[]) => {} };
  const { run } = f.orca;
  f.orca.run = async (args) => {
    hook.during(args);
    return run(args);
  };
  const s = await serve(t, f);
  await s.launch(
    await s.request({
      orchestrator: "orca",
      profile: "ci-fixer",
      account: "work",
    }),
  );
  Object.assign(f.orca.rows[1].agents[0], { state: "done" });
  const agent = await read(s, "new-1");
  assert.equal(agent.account, "work");
  return { f, s, hook, value: confirm(agent) };
}

test("A request that certainly reached no agent can be sent again", async (t) => {
  const { f, s, value } = await withAccount(t);
  const accounts = f.orca.accounts.splice(0);
  assert.equal((await s.post("publish", value)).status, 409);
  assert.equal(f.state.writes.length, 1);
  assert.deepEqual((await snapshot(s)).publications, []);
  f.orca.accounts.push(...accounts);
  assert.equal((await s.post("publish", value)).status, 200);
  assert.equal(f.state.writes.length, 2);
});

test("A pull request opened while the message waits for its account stops it", async (t) => {
  const { f, s, hook, value } = await withAccount(t);
  hook.during = ([command]) => {
    if (command === "account") f.github.pulls = [pull];
  };
  const { status, body } = await s.post("publish", value);
  assert.equal(status, 409);
  assert.match(body.error, /pull request changed/);
  assert.equal(f.state.writes.length, 1);
  assert.deepEqual((await snapshot(s)).publications, []);
});

test("Ducky says when the account changed during a send", async (t) => {
  const { f, s, hook, value } = await withAccount(t);
  hook.during = ([, command]) => {
    if (command === "send") f.orca.active = "another";
  };
  const { status, body } = await s.post("publish", value);
  assert.equal(status, 200);
  assert.equal(body.accountChanged, true);
  assert.equal((await read(s, "new-1")).account, undefined);
});

test("A request stays open until its agent shows new activity", async (t) => {
  const f = authored();
  const s = await serve(t, f);
  await s.post("publish", confirm(await read(s, "author")));
  push(f);
  assert.equal((await snapshot(s)).publications?.length, 1);
  assert.deepEqual(await s.offer("orca"), {
    reason: "An agent is working there.",
  });
  update(f, "author", { updatedAt: "2026-01-02" });
  assert.deepEqual((await snapshot(s)).publications, []);
});

test("Work that is still not on GitHub after the request needs attention", async (t) => {
  const f = authored();
  const s = await serve(t, f);
  await s.post("publish", confirm(await read(s, "author")));
  // Until the agent starts, its work is still only on this Mac.
  assert.deepEqual(await needs(s), ["Not pushed"]);
  update(f, "author", { status: "running", updatedAt: "2026-01-02" });
  assert.deepEqual(await needs(s), []);
  update(f, "author", { status: "idle", updatedAt: "2026-01-03" });
  assert.deepEqual(await needs(s), ["Not pushed"]);
  // A new request replaces the first one.
  const again = confirm(await read(s, "author"));
  assert.equal((await s.post("publish", again)).status, 200);
});

test("Pushed work ends the request, and later work needs attention again", async (t) => {
  const f = authored();
  const s = await serve(t, f);
  const value = confirm(await read(s, "author"));
  const reply = await s.post("publish", value);
  push(f);
  update(f, "author", { updatedAt: "2026-01-02" });
  const { agents, publications } = await snapshot(s);
  assert.deepEqual(publications, []);
  assert.equal(agents[0].unsent, undefined);
  assert.deepEqual(await needs(s), []);
  write(f);
  update(f, "author", { updatedAt: "2026-01-03" });
  assert.ok((await read(s, "author")).unsent);
  assert.deepEqual(await needs(s), ["Not pushed"]);
  // The first request is still known.
  assert.deepEqual(
    (await s.post("publish", value)).body.publication.requestId,
    reply.body.publication.requestId,
  );
  assert.equal(f.state.writes.length, 1);
});

test("The draft choice is remembered, and a push does not change it", async (t) => {
  const f = authored();
  const s = await serve(t, f);
  const draft = async () => (await read(s, "author")).unsent?.draft;
  assert.equal(await draft(), false);
  await s.post("publish", confirm(await read(s, "author"), true));
  update(f, "author", { updatedAt: "2026-01-02" });
  assert.equal(await draft(), true);
  f.github.pulls.push(pull);
  f.commit();
  const { status } = await s.post(
    "publish",
    confirm(await read(s, "author"), false),
  );
  assert.equal(status, 200);
  update(f, "author", { updatedAt: "2026-01-03" });
  assert.equal(await draft(), true);
});

test("An issue of the repository is the task of the pull request", async (t) => {
  // Titles are read only in the followed checkout.
  const f = authored(checkout);
  update(f, "author", {
    labels: {},
    name: "https://github.com/example/app/issues/12",
  });
  const s = await serve(t, f);
  await s.post("projects", {
    sourceId: f.root,
    workspaceId: f.root,
    tasks: { tracker: "github" },
  });
  const agent = await read(s, "author");
  assert.equal(agent.unsent?.taskId, "example/app#12");
  assert.equal((await s.post("publish", confirm(agent))).status, 200);
  assert.match(f.state.writes[0].at(-1)!, /^Fixes #12$/m);
});

test("Work to send stays, and cannot be sent, while Git cannot read the origin", async (t) => {
  const f = authored();
  const s = await serve(t, f);
  const before = await read(s, "author");
  assert.ok(before.unsent && !before.unsent.blocked);
  const [folder, away] = [join(f.root, ".git"), join(f.root, ".away")];
  renameSync(folder, away);
  const { unsent } = await read(s, "author");
  assert.match(unsent?.blocked ?? "", /^Git could not read the GitHub address/);
  assert.deepEqual(
    { ...unsent, blocked: undefined },
    {
      ...before.unsent,
      blocked: undefined,
    },
  );
  const refused = await s.post("publish", confirm(before));
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /^Git could not read the GitHub address/);
  assert.deepEqual(f.state.writes, []);
  renameSync(away, folder);
  assert.deepEqual((await read(s, "author")).unsent, before.unsent);
  assert.equal((await s.post("publish", confirm(before))).status, 200);
});

const publicOrigin = "https://ducky.example.com";

async function device(t: TestContext, s: Server) {
  const server = s.remote!.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const { csrf } = await snapshot(s);
  // fetch cannot set Host, which this listener checks.
  return async (path: string, body: unknown, cookie = "") => {
    const sent = call({
      port: address.port,
      host: "127.0.0.1",
      method: "POST",
      path,
      headers: {
        host: new URL(publicOrigin).host,
        origin: publicOrigin,
        "content-type": "application/json",
        "x-ducky-token": csrf,
        cookie,
      },
    });
    sent.end(JSON.stringify(body));
    const [response] = await once(sent, "response");
    response.resume();
    return {
      status: response.statusCode as number,
      cookie: response.headers["set-cookie"]?.[0].split(";")[0] as string,
    };
  };
}

test("A paired device can send the work, another one cannot", async (t) => {
  const f = authored();
  const s = await serve(t, f, publicOrigin);
  const post = await device(t, s);
  const value = confirm(await read(s, "author"));
  assert.equal((await post("/api/publish", value)).status, 401);
  assert.deepEqual(f.state.writes, []);
  const { body } = await s.post("devices/key", {});
  const { cookie } = await post("/api/pair", { key: body.key });
  assert.equal((await post("/api/publish", value, cookie)).status, 200);
  assert.equal(f.state.writes.length, 1);
});
