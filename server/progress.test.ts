import "../testing/setup.ts";
import { folder } from "../testing/folder.ts";
import { checkout } from "./fixture.ts";
import { enable } from "./prepared.fixture.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { queue } from "../browser/lib/work.ts";
import { progressLabel } from "../shared/progress.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { type Outcome } from "../services/github/outcomes.ts";
import { openProgress } from "./storage/progress.ts";
import { fixture, serve, type Fixture } from "./worktrees.fixture.ts";
import { memory } from "./repositories.fixture.ts";

type Server = Awaited<ReturnType<typeof serve>>;

const outcome = (
  state: Outcome["state"],
  closedAt = "2026-02-01T00:00:00Z",
): Outcome => ({
  number: 27,
  title: "Topic",
  url: "https://github.com/example/app/pull/27",
  state,
  closedAt: state === "OPEN" ? null : closedAt,
  isCrossRepository: false,
});

// An agent whose worktree has nothing that GitHub does not have.
function pushed(extra: object = {}, followed?: string) {
  const f = fixture(followed);
  f.pr.branch = "elsewhere";
  f.pr.taskIds = [];
  memory.setRef(f.tree, "refs/remotes/origin/topic", "HEAD");
  f.paseo.agents.push(f.paseoAgent("author", extra));
  return f;
}

const update = (f: Fixture, id: string, change: object) =>
  Object.assign(
    f.paseo.agents.find((a) => "id" in a && a.id === id)!,
    change,
  );

const write = (f: Fixture) => writeFileSync(join(f.tree, "new.txt"), "new");

const read = async (s: Server, id = "author") => {
  const data: Snapshot = await s.get("snapshot");
  const agent = data.agents.find((a) => a.id === id)!;
  return {
    agent,
    label: progressLabel(agent),
    listed: queue(data).some(({ entry }) => entry.value === agent),
  };
};

const progressMarked = ({ agent }: Awaited<ReturnType<typeof read>>) =>
  agent.progress?.kind === "finished" && !!agent.progress.marked;

const label = async (s: Server, id?: string) => (await read(s, id)).label;

const mark = async (s: Server, finished = true, id = "author") => {
  const { agent } = await read(s, id);
  return s.post("finished", {
    agentId: id,
    updatedAt: agent.updatedAt,
    finished,
  });
};

test("A pull request is open, then its merge finishes the agent at the next refresh", async (t) => {
  const f = pushed();
  f.state.outcomes = [outcome("OPEN")];
  const s = await serve(t, f);
  assert.equal(await label(s), "PR #27 open");
  f.state.outcomes = [outcome("MERGED")];
  assert.equal(await label(s), "Finished");
  f.state.outcomes = [outcome("CLOSED")];
  assert.equal(await label(s), "Finished");
});

test("A merged agent is remembered when its worktree is gone", async (t) => {
  const f = pushed();
  f.state.outcomes = [outcome("OPEN")];
  const s = await serve(t, f);
  await label(s);
  memory.removeWorktree(f.root, f.tree);
  f.state.outcomes = [outcome("MERGED")];
  assert.equal(await label(s), "Finished");
  assert.ok(f.state.wanted.includes(27));
});

test("An open pull request is still said when its worktree is gone", async (t) => {
  const f = pushed();
  f.state.outcomes = [outcome("OPEN")];
  const s = await serve(t, f);
  await label(s);
  memory.removeWorktree(f.root, f.tree);
  assert.equal(await label(s), "PR #27 open");
});

test("A run after the merge leaves a result to read, also on another branch", async (t) => {
  const f = pushed();
  const chat = (updatedAt: string) => ({
    ...f.orcaAgent("chat"),
    activity: { unread: true },
    updatedAt: Date.parse(updatedAt),
  });
  f.paseo.agents = [];
  f.orca.rows[1].agents = [chat("2026-01-01")];
  f.state.outcomes = [outcome("OPEN")];
  const s = await serve(t, f);
  await label(s, "chat");
  f.state.outcomes = [outcome("MERGED")];
  assert.equal(await label(s, "chat"), "Finished");
  // The owner wrote to it in Orca, so Ducky has no request.
  f.orca.rows[1].agents = [chat("2026-02-02")];
  const { label: after, listed } = await read(s, "chat");
  assert.deepEqual([after, listed], ["To read", true]);
  memory.checkout(f.tree, { detach: "HEAD" });
  assert.equal(await label(s, "chat"), "To read");
});

