import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { kindFor } from "../shared/schema/kinds.ts";
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  launchBranch,
  launchPrompt,
  worktreeReasons,
} from "../shared/launch.ts";
import {
  type ApprovedLaunch,
  type LaunchRequest,
} from "../shared/schema/launch.ts";
import { type ProfileId } from "../shared/schema/profiles.ts";
import { type OrchestratorId } from "../shared/schema/tools.ts";
import { type Workflow } from "../shared/schema/workflows.ts";
import { type Worktree } from "../shared/schema/worktrees.ts";
import { fillBlanks } from "../shared/workflows-steps.ts";
import { memory } from "./repositories.fixture.ts";
import {
  approvedPart,
  automatic,
  byHand,
  noteOf,
  reasonOf,
  review,
  taskId,
  thread,
  uuid,
  world,
  type World,
} from "./workflows.fixture.ts";

const tools = ["paseo", "orca"] as const;
const readers = ["reviewer", "perf-reviewer", "architecture-reviewer"] as const;

// A workflow whose reviewers do this. The third one does not post.
async function team(
  t: TestContext,
  uses: readonly ProfileId[],
  tool: OrchestratorId = "paseo",
  settings: Partial<Workflow> = {},
) {
  const ids = [2, 5, 6].slice(0, uses.length).map(uuid);
  const w = await world(t, { ...automatic, review: ids, ...settings }, tool);
  for (const [i, id] of ids.entries())
    w.bots.find((b) => b.id === id)!.kind = kindFor(uses[i]);
  await w.post("bots", { type: "save", bots: w.bots });
  return w;
}

// The worktree of the author, which has the branch of the pull request.
const treeOf = (w: World, { requestId }: ApprovedLaunch) =>
  join(w.trees, requestId);

const recordOf = async (w: World, request: ApprovedLaunch, place = 0) => {
  const { requestId } = request.workflow!.review![place];
  return (await w.read()).assignments!.find((a) => a.requestId === requestId)!;
};

// Where a reviewer works, and why not in the worktree of the pull request.
const placeOf = async (w: World, request: ApprovedLaunch, place = 0) => {
  const { apart, worktreeId } = await recordOf(w, request, place);
  return { apart, worktreeId };
};

const noteOfRun = async (w: World, { requestId }: ApprovedLaunch) => {
  const { state } = await w.run(requestId);
  return state.kind === "waiting" ? state.note : undefined;
};

const promptOf = (w: World, request: ApprovedLaunch, place = 0) =>
  w.state.started.find(
    (s) => s.requestId === request.workflow!.review![place].requestId,
  )!.prompt;

// Until the next check starts the reviewers.
async function opened(w: World, request: ApprovedLaunch) {
  w.write(request);
  await w.observe();
  w.end(w.agent(request.requestId));
  w.openPull(request);
  w.state.listed = true;
}

async function endReviews(w: World, request: ApprovedLaunch) {
  for (const [i] of request.workflow!.review!.entries())
    w.end(review(request, i));
  w.pass(3);
  await w.observe();
}

const resume = async (w: World) => {
  const { id } = await w.run();
  const { status } = await w.post("workflows", { type: "resume", id });
  assert.equal(status, 200);
  await w.observe();
};

const pause = (w: World, paused: boolean) =>
  w.post("plans", { type: "pause", paused });

// An agent that no launch of Ducky started.
const stranger = (
  w: World,
  path: string,
  tool: OrchestratorId,
  status: "running" | "waiting" = "running",
) =>
  w.state.agents.push({
    ...{ id: "stranger", tool, provider: "codex", title: "Other work" },
    ...{ parsableTitle: "", status, unread: false, reusable: true },
    ...{ updatedAt: new Date().toISOString(), cwd: path, path },
  });

