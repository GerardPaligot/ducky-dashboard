import { automatic, git, uuid } from "./workflows.fixture.ts";
import { file, studio } from "./designs.fixture.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { approvedAs, approvedBlank } from "../shared/architecture.ts";
import { type Bot } from "../shared/schema/bots.ts";
import { type ApprovedLaunch } from "../shared/schema/launch.ts";
import { type Workflow } from "../shared/schema/workflows.ts";

// A project whose workflow has a reviewer of the code and one of the architecture.
async function reviewed(t: TestContext, settings: Partial<Workflow> = {}) {
  const s = await studio(t, { settings: automatic });
  const architect: Bot = {
    ...{ ...s.bots[1], id: uuid(8), name: "Bot 8", picture: "shell" },
    job: "architecture-reviewer",
  };
  assert.equal((await s.save(architect)).status, 200);
  s.bots.push(architect);
  Object.assign(s.workflow, { review: [uuid(2), uuid(8)] }, settings);
  await s.post("workflows", { type: "save", workflow: s.workflow });
  return Object.assign(s, {
    // The builder ends, and its pull request opens.
    async opened(build: ApprovedLaunch) {
      git(s.tree, "commit", "-q", "--allow-empty", "-m", "Build");
      s.end(s.agent(build.requestId));
      await s.observe();
      s.end(s.agent(build.requestId));
      s.openPull(build);
      await s.observe();
    },
    askedOf: (requestId: string) =>
      s.state.started.filter((asked) => asked.requestId === requestId),
    given: async (requestId: string) =>
      (await s.read()).assignments!.find((a) => a.requestId === requestId)!
        .approved,
  });
}

// What the command in a prompt prints in the worktree of its agent.
function designIn(prompt: string, tree: string) {
  const [, id] = prompt.match(/`git cat-file blob ([a-f0-9]{40})`/) ?? [];
  assert.ok(id, prompt);
  return execFileSync("git", ["cat-file", "blob", id], {
    ...{ cwd: tree, encoding: "utf8" },
  });
}

test("The reviewer of the architecture reads the version approved last, and no other agent does", async (t) => {
  const s = await reviewed(t);
  const { build } = await s.designed();
  await s.approve();
  s.write("# Plan\n\nKeep it smaller.\n");
  s.rest();
  await s.approve();
  s.write("A version that nobody approved.");
  await s.opened(build);
  assert.equal(await s.at(), "waiting review");
  const [review, architecture] = build.workflow!.review!;
  assert.ok(architecture.prompt.includes(approvedBlank));
  const [asked] = s.askedOf(architecture.requestId);
  assert.doesNotMatch(asked.prompt, /smaller|specs\/|<how to read/);
  // It does not need the worktree of the design.
  git(s.root, "worktree", "remove", "--force", s.tree);
  assert.equal(
    designIn(asked.prompt, join(s.trees, asked.requestId)),
    "# Plan\n\nKeep it smaller.\n",
  );
  assert.deepEqual(await s.given(asked.requestId), { design: s.ids.design });
  const [other] = s.askedOf(review.requestId);
  assert.doesNotMatch(other.prompt, /cat-file|approved|design/);
  assert.equal(await s.given(other.requestId), undefined);
  // No branch leads to the text, so nothing sends it.
  assert.equal(git(s.root, "log", "--all", "--format=%H", "--", file), "");
});

test("Without an approved design, a reviewer that only the design starts leaves, with what only it needs", async (t) => {
  const s = await reviewed(t, { review: [uuid(8)] });
  const { build } = await s.start();
  assert.ok(build.workflow!.review![0].withDesign);
  assert.ok(build.workflow!.fix);
  s.rest();
  assert.equal((await s.skip()).status, 200);
  assert.deepEqual(
    (await s.run()).steps.map((step) => step.id),
    ["code", "open"],
  );
  await s.opened(build);
  assert.equal(await s.at(), "ready");
  assert.deepEqual(s.askedOf(build.workflow!.review![0].requestId), []);
});

test("A reviewer that the owner chose reviews without a design too", async (t) => {
  const s = await reviewed(t);
  const form = s.form();
  form.build.workflow!.review!.forEach((step) => delete step.withDesign);
  await s.start(form);
  s.rest();
  assert.equal((await s.skip()).status, 200);
  await s.opened(form.build);
  const [asked] = s.askedOf(form.build.workflow!.review![1].requestId);
  assert.ok(asked.prompt.includes(approvedAs.none));
  assert.equal(await s.given(asked.requestId), undefined);
});

test("A mark on another reviewer, or on a task without a design, is refused", async (t) => {
  const s = await reviewed(t);
  const form = s.form();
  form.build.workflow!.review![0].withDesign = true;
  assert.equal((await s.send(form)).status, 409);
  const alone = s.approved();
  assert.ok(!alone.workflow!.review![1].withDesign);
  alone.workflow!.review![1].withDesign = true;
  assert.equal((await s.post("launch", alone)).status, 409);
  assert.deepEqual(s.state.started, []);
});

test("A design that Ducky cannot give is said to the reviewer and kept with its launch", async (t) => {
  const s = await reviewed(t);
  const { build } = await s.designed();
  await s.approve();
  // Git has no place for a new object, as on a full disk.
  const objects = join(s.root, ".git/objects");
  execFileSync("chmod", ["-R", "a-w", objects]);
  t.after(() => execFileSync("chmod", ["-R", "u+w", objects]));
  s.end(s.agent(build.requestId));
  await s.observe();
  s.end(s.agent(build.requestId));
  s.openPull(build);
  await s.observe();
  const [asked] = s.askedOf(build.workflow!.review![1].requestId);
  assert.ok(asked.prompt.includes(approvedAs.unread));
  assert.deepEqual(await s.given(asked.requestId), {
    ...{ design: s.ids.design, unread: true },
  });
});

test("A fork with the branch of a design does not get it", async (t) => {
  const s = await reviewed(t);
  const { build } = await s.designed();
  await s.approve();
  git(s.tree, "commit", "-q", "--allow-empty", "-m", "Build");
  s.end(s.agent(build.requestId));
  s.openPull(build, { isCrossRepository: true });
  s.state.listed = true;
  const { workflow: _, ...request } = s.approved({
    ...{ profile: "architecture-reviewer", taskId: undefined },
    ...{ prNumber: 7, revision: s.state.pull!.headRefOid },
    bot: { id: uuid(8), instructions: "Be brief." },
  });
  const { status, body } = await s.post("launch", request);
  assert.equal(status, 200, JSON.stringify(body));
  const [asked] = s.askedOf(request.requestId);
  assert.ok(asked.prompt.includes(approvedAs.none));
});

test("A bot with this job or its picture needs a newer release", async (t) => {
  const s = await studio(t);
  assert.notEqual(s.version(), 8);
  await s.save({ ...s.bots[0], picture: "shell" });
  assert.equal(s.version(), 8);
});