test("An agent is finished once all its tasks are completed", async (t) => {
  const f = pushed({ labels: { asana: "42" } });
  f.pr.branch = "topic";
  f.pr.taskIds = ["43"];
  const s = await serve(t, f);
  f.state.completed = ["42"];
  assert.equal(await label(s), "PR #7 open");
  f.state.completed = ["42", "43"];
  assert.equal(await label(s), "Finished");
});

test("Work that GitHub does not have needs the owner, also in a merged branch", async (t) => {
  const f = pushed();
  f.state.outcomes = [outcome("MERGED")];
  write(f);
  const s = await serve(t, f);
  const { agent, label, listed } = await read(s);
  assert.deepEqual([label, listed], ["Not pushed", true]);
  assert.deepEqual(agent.unpushed, { files: 1, commits: 0, branch: "topic" });
});

test("Commits of a worktree without a branch count too", async (t) => {
  const f = pushed();
  memory.checkout(f.tree, { detach: "HEAD" });
  f.commit();
  f.commit();
  const s = await serve(t, f);
  assert.deepEqual((await read(s)).agent.unpushed, { files: 0, commits: 2 });
});

test("Only the agent that worked last in a shared worktree can have work to push", async (t) => {
  const f = pushed();
  write(f);
  f.paseo.agents.push(f.paseoAgent("later", { updatedAt: "2026-01-05" }));
  const s = await serve(t, f);
  assert.deepEqual(
    [await label(s), await label(s, "later")],
    ["Finished", "Not pushed"],
  );
  update(f, "later", { status: "running" });
  assert.deepEqual(
    [await label(s), await label(s, "later")],
    ["Finished", "Working"],
  );
});

test("Nothing is finished while Git or GitHub cannot be checked", async (t) => {
  const f = pushed();
  const s = await serve(t, f);
  assert.equal(await label(s), "Finished");
  f.state.outcomes = undefined;
  const pulls = await read(s);
  assert.equal(pulls.label, "Not checked");
  assert.match(JSON.stringify(pulls.agent.progress), /pull requests/);
  f.state.outcomes = [];
  // The tasks at work ask which pull request has the branch.
  const { branchPRs } = f.state;
  f.state.branchPRs = () => Promise.reject(Error("secret"));
  // The agent went on, so what Ducky saved about its branch is asked again.
  update(f, "author", { updatedAt: "2026-01-02" });
  assert.equal(await label(s), "Not checked");
  f.state.branchPRs = branchPRs;
  f.state.outcomes = [outcome("MERGED")];
  f.commit();
  f.github.down = true;
  const commits = await read(s);
  assert.equal(commits.label, "Not checked");
  assert.match(JSON.stringify(commits.agent.progress), /commits/);
  // Git lists a worktree whose folder it cannot read.
  rmSync(f.tree, { recursive: true });
  assert.equal(await label(s), "Not checked");
});

test("A mark survives reading and a restart, and ends when the agent works again", async (t) => {
  const f = pushed();
  write(f);
  const s = await serve(t, f);
  assert.equal((await mark(s)).status, 200);
  const marked = await read(s);
  assert.deepEqual([marked.label, marked.listed], ["Finished", false]);
  // Opening the conversation can change its date.
  update(f, "author", { updatedAt: "2026-01-02" });
  assert.equal(await label(s), "Finished");
  update(f, "author", { status: "running", updatedAt: "2026-01-03" });
  assert.equal(await label(s), "Working");
  update(f, "author", { status: "idle", updatedAt: "2026-01-04" });
  assert.equal(await label(s), "Not pushed");
  await mark(s);
  // The run was too short to be seen, and left a new question.
  update(f, "author", { status: "waiting", updatedAt: "2026-01-05" });
  assert.equal(await label(s), "Needs an answer");
  await mark(s);
  assert.equal(await label(s), "Finished");
  await mark(s, false);
  assert.equal(await label(s), "Needs an answer");
});

test("A run that nobody saw ends the mark when it left new work", async (t) => {
  const f = pushed();
  const s = await serve(t, f);
  await mark(s);
  await label(s);
  update(f, "author", { updatedAt: "2026-01-02" });
  assert.equal(progressMarked(await read(s)), true);
  write(f);
  update(f, "author", { updatedAt: "2026-01-03" });
  assert.equal(await label(s), "Not pushed");
});