for (const tool of tools)
  test(`Three reviewers in ${tool} that only read share the worktree, also after a planned author`, async (t) => {
    const w = await team(t, readers, tool);
    const first = await w.launch(w.approved({ taskId: "example/app#2" }, []));
    const other = await w.launch(w.approved({ taskId: "example/app#3" }, []));
    const request = w.approved();
    const { status } = await w.post("plans", {
      ...{ type: "create", request },
      condition: { type: "agent", id: w.agent(first.requestId) },
    });
    assert.equal(status, 200);
    w.write(first);
    w.openPull(first);
    // Ducky asks this one to open its pull request.
    w.write(other);
    w.pass(3);
    await w.observe();
    await opened(w, request);
    // The owner can archive the author once it ended.
    if (tool === "paseo") {
      const author = w.agent(request.requestId);
      w.pass(5);
      w.state.agents = w.state.agents.filter((a) => a.id !== author);
    }
    await w.observe();
    // The other agent has a place until it ends. The author has none any more.
    assert.equal(
      await noteOfRun(w, request),
      "3 of 3 agents are running on this Mac.",
    );
    w.end(w.agent(other.requestId));
    await w.observe();
    const { headRefOid } = w.state.pull!;
    for (const place of [0, 1, 2]) {
      assert.deepEqual(await placeOf(w, request, place), {
        ...{ worktreeId: treeOf(w, request), apart: undefined },
      });
      const prompt = promptOf(w, request, place);
      assert.match(prompt, /This worktree is shared\.\n/);
      assert.ok(prompt.includes(headRefOid!));
    }
    // The main checkout, and the worktrees of the three authors.
    assert.equal(w.state.workspaces.length, 4);
  });

// Each listing runs several commands of each tool.
for (const tool of tools)
  test(`In ${tool}, a reviewer lists the agents once more to share, and not to find out that it cannot`, async (t) => {
    const counts: Record<string, number> = {};
    for (const how of ["never shares", "cannot share", "shares"])
      await t.test(how, async (t) => {
        const use = how === "never shares" ? "tester" : "reviewer";
        const w = await team(t, [use], tool);
        const request = await w.launch();
        await opened(w, request);
        if (how === "cannot share")
          writeFileSync(join(treeOf(w, request), "new.txt"), "new");
        counts[how] = 0;
        const [listed] = w.services.orchestrators;
        const { inventory } = listed;
        listed.inventory = () => {
          counts[how]++;
          return inventory();
        };
        await w.observe();
        assert.equal(w.state.started.length, 2);
        const { worktreeId } = await placeOf(w, request);
        assert.equal(!!worktreeId, how === "shares");
      });
    const never = counts["never shares"];
    assert.deepEqual(
      [counts["cannot share"] - never, counts.shares - never],
      [0, 1],
    );
  });

test("A reviewer that runs code gets a new worktree, and the others share", async (t) => {
  const w = await team(t, ["tester", "reviewer"]);
  const request = await w.reviewing();
  const shared = { worktreeId: treeOf(w, request), apart: undefined };
  const own = { worktreeId: undefined, apart: undefined };
  assert.deepEqual(await placeOf(w, request), own);
  assert.deepEqual(await placeOf(w, request, 1), shared);
  assert.match(promptOf(w, request), /This isolated worktree starts at/);
  assert.equal(w.state.workspaces.length, 3);
});

const dirty = "It has uncommitted changes.";
const occupied = "An agent is working there.";
type Change = (w: World, tree: string, branch: string) => unknown;
const reasons: [string, OrchestratorId, string, Change][] = [
  [
    "is at another commit",
    ...(["paseo", worktreeReasons.behind] as const),
    (_, tree) => memory.commit(tree, "More"),
  ],
  [
    "has a file that is not tracked",
    ...(["orca", dirty] as const),
    (_, tree) => writeFileSync(join(tree, "new.txt"), "new"),
  ],
  [
    "has a change that is staged",
    ...(["paseo", dirty] as const),
    (_, tree) => {
      writeFileSync(join(tree, "new.txt"), "new");
      memory.add(tree);
    },
  ],
  [
    "has the agent of somebody else",
    ...(["orca", occupied] as const),
    (w, tree) => stranger(w, tree, "orca"),
  ],
  [
    "has an agent of another tool that waits",
    ...(["orca", occupied] as const),
    (w, tree) => stranger(w, tree, "paseo", "waiting"),
  ],
  [
    "is the main checkout",
    ...([
      "paseo",
      "The branch is in the main checkout of the project.",
    ] as const),
    (w, tree, branch) => {
      memory.checkout(tree, { detach: "HEAD" });
      memory.checkout(w.root, branch);
    },
  ],
  [
    "left the branch",
    ...(["paseo", "No worktree is on this branch."] as const),
    (_, tree) => memory.checkout(tree, { detach: "HEAD" }),
  ],
  [
    "is not known to the tool",
    ...(["orca", "Orca does not know this worktree."] as const),
    (w, tree) => {
      w.state.workspaces.find((p) => p.path === tree)!.only = "paseo";
    },
  ],
  [
    "cannot be checked in every tool",
    "paseo",
    "Ducky could not check Orca. Orca answered with an error. Check the local Orca app and CLI.",
    (w) => w.state.down.push("orca"),
  ],
  [
    "is in a list that Git cannot give",
    "paseo",
    "Ducky could not read this project's worktrees.",
    () => memory.fail(128, "worktrees"),
  ],
];

