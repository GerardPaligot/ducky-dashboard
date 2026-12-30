import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Answers, both, outcome, project } from "./git-both.fixture.ts";
import { realGit } from "./git.ts";
import { realAuthor, run } from "./real-git.fixture.ts";
import { folder } from "../testing/folder.ts";
import { firstPush } from "./branches.ts";

both("What origin has now", async (side) => {
  const { github, root } = project(side);
  const { git } = side;
  const answers: Answers = {
    name: await git.remoteDefault(root),
    branches: await git.remoteBranches(root),
  };
  side.save(github, { "late.txt": "late\n" });
  answers.before = await git.originBranches(root);
  await git.fetchBranch(root, "main");
  answers.fetched = await git.originBranches(root);
  side.save(github, { "later.txt": "later\n" });
  await git.refreshBranch(root, "main");
  answers.refreshed = await git.originBranches(root);
  for (const get of [git.fetchBranch, git.refreshBranch])
    answers[get === git.fetchBranch ? "noBranch" : "noBranchLater"] =
      await outcome(() => get(root, "gone"));
  side.checkout(github, { create: "trunk" });
  side.save(github, { "trunk.txt": "trunk\n" });
  side.branch(github, "fix/alex/total", "main");
  answers.moved = await git.remoteDefault(root);
  answers.more = await git.remoteBranches(root);
  side.connect(root, null);
  answers.offline = [
    await outcome(() => git.remoteDefault(root)),
    await outcome(() => git.remoteBranches(root)),
    await outcome(() => git.fetchBranch(root, "main")),
    await outcome(() => git.refreshBranch(root, "main")),
  ];
  return answers;
});

both(
  "The branch that a local one follows, and no other one",
  async (side) => {
    const { root, tree } = project(side);
    const { git } = side;
    side.branch(root, "topic-2");
    side.branch(root, "own");
    await git.follow(tree, "topic", "fix/total");
    await git.follow(root, "topic", "fix/total");
    const followed = await git.upstreams(root);
    await git.unfollow(tree, "topic");
    const undone = await git.upstreams(root);
    await git.unfollow(root, "topic");
    await git.unfollow(root, "topic-2");
    // An agent pushed it with its usual name.
    await git.follow(root, "own", "own");
    await git.unfollow(root, "own");
    return { followed, undone, last: await git.upstreams(root) };
  },
  ({ followed, last, undone }) => {
    const of = ({ map }: { map: [string, string][] }) =>
      Object.fromEntries(map);
    assert.equal(of(followed).topic, "fix/total");
    assert.equal(of(followed)["topic-2"], "");
    assert.equal(of(undone).topic, "");
    assert.equal(of(last).own, "own");
  },
);

const name = "fix/alex/round-total";

// A checkout with two worktrees on branches of Ducky, and a bare repository as its origin.
function pushing() {
  const at = folder("pushing");
  const [remote, root, one, two] = ["origin.git", "app", "one", "two"].map(
    (n) => join(at, n),
  );
  realAuthor.init(join(at, "first"));
  const first = realAuthor.commit(join(at, "first"));
  realAuthor.cloneBare(join(at, "first"), remote);
  realAuthor.init(root, remote);
  realAuthor.fetch(root);
  realAuthor.setDefault(root, "main");
  realAuthor.addWorktree(root, one, { create: "ducky/1", from: "origin/main" });
  realAuthor.addWorktree(root, two, {
    create: "ducky/12",
    from: "origin/main",
  });
  for (const tree of [one, two]) realAuthor.commit(tree, "Its work");
  const branches = async () =>
    Object.fromEntries(await realGit.remoteBranches(root));
  // Somebody else pushes the first commit there.
  const byOther = () => run(remote, "branch", name, first);
  return { branches, byOther, first, one, remote, root, two };
}

const push = (cwd: string, command = "git push") =>
  run(cwd, ...command.split(" ").slice(1));

test("A push without a name goes to the followed branch, only from its own worktree", async () => {
  const { branches, first, one, root, two } = pushing();
  await realGit.follow(root, "ducky/1", name);
  push(one, firstPush(name));
  assert.deepEqual(await branches(), {
    ...{ main: first, [name]: realAuthor.id(one) },
  });
  const later = realAuthor.commit(one, "More");
  push(one);
  assert.equal((await branches())[name], later);
  // The other one starts from the default branch, and its name begins in the same way.
  assert.throws(() => push(two));
  assert.deepEqual(await branches(), { main: first, [name]: later });
  // A replay of its commits keeps it.
  const onto = realAuthor.commitOn(root, "origin/main", "Merged");
  const replayed = realAuthor.replay(one, onto, "origin/main");
  run(one, "push", "--force-with-lease");
  assert.deepEqual(await branches(), { main: first, [name]: replayed });
});

test("The first push moves no branch of somebody else", async () => {
  const { branches, byOther, first, one } = pushing();
  byOther();
  // A usual push would move it, because it is on an older commit of this work.
  run(one, "push", "--dry-run", "origin", "HEAD:refs/heads/" + name);
  assert.throws(() => push(one, firstPush(name)), /stale info/);
  assert.equal((await branches())[name], first);
});