test("The changes of a checkout are not those of a worktree that was inside it", async (t) => {
  const f = pushed();
  const inner = join(f.root, "inner");
  memory.addWorktree(f.root, inner, { create: "inner" });
  f.paseo.workspaces.push({
    workspaceId: "inner",
    name: "Inner",
    project: "App",
    cwd: inner,
  });
  f.paseo.agents.push(
    f.paseoAgent("inside", {
      workspaceId: "inner",
      cwd: inner,
      updatedAt: "2026-01-09",
    }),
    f.paseoAgent("main", { workspaceId: "base", cwd: f.root }),
  );
  memory.removeWorktree(f.root, inner);
  writeFileSync(join(f.root, "mine.txt"), "new");
  const s = await serve(t, f);
  assert.deepEqual(
    [await label(s, "inside"), await label(s, "main")],
    ["Finished", "Not pushed"],
  );
});

test("Files and commits that could not be checked are both said", async (t) => {
  const f = pushed();
  f.commit();
  write(f);
  f.github.down = true;
  const s = await serve(t, f);
  const { agent, label } = await read(s);
  assert.equal(label, "Not pushed");
  assert.equal(agent.unpushed?.files, 1);
  assert.match(JSON.stringify(agent.progress), /commits/);
});

test("A number in a title is a pull request of the project", async (t) => {
  const f = pushed({ name: "Fix PR #27" }, checkout);
  memory.checkout(f.tree, { detach: "HEAD" });
  f.state.outcomes = [outcome("MERGED")];
  const s = await serve(t, f);
  await label(s);
  assert.deepEqual(f.state.wanted, [27]);
});

test("The marks are in the database", () => {
  const path = join(folder("progress"), "db");
  const first = openProgress(path);
  first.mark("a", "1");
  first.mark("b", "1");
  first.unmark("b");
  first.rememberPull("a", "https://github.com/example/app/pull/27");
  first.close();
  const again = openProgress(path);
  assert.deepEqual([...again.marks().keys()], ["a"]);
  assert.equal(again.knownPulls().get("a")?.length, 1);
  again.close();
});

test("An agent that runs, or worked since the page showed it, is not marked", async (t) => {
  const f = pushed();
  const s = await serve(t, f);
  const request = { agentId: "author", updatedAt: "old", finished: true };
  assert.equal((await s.post("finished", request)).status, 409);
  update(f, "author", { status: "running" });
  assert.equal((await mark(s)).status, 409);
  assert.equal(
    (await s.post("finished", { ...request, agentId: "nobody" })).status,
    404,
  );
  assert.equal((await s.post("finished", { agentId: "author" })).status, 400);
});

test("A project without Git has nothing to push", async (t) => {
  const f = pushed();
  f.paseo.projects[1].kind = "folder";
  f.paseo.agents.push(
    f.paseoAgent("plain", {
      workspaceId: "far",
      cwd: f.paseo.workspaces[2].cwd,
    }),
  );
  const s = await serve(t, f);
  const hidden = f.paseo.projects[1].path;
  enable(f.state.dbPath, hidden);
  assert.equal(await label(s, "plain"), "Finished");
  // The fixture is a real folder that Git does not know.
  await assert.rejects(memory.git.sharedFolder(hidden));
});

test("A request after the merge is new work, whose result is to be read", async (t) => {
  const f = pushed();
  const orca = (extra: object) => ({
    ...f.orcaAgent("chat"),
    activity: { unread: true },
    ...extra,
  });
  f.paseo.agents = [];
  f.orca.rows[1].agents = [orca({})];
  f.state.outcomes = [outcome("MERGED", "2025-01-01T00:00:00Z")];
  const s = await serve(t, f);
  assert.equal(await label(s, "chat"), "Finished");
  const { body } = await s.launch(
    await s.request({
      orchestrator: "orca",
      profile: "auto",
      prNumber: undefined,
      revision: undefined,
      worktreeId: undefined,
      existingAgentId: "chat",
    }),
  );
  assert.equal(body.assignment?.status, "started", JSON.stringify(body));
  f.orca.rows[1].agents = [orca({ updatedAt: Date.now() })];
  assert.equal(await label(s, "chat"), "To read");
});