for (const [name, tool, reason, change] of reasons)
  test(`A reviewer gets a new worktree when the one of the pull request ${name}`, async (t) => {
    const w = await team(t, ["reviewer"], tool);
    const request = await w.launch();
    await opened(w, request);
    const undo = change(w, treeOf(w, request), launchBranch(request.requestId));
    if (typeof undo === "function") t.after(() => undo());
    const { body } = await w.get(
      `projects/${w.project.id}/worktree?pr=7&orchestrator=${tool}`,
    );
    assert.deepEqual(body, { reason });
    await w.observe();
    const own = { worktreeId: undefined, apart: reason };
    assert.deepEqual(await placeOf(w, request), own);
    assert.match(promptOf(w, request), /This worktree is new\.\n/);
    assert.equal(w.state.started.length, 2);
    assert.equal(w.state.workspaces.length, 3);
    await endReviews(w, request);
    assert.equal(await w.at(), "ready");
  });

test("A file that Git ignores changes nothing, before and after the reviews", async (t) => {
  const w = await team(t, ["reviewer", "perf-reviewer"]);
  const request = await w.launch();
  await opened(w, request);
  const tree = treeOf(w, request);
  mkdirSync(join(w.root, ".git/info"), { recursive: true });
  appendFileSync(join(w.root, ".git/info/exclude"), "/specs/\n");
  mkdirSync(join(tree, "specs"));
  writeFileSync(join(tree, "specs/design.md"), "A design");
  await w.observe();
  for (const place of [0, 1])
    assert.equal((await placeOf(w, request, place)).worktreeId, tree);
  writeFileSync(join(tree, "specs/design.md"), "Another design");
  await endReviews(w, request);
  assert.equal(await w.at(), "ready");
});

for (const how of ["with a message", "in its tool"])
  test(`A reviewer that got other work ${how} keeps the next one away`, async (t) => {
    const w = await team(t, ["reviewer", "perf-reviewer"]);
    const request = await w.launch();
    await opened(w, request);
    // Nothing starts between the two reviewers.
    w.state.answer = async () => void (await pause(w, true));
    await w.observe();
    assert.equal(w.state.started.length, 2);
    const first = review(request);
    w.end(first);
    if (how === "with a message")
      await byHand(w, "reviewer", w.tool, {
        ...{ existingAgentId: first, account: undefined },
      });
    else {
      await w.observe();
      w.set(first, { status: "running" });
    }
    w.state.answer = undefined;
    await pause(w, false);
    await w.observe();
    assert.deepEqual(await placeOf(w, request, 1), {
      ...{ worktreeId: undefined, apart: occupied },
    });
  });

test("A tester that works in this worktree keeps the next reviewer away", async (t) => {
  const w = await team(t, ["tester", "reviewer"]);
  const request = await w.launch();
  await opened(w, request);
  w.state.answer = async () => void (await pause(w, true));
  await w.observe();
  // An agent can work outside its own worktree.
  w.set(review(request), { cwd: treeOf(w, request) });
  w.state.answer = undefined;
  await pause(w, false);
  await w.observe();
  assert.deepEqual(await placeOf(w, request, 1), {
    ...{ worktreeId: undefined, apart: occupied },
  });
});

test("A worktree that is taken while Orca starts something else is not shared", async (t) => {
  const w = await team(t, ["reviewer"], "orca");
  const request = await w.launch();
  await opened(w, request);
  const tree = treeOf(w, request);
  w.state.queue = async () => {
    w.state.queue = undefined;
    stranger(w, tree, "paseo");
  };
  await w.observe();
  await w.observe();
  assert.deepEqual(await placeOf(w, request), {
    ...{ worktreeId: undefined, apart: occupied },
  });
  assert.equal(w.state.started.length, 2);
  assert.equal(await w.at(), "waiting review");
});