for (const setting of [undefined, "upstream"])
  test(`After a name is taken back, a push without a name goes nowhere${setting ? ", also with the settings of the owner" : ""}`, async () => {
    const { branches, byOther, first, one, root } = pushing();
    if (setting) run(root, "config", "push.default", setting);
    await realGit.follow(root, "ducky/1", name);
    byOther();
    assert.throws(() => push(one, firstPush(name)));
    await realGit.unfollow(root, "ducky/1");
    assert.throws(() => push(one), /no upstream branch/);
    assert.deepEqual(await branches(), { main: first, [name]: first });
    push(one, "git push origin HEAD");
    assert.deepEqual(await branches(), {
      ...{ main: first, [name]: first },
      "ducky/1": realAuthor.id(one),
    });
  });

test("A failure of Git is no success, except when there is nothing to undo", async () => {
  const { root } = pushing();
  await realGit.unfollow(root, "ducky/1");
  const nowhere = folder("nowhere");
  for (const ask of [
    () => realGit.follow(nowhere, "ducky/1", name),
    () => realGit.unfollow(nowhere, "ducky/1"),
  ])
    assert.ok("failed" in (await outcome(ask)));
});

both(
  "Which update of a branch goes over the last one",
  async (side) => {
    const { git } = side;
    const { root } = project(side);
    const head = side.id(root);
    const to = (branch: string, from = head) =>
      outcome(() => git.pushOver(root, { branch, from, to: head, onto: head }));
    side.connect(root, null);
    const main = await to("main");
    side.setDefault(root, "trunk");
    return {
      main,
      otherDefault: await to("trunk"),
      longLived: await to("develop"),
      nothing: await to("topic", ""),
      offline: "failed" in (await to("topic")),
    };
  },
  (found) => {
    for (const { failed } of [found.main, found.longLived, found.nothing])
      assert.deepEqual(failed, {});
    assert.ok(found.offline);
  },
);

test("An update replaces only the commit that Ducky knows", async () => {
  const { branches, first, one, remote, root } = pushing();
  const branch = name;
  push(one, firstPush(branch));
  const from = realAuthor.id(one);
  const onto = realAuthor.commitOn(root, "origin/main", "Below");
  const moved = await realGit.replayOnto(root, {
    ...{ start: first, head: from, onto },
  });
  const to = "commit" in moved ? moved.commit : assert.fail();
  const ask = (more: object = {}) =>
    realGit.pushOver(root, { ...{ branch, from, onto, to }, ...more });
  // Its hook would run for every push.
  writeFileSync(join(root, ".git/hooks/pre-push"), "#!/bin/sh\nexit 1\n", {
    mode: 0o755,
  });
  run(root, "tag", "-a", "-m", "One", "one", to);
  run(root, "config", "push.followTags", "true");
  const theirs = realAuthor.commitOn(one, "HEAD", "Theirs");
  run(one, "push", "--no-verify", "origin", `${theirs}:refs/heads/${branch}`);
  await assert.rejects(ask(), /stale info/);
  assert.deepEqual(await branches(), { main: first, [branch]: theirs });
  run(remote, "update-ref", "refs/heads/" + branch, from);
  for (const wrong of ["main", "develop"])
    await assert.rejects(ask({ branch: wrong }), /only the branch of a task/);
  await assert.rejects(ask({ from: "" }), /only the branch of a task/);
  assert.deepEqual(await branches(), { main: first, [branch]: from });
  await ask();
  assert.deepEqual(await branches(), { main: first, [branch]: to });
  // The same again, as after a crash.
  await ask();
  assert.deepEqual(await branches(), { main: first, [branch]: to });
  assert.equal(run(remote, "tag"), "");
  // The worktree of the task did not move.
  assert.equal(realAuthor.id(one), from);
});

test("A merge commit with the solution of a conflict is never pushed over", async () => {
  const { branches, first, one, root } = pushing();
  const write = (text: string) => writeFileSync(join(one, "line"), text);
  const save = (text: string, title: string) => {
    write(text);
    realAuthor.add(one);
    return realAuthor.commit(one, title);
  };
  push(one, firstPush(name));
  const from = realAuthor.id(one);
  realAuthor.checkout(one, { detach: first });
  const theirs = save("theirs\n", "Theirs");
  realAuthor.checkout(one, "ducky/1");
  save("ours\n", "Ours");
  assert.throws(() => run(one, "merge", theirs));
  const to = save("both\n", "Solve it");
  await assert.rejects(
    realGit.pushOver(root, { branch: name, from, to, onto: first }),
    /merge commit/,
  );
  assert.deepEqual(await branches(), { main: first, [name]: from });
  assert.equal(realAuthor.id(one), to);
  assert.equal(readFileSync(join(one, "line"), "utf8"), "both\n");
});