test("A reviewer that nobody confirmed keeps the next one away", async (t) => {
  const w = await team(t, ["reviewer", "perf-reviewer"], "orca");
  const request = await w.launch();
  await opened(w, request);
  w.state.answer = async () => {
    w.state.answer = undefined;
    throw Error("timed out");
  };
  await w.observe();
  assert.equal((await recordOf(w, request)).status, "uncertain");
  assert.equal((await placeOf(w, request, 1)).apart, occupied);
});

for (const first of ["reviewer", "owner"])
  test(`The ${first} takes the worktree first, and the other start does not join it`, async (t) => {
    const w = await team(t, ["reviewer"]);
    const request = await w.launch();
    await opened(w, request);
    const tree = treeOf(w, request);
    const pull = w.state.pull!;
    const form: LaunchRequest = {
      ...{ requestId: crypto.randomUUID(), orchestrator: "paseo" },
      ...{ projectId: w.project.id, provider: "codex", account: "codex" },
      ...{ instructions: "", profile: "reviewer", prNumber: pull.number },
      ...{ revision: pull.headRefOid, worktreeId: tree },
    };
    const prompt = launchPrompt(form, {
      ...{ agents: [], issues: [], errors: {}, tasks: [], prs: [pull] },
      projects: [w.project],
    });
    const byOwner = () => w.post("launch", { ...form, prompt });
    const starts = { reviewer: () => w.observe(), owner: byOwner };
    const last = first === "owner" ? "reviewer" : "owner";
    const answers: Record<string, unknown> = {};
    let other: Promise<void> | undefined;
    // Each of them asks once before its turn there.
    let questions = 2;
    // The last question before a start. The other one begins there, and has the time
    // to do all that nothing stops.
    const stop = memory.onAsk(async (name, cwd) => {
      if (name !== "uncommitted" || cwd !== tree || --questions) return;
      other = starts[last]().then((answer) => void (answers[last] = answer));
      await Promise.race([
        other,
        new Promise((resolve) => setTimeout(resolve, 300)),
      ]);
    });
    t.after(stop);
    answers[first] = await starts[first as "owner"]();
    await other;
    const here = w.state.agents.filter((a) => a.path === tree);
    // The author, and one of the two.
    assert.equal(here.length, 2);
    const { status, body } = answers.owner as Awaited<
      ReturnType<typeof byOwner>
    >;
    if (first === "owner") {
      assert.equal(status, 200, JSON.stringify(body));
      assert.equal((await placeOf(w, request)).apart, occupied);
    } else {
      assert.equal(status, 409);
      assert.equal(body.error, "Nothing was started. " + occupied);
      assert.equal((await placeOf(w, request)).worktreeId, tree);
    }
  });

test("While one reviewer works there, the author gets nothing and nobody can remove the worktree", async (t) => {
  const w = await team(t, ["reviewer", "perf-reviewer"]);
  const request = await w.reviewing();
  const tree = treeOf(w, request);
  const shown = async () => {
    const { body } = await w.get("worktrees");
    return (body.worktrees as Worktree[]).find((found) => found.id === tree)!;
  };
  const sent = w.state.sent.length;
  w.state.threads = [thread(501)];
  w.end(review(request));
  w.pass(3);
  await w.observe();
  assert.equal(await w.at(), "waiting review");
  assert.equal(w.state.sent.length, sent);
  // Nothing else would keep it.
  w.state.pullState = "MERGED";
  w.state.closed.push(taskId);
  const { note, removable } = await shown();
  assert.deepEqual([note, removable], [occupied, false]);
  w.end(review(request, 1));
  assert.equal((await shown()).note, undefined);

  w.state.pullState = "OPEN";
  w.state.closed = [];
  w.pass(3);
  await w.observe();
  assert.equal(w.state.sent.length, sent + 1);
});

const undoIt = "Look at it and undo this, then choose Resume.";
const changed = (what: string, next = undoIt) =>
  `The worktree of the pull request changed since the reviews started, so nothing was sent to the author. ${what} ${next}`;

// What a reviewer does in the worktree, and what undoes it.
const damages: [string, string, Change, Change][] = [
  [
    "changes files",
    "It has uncommitted changes in a.txt, b.txt, c.txt and 2 other files.",
    (_, tree) => {
      for (const name of ["a", "b", "c", "d", "e"])
        writeFileSync(join(tree, name + ".txt"), "new");
    },
    (_, tree) => {
      for (const name of ["a", "b", "c", "d", "e"])
        rmSync(join(tree, name + ".txt"));
    },
  ],
  [
    "makes a commit",
    "It is at another commit.",
    (_, tree) => memory.commit(tree, "More"),
    (w, tree) => memory.reset(tree, w.state.pull!.headRefOid!),
  ],
  [
    "goes to another branch",
    "It is on the branch other.",
    (_, tree) => memory.checkout(tree, { create: "other" }),
    (_, tree, branch) => memory.checkout(tree, branch),
  ],
  [
    "leaves the branch",
    "It is on no branch.",
    (_, tree) => memory.checkout(tree, { detach: "HEAD" }),
    (_, tree, branch) => memory.checkout(tree, branch),
  ],
];

for (const [name, what, change, undo] of damages)
  test(`A reviewer that ${name} stops the workflow until the owner undoes it`, async (t) => {
    const w = await team(t, ["reviewer", "perf-reviewer"]);
    const request = await w.reviewing();
    const place = [
      treeOf(w, request),
      launchBranch(request.requestId),
    ] as const;
    const sent = w.state.sent.length;
    w.state.threads = [thread(501)];
    change(w, ...place);
    // The check still comes after a restart.
    w.end(review(request));
    await w.observe();
    await w.restart();
    await endReviews(w, request);
    assert.equal(await w.at(), "stopped review");
    assert.equal(await reasonOf(w), changed(what));
    await resume(w);
    assert.equal(await reasonOf(w), changed(what));
    assert.equal(w.state.sent.length, sent);

    undo(w, ...place);
    await resume(w);
    assert.equal(await w.at(), "waiting fix");
    assert.equal(w.state.sent.length, sent + 1);
    assert.match(w.state.sent.at(-1)!.prompt, /501/);
    // The fix changes this worktree, as it must.
    memory.commit(place[0], "Fix");
    await w.observe();
    assert.equal(await w.at(), "waiting fix");
  });

for (const tool of tools)
  test(`The workflow waits while the author in ${tool} changes the worktree after the reviews`, async (t) => {
    const w = await team(t, ["reviewer"], tool);
    const request = await w.reviewing();
    const author = w.agent(request.requestId);
    const sent = w.state.sent.length;
    w.state.threads = [thread(501)];
    // The owner asks it for something in its tool.
    w.set(author, { status: "running" });
    const file = join(treeOf(w, request), "new.txt");
    writeFileSync(file, "new");
    await endReviews(w, request);
    assert.equal(await w.at(), "waiting review");
    assert.equal(await noteOf(w), "The agent that wrote the code is working.");
    // It can work, or not, while its tool does not answer.
    w.state.down.push(tool);
    await w.observe();
    assert.match(await w.at(), /^waiting/);
    w.state.down = [];
    w.end(author);
    w.pass(3);
    await w.observe();
    assert.equal(
      await reasonOf(w),
      changed("It has uncommitted changes in new.txt."),
    );
    assert.equal(w.state.sent.length, sent);
    rmSync(file);
    await resume(w);
    assert.equal(await w.at(), "waiting fix");
    assert.equal(w.state.sent.length, sent + 1);
  });

test("Another agent in a shared worktree does not take the places of its archived reviewers", async (t) => {
  const w = await team(t, readers, "paseo", { fix: uuid(3) });
  const request = await w.reviewing();
  w.state.threads = [thread(501)];
  await pause(w, true);
  await endReviews(w, request);
  const reviewers = readers.map((_, i) => review(request, i));
  w.state.agents = w.state.agents.filter((a) => !reviewers.includes(a.id));
  stranger(w, treeOf(w, request), "paseo");
  await pause(w, false);
  await w.observe();
  assert.equal(await noteOfRun(w, request), undefined);
  assert.equal(await w.at(), "waiting fix");
  assert.equal(
    w.state.started.at(-1)!.requestId,
    request.workflow!.fix!.requestId,
  );
});

for (const posts of [true, false])
  test(`Without a fix, a change stops a workflow whose reviewer ${posts ? "posts" : "does not post"} before it is ready`, async (t) => {
    const w = await team(t, ["reviewer"], "paseo", {
      ...{ review: [uuid(posts ? 2 : 6)], fix: undefined },
    });
    const request = await w.reviewing();
    const file = join(treeOf(w, request), "new.txt");
    writeFileSync(file, "new");
    await endReviews(w, request);
    assert.equal(
      await reasonOf(w),
      changed("It has uncommitted changes in new.txt."),
    );
    rmSync(file);
    await resume(w);
    assert.equal(await w.at(), "ready");
  });

test("A change by a reviewer that failed counts after the review of the owner", async (t) => {
  const w = await team(t, ["reviewer"]);
  const request = await w.reviewing();
  writeFileSync(join(treeOf(w, request), "new.txt"), "new");
  w.end(review(request), { status: "failed" });
  await w.observe();
  assert.match(await reasonOf(w), /The agent failed/);
  w.pass(1);
  const own = await byHand(w, "reviewer");
  await resume(w);
  w.end(w.agent(own.requestId));
  w.pass(3);
  await w.observe();
  assert.equal(
    await reasonOf(w),
    changed("It has uncommitted changes in new.txt."),
  );
});

test("What a fix that failed left there does not count as a change by a reviewer", async (t) => {
  const w = await team(t, ["reviewer"]);
  const request = await w.reviewing();
  w.state.threads = [thread(501)];
  await endReviews(w, request);
  assert.equal(await w.at(), "waiting fix");
  writeFileSync(join(treeOf(w, request), "new.txt"), "new");
  w.end(w.agent(request.requestId), { status: "failed" });
  await w.observe();
  assert.equal(await w.at(), "stopped fix");
  w.pass(1);
  const own = await byHand(w, "reviewer");
  await resume(w);
  w.end(w.agent(own.requestId));
  w.pass(3);
  await w.observe();
  assert.equal(await w.at(), "ready");
});

for (const question of ["worktrees", "uncommittedFiles"] as const)
  test(`The workflow waits while Git cannot answer ${question}, then goes on`, async (t) => {
    const w = await team(t, ["reviewer"]);
    const request = await w.reviewing();
    const sent = w.state.sent.length;
    w.state.threads = [thread(501)];
    const works = memory.fail(128, question);
    t.after(works);
    await endReviews(w, request);
    assert.equal(await w.at(), "waiting review");
    assert.equal(
      await noteOf(w),
      "Ducky cannot read the worktree of the pull request.",
    );
    assert.equal(w.state.sent.length, sent);
    works();
    await w.observe();
    assert.equal(await w.at(), "waiting fix");
    assert.equal(w.state.sent.length, sent + 1);
  });

for (const how of ["removes", "deletes the folder of"])
  test(`Somebody ${how} the worktree, and the workflow stops once`, async (t) => {
    const w = await team(t, ["reviewer"]);
    const request = await w.reviewing();
    const tree = treeOf(w, request);
    if (how === "removes") memory.removeWorktree(w.root, tree);
    else rmSync(tree, { recursive: true });
    await endReviews(w, request);
    assert.equal(
      await reasonOf(w),
      changed("It is gone.", "Choose Resume to continue without it."),
    );
    await resume(w);
    assert.equal(await w.at(), "ready");
  });

test("A commit that a reviewer pushes stops the workflow as any new commit", async (t) => {
  const w = await team(t, ["reviewer"]);
  const request = await w.reviewing();
  w.pull({ headRefOid: memory.commit(treeOf(w, request), "More") });
  await endReviews(w, request);
  assert.equal(
    await reasonOf(w),
    "The pull request has new commits since the review started.",
  );
});

test("A workflow from before the update starts its reviewers in new worktrees, with their prompts", async (t) => {
  const w = await team(t, ["reviewer"]);
  const request = await w.launch();
  const older =
    "Review pull request <number of the pull request> at <commit of the pull request>.";
  w.sql(
    "UPDATE workflowRuns SET record=json_set(record,'$.next.review[0].prompt',?)",
    older,
  );
  await opened(w, request);
  await w.observe();
  assert.deepEqual(await placeOf(w, request), {
    ...{ worktreeId: undefined, apart: undefined },
  });
  const known = { prNumber: 7, revision: w.state.pull!.headRefOid! };
  assert.equal(approvedPart(promptOf(w, request)), fillBlanks(older, known));
});
