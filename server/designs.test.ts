import "../testing/setup.ts";
import { onGitHub, taskId, uuid, unfilled } from "./workflows.fixture.ts";
import { file, kindOf, refused, studio, type Form } from "./designs.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileBlank } from "../shared/designs.ts";
import { launchBranch } from "../shared/launch.ts";
import { NotStarted } from "./refusal.ts";

for (const tool of ["paseo", "orca"] as const)
  test(`A task starts with a design in ${tool}, and its approval starts the builder in the same worktree`, async (t) => {
    const s = await studio(t, { tool, settings: { openPR: true } });
    const { request, build } = await s.start();
    const branch = launchBranch(build.requestId);
    const [asked] = s.state.started;
    assert.equal(asked.prompt, request.prompt.replaceAll(fileBlank, file));
    assert.match(asked.prompt, /Write the design in `specs\/issue-1\.md`/);
    // The pull request needs the branch of the builder.
    assert.equal(memory.branchOf(s.tree), branch);
    assert.deepEqual(await s.shown(), [
      {
        ...{ id: request.requestId, projectId: s.project.id, taskId },
        ...{ title: "Issue 1", path: file, state: { kind: "working" } },
        createdAt: (await s.shown())[0].createdAt,
        designer: {
          agentId: s.agent(request.requestId),
          botId: uuid(7),
          orchestrator: tool,
        },
        builder: { requestId: build.requestId, botId: uuid(1) },
        ...{ checks: [], decides: "you" },
      },
    ]);
    assert.match((await s.detail()).blocked!, /designer is working/);
    // Nothing of the workflow starts with the designer.
    assert.deepEqual((await s.read()).workflows!.runs, []);

    s.write("# Plan\n\nKeep it small.\n");
    assert.deepEqual(await s.status(), []);
    refused(await s.approve(), 409, /designer is working/);
    s.rest();
    const ready = await s.detail();
    assert.deepEqual(ready.design.state, {
      ...{ kind: "review", words: 5, version: ready.now!.version },
    });
    assert.equal(ready.now!.text, "# Plan\n\nKeep it small.\n");
    assert.equal(ready.file, join(s.tree, file));
    assert.deepEqual([ready.blocked, ready.notes], [undefined, []]);
    // Time alone approves nothing.
    s.pass(600);
    await s.observe();
    await s.observe();
    assert.equal(s.state.started.length, 1);

    const answers = await Promise.all([s.approve(), s.approve()]);
    assert.deepEqual(
      answers.map((a) => [a.status, a.body.assignment.requestId]),
      [
        [200, build.requestId],
        [200, build.requestId],
      ],
    );
    assert.equal(s.builds().length, 1);
    assert.equal(
      unfilled(s.builds()[0].prompt),
      build.prompt.replaceAll(fileBlank, file),
    );
    assert.match(build.prompt, /^Build the approved design/);
    const { assignment } = answers[0].body;
    assert.equal(assignment.workspaceId, s.tree);
    assert.ok(!assignment.planned && !assignment.workflow);
    assert.equal(s.state.workspaces.length, 2);
    const { approved, design, blocked } = await s.detail();
    assert.equal(design.state.kind, "approved");
    assert.equal(approved!.text, ready.now!.text);
    assert.equal(blocked, undefined);

    // The workflow begins with the builder, and finds its pull request on the branch.
    const run = await s.run();
    assert.deepEqual(
      [run.id, run.createdAt, run.state.kind],
      [build.requestId, assignment.createdAt, "waiting"],
    );
    memory.commit(s.tree, "Build");
    s.end(s.agent(build.requestId));
    await s.observe();
    assert.deepEqual(
      s.state.sent.map((sent) => sent.id),
      [s.agent(build.requestId)],
    );
    s.end(s.agent(build.requestId));
    s.openPull(build);
    await s.observe();
    assert.equal(await s.at(), "waiting review");
    assert.equal(
      s.state.started.at(-1)!.requestId,
      build.workflow!.review![0].requestId,
    );
  });

test("Without the workflow, the approval still starts the builder with a direction in the design", async (t) => {
  const s = await studio(t, { settings: { on: false } });
  const { request, build } = await s.designed(
    s.form({ instructions: "Use the list that exists." }),
  );
  assert.match(request.prompt, /Start from the direction/);
  assert.equal((await s.approve()).status, 200);
  assert.equal(
    unfilled(s.builds()[0].prompt),
    build.prompt.replace(fileBlank, file),
  );
  assert.deepEqual((await s.read()).workflows!.runs, []);
});

test("An unknown design is not found", async (t) => {
  const s = await studio(t);
  assert.equal((await s.get("designs/" + uuid(99))).status, 404);
  assert.equal((await s.send({ type: "stop", id: uuid(99) })).status, 404);
  assert.equal((await s.send({ type: "approve", id: uuid(99) })).status, 400);
});

test("Only the form of a design can start its two launches", async (t) => {
  const s = await studio(t);
  const { request, build } = s.form();
  for (const launch of [request, build]) {
    refused(await s.post("launch", launch), 400, /from the form of a task/);
    const condition = { type: "task", id: "example/app#2" };
    assert.equal(
      (await s.post("plans", { type: "create", request: launch, condition }))
        .status,
      400,
    );
  }
  assert.equal(s.state.started.length, 0);
});

test("A start that cannot end with the builder is refused before the designer works", async (t) => {
  const s = await studio(t);
  const tries: [number, RegExp, Form][] = [
    [409, /need the same tool/, s.form({ orchestrator: "orca" })],
    [400, /account for the builder/, s.form({}, { account: undefined })],
    [400, /Check the designer/, s.form({}, { design: undefined })],
    [400, /Check the designer/, s.form({}, { taskId: "example/app#2" })],
    [400, /Check the designer/, s.form({ profile: "auto" })],
    [400, /Check the designer/, s.form({ worktreeId: s.root })],
    [409, /prompt would now be different/, s.form({}, { taskId })],
    [
      409,
      /bot changed/,
      s.form({}, { bot: { id: uuid(1), instructions: "" } }),
    ],
    [
      409,
      /bot changed/,
      s.form({ design: { kind: "write", format: "Two lines." } }),
    ],
    [409, /ID was already used/, s.form({ requestId: uuid(50) })],
  ];
  tries[6][2].build.prompt += " More.";
  tries[9][2].build = s.approved({
    requestId: uuid(50),
    design: { kind: "follow" },
  });
  for (const [status, reason, form] of tries)
    refused(await s.send(form), status, reason);
  assert.equal(s.state.started.length, 0);
  assert.deepEqual(await s.shown(), []);
  assert.deepEqual((await s.read()).assignments, []);
});

test("Nothing stays of a design whose designer did not start, and the earlier one goes on", async (t) => {
  const s = await studio(t, { tool: "orca" });
  await s.designed();
  const [first] = await s.shown();
  s.state.queue = () => Promise.reject(new NotStarted("Not now."));
  refused(await s.send(s.form()), 409, /Not now/);
  s.state.queue = undefined;
  assert.deepEqual(await s.shown(), [first]);
  // Another one for the same task takes its place.
  const old = s.ids.design;
  await s.start();
  assert.deepEqual(
    (await s.shown()).map((d) => d.id),
    [s.ids.design],
  );
  s.ids = { ...s.ids, design: old };
  assert.equal(await kindOf(s), "stopped");
});

test("The answer to a start can be asked again", async (t) => {
  const s = await studio(t);
  const form = s.form();
  const [one, two] = await Promise.all([s.send(form), s.send(form)]);
  assert.deepEqual([one.status, two.status], [200, 200]);
  assert.equal(one.body.assignment.requestId, two.body.assignment.requestId);
  assert.equal(s.state.started.length, 1);
  refused(
    await s.send({ ...form, build: s.form().build }),
    409,
    /ID was already used/,
  );
});

test("Git ignores the whole folder once, and never through a file of the project", async (t) => {
  const s = await studio(t);
  writeFileSync(join(s.root, ".git/info/exclude"), "mine");
  await s.designed();
  assert.deepEqual(s.rules(), ["mine", "/specs/"]);
  await s.start(
    s.form({ taskId: "example/app#2" }, { taskId: "example/app#2" }),
  );
  assert.deepEqual(s.rules(), ["mine", "/specs/"]);
});

test("Nothing is added when the project ignores the folder", async (t) => {
  const ignore = (path: string) =>
    writeFileSync(join(path, ".gitignore"), "specs/\n");
  const s = await studio(t, { prepare: ignore });
  ignore(s.root);
  await s.designed();
  assert.deepEqual(s.rules(), []);
  assert.equal(await kindOf(s), "review");
});

test("Git ignores only the file of the design when the project has others, and its name is free", async (t) => {
  const s = await studio(t, {
    prepare(path) {
      mkdirSync(join(path, "specs"));
      for (const name of ["Issue-1.md", "issue-1-2.md"])
        writeFileSync(join(path, "specs", name), "Of the team.");
    },
  });
  await s.start();
  assert.deepEqual(s.rules(), ["/specs/issue-1-3.md"]);
  const [design] = await s.shown();
  assert.equal(design.path, "specs/issue-1-3.md");
  s.write("The plan.", design.path);
  s.rest();
  assert.equal((await s.detail()).blocked, undefined);
  s.write("Another file.", "specs/notes.md");
  assert.match((await s.detail()).blocked!, /also changed specs\/notes\.md\./);
});

test("A rule that includes the folder prevents the start, or the builder when only the worktree has it", async (t) => {
  const include = (path: string) =>
    writeFileSync(join(path, ".gitignore"), "!specs/\n!specs/**\n");
  const s = await studio(t, { prepare: include });
  include(s.root);
  refused(await s.send(s.form()), 409, /rule of this project .*\.gitignore/);
  assert.equal(s.state.started.length, 0);
  rmSync(join(s.root, ".gitignore"));
  await s.designed();
  refused(await s.approve(), 409, /rule of this project/);
  assert.equal(s.builds().length, 0);
  // It is not written again at each look.
  assert.deepEqual(s.rules(), ["/specs/"]);
});

test("A project whose specs is a file starts no design", async (t) => {
  const s = await studio(t, {
    prepare: (path) => writeFileSync(join(path, "specs"), "A file."),
  });
  refused(await s.send(s.form()), 409, /has a file named specs/);
  assert.equal(s.state.started.length, 0);
});

test("A designer that ended without a design that Ducky can show leaves the choice to the owner", async (t) => {
  const s = await studio(t);
  await s.start();
  s.rest();
  const secret = join(s.root, "secret.md");
  writeFileSync(secret, "Private.");
  const path = join(s.tree, file);
  const clean = () => rmSync(join(s.tree, "specs"), { recursive: true });
  const cases: [string, RegExp, () => void][] = [
    ["no folder", /has no file specs\/issue-1\.md/, () => {}],
    ["an empty file", /is empty/, () => s.write(" \n")],
    [
      "a link",
      /issue-1\.md is a link/,
      () => {
        mkdirSync(join(s.tree, "specs"));
        symlinkSync(secret, path);
      },
    ],
    [
      "a folder that is a link",
      /folder specs is a link/,
      () => {
        writeFileSync(join(s.root, "issue-1.md"), "Private.");
        symlinkSync(s.root, join(s.tree, "specs"));
      },
    ],
    [
      "a folder in its place",
      /is not a file/,
      () => mkdirSync(path, { recursive: true }),
    ],
    ["a large file", /larger than 64 KB/, () => s.write("a".repeat(65_537))],
    ["a file that is not text", /not a text file/, () => s.write("a\0b")],
    [
      "bytes that are not text",
      /not a text file/,
      () => {
        s.write("");
        writeFileSync(path, Buffer.from([0xff, 0xfe, 0x41]));
      },
    ],
  ];
  for (const [name, reason, make] of cases) {
    make();
    const { design, now } = await s.detail();
    assert.ok(design.state.kind === "missing", name);
    assert.match(design.state.reason, reason, name);
    assert.equal(now, undefined, name);
    if (name !== "no folder") clean();
  }
  s.write("a".repeat(65_536));
  assert.equal(await kindOf(s), "review");
  clean();
  refused(await s.approve("a".repeat(64)), 409, /has no file/);
  assert.equal(s.state.started.length, 1);
  const { build } = s.ids;
  const answer = await s.skip();
  assert.equal(answer.body.assignment.requestId, build);
  const [asked] = s.builds();
  assert.match(asked.prompt, /ended without a design, so work from the task/);
  assert.doesNotMatch(asked.prompt, /specs\//);
  assert.equal(await kindOf(s), "skipped");
  assert.equal((await s.skip()).body.assignment.requestId, build);
  assert.equal(s.builds().length, 1);
  refused(await s.approve("a".repeat(64)), 409, /already started/);
  // The workflow goes on without a design.
  assert.equal((await s.run()).id, build);
});

test("The builder waits until the worktree has only the design", async (t) => {
  const s = await studio(t);
  await s.designed();
  const blocked = async (reason: RegExp) => {
    const { blocked, now } = await s.detail();
    assert.match(blocked ?? "", reason);
    refused(await s.approve(now?.version ?? "a".repeat(64)), 409, reason);
    refused(await s.skip(), 409, reason);
    assert.equal(await kindOf(s), "review");
  };
  for (const n of [1, 2, 3, 4, 5, 6, 7])
    writeFileSync(join(s.tree, `file ${n}`), "");
  await blocked(/also changed file 1, .*, file 5 and 2 more\. Undo/);
  memory.add(s.tree);
  memory.commit(s.tree, "Too early");
  await blocked(/made a commit/);
  memory.reset(s.tree, "origin/main");
  memory.checkout(s.tree, { create: "elsewhere" });
  await blocked(/not on its branch any more/);
  memory.checkout(s.tree, launchBranch(s.ids.build));
  s.state.agents.push({
    ...s.state.agents[0],
    ...{ id: "guest", status: "running", launchId: undefined },
  });
  await blocked(/Another agent works/);
  s.state.agents.pop();
  assert.equal((await s.detail()).blocked, undefined);
  assert.equal(s.builds().length, 0);
});

for (const shares of [true, false])
  test(`Without a code service, a design is built in a folder that shares ${shares ? "a" : "no"} commit with its origin`, async (t) => {
    const s = await studio(t, {
      home: {
        ...onGitHub,
        tasks: () => ({ tracker: "asana", kind: "project", id: "7" }),
        idOf: (n) => String(100 + n),
        without: { code: "none" },
      },
    });
    if (shares) memory.reset(s.root, "origin/main");
    memory.commit(s.root, "Only on this Mac");
    await s.designed();
    memory.commit(s.github, "Only on origin");
    memory.fetch(s.root);
    assert.equal((await s.detail()).blocked, undefined);
    const start = memory.id(s.tree);
    memory.commit(s.tree, "Too early");
    assert.match((await s.detail()).blocked ?? "", /made a commit/);
    memory.reset(s.tree, start);
    assert.equal((await s.approve()).status, 200);
    // Its builder commits on this Mac, and the review starts there.
    const author = s.agent(s.ids.build);
    s.write("Done.", "app.ts");
    s.end(author);
    await s.observe();
    memory.add(s.tree);
    const commit = memory.commit(s.tree, "Work");
    s.state.answers[author] = "Ready for review: " + commit;
    s.end(author);
    await s.observe();
    const { local, steps } = await s.run();
    assert.deepEqual([local?.stays, local?.commit], [true, commit]);
    assert.ok(steps.find((step) => step.id === "review")?.requestId);
    assert.deepEqual(s.state.merges, []);
  });

test("A design that changed since the page showed it starts nothing", async (t) => {
  const s = await studio(t, { tool: "orca" });
  await s.designed();
  const { now } = await s.detail();
  s.write("Another plan.");
  refused(await s.approve(now!.version), 409, /changed since the page showed/);
  // Also when it changes while the start waits for its turn.
  s.state.queue = async () => s.write("A third plan.");
  refused(await s.approve(), 409, /changed just now/);
  s.state.queue = undefined;
  assert.equal(s.builds().length, 0);
  assert.equal(await kindOf(s), "review");
  assert.deepEqual((await s.read()).workflows!.runs, []);
  assert.equal((await s.approve()).status, 200);
  assert.equal((await s.detail()).approved!.text, "A third plan.");
});

test("After a restart, a design still waits, and an approval that started nothing does not count", async (t) => {
  const s = await studio(t);
  await s.designed();
  await s.observe();
  const { now } = await s.detail();
  // Ducky stopped between the decision and the start.
  await s.restart(() =>
    s.sql(
      "UPDATE designs SET record=json_set(record, '$.end', json(?))",
      JSON.stringify({
        ...{ kind: "approved", at: new Date().toISOString() },
        ...now,
      }),
    ),
  );
  await s.observe();
  assert.equal(await kindOf(s), "review");
  assert.equal(s.builds().length, 0);
  assert.equal((await s.approve()).status, 200);
  await s.restart();
  assert.equal((await s.approve(now!.version)).status, 200);
  assert.equal(s.builds().length, 1);
  assert.equal(await kindOf(s), "approved");
});

test("A start of the builder without an answer is not repeated", async (t) => {
  const s = await studio(t);
  await s.designed();
  s.state.answer = () => Promise.reject(Error("private"));
  const { now } = await s.detail();
  const { body } = await s.approve();
  assert.equal(body.assignment.status, "uncertain");
  s.state.answer = undefined;
  await s.approve(now!.version);
  assert.equal(s.builds().length, 1);
  assert.equal(await kindOf(s), "approved");
});

test("A stopped design starts nothing, and its worktree stays", async (t) => {
  const s = await studio(t);
  await s.designed();
  const { now } = await s.detail();
  assert.deepEqual((await s.send({ type: "stop", id: s.ids.design })).body, {
    ok: true,
  });
  assert.equal(await kindOf(s), "stopped");
  refused(await s.approve(now!.version), 409, /was stopped/);
  refused(await s.skip(), 409, /was stopped/);
  assert.equal((await s.send({ type: "stop", id: s.ids.design })).status, 200);
  assert.equal(s.builds().length, 0);
  assert.equal(readFileSync(join(s.tree, file), "utf8"), now!.text);
});

test("A change after the approval waits for the owner, and only replaces the copy", async (t) => {
  const s = await studio(t);
  await s.designed();
  const { now: first } = await s.detail();
  await s.approve();
  refused(await s.send({ type: "stop", id: s.ids.design }), 409, /already/);
  refused(await s.skip(), 409, /already/);
  s.write("The second plan.");
  const [design] = await s.shown();
  assert.ok(design.state.kind === "approved" && design.state.changed);
  const { approved, now } = await s.detail();
  assert.deepEqual(
    [approved!.text, now!.text],
    [first!.text, "The second plan."],
  );
  refused(await s.approve("a".repeat(64)), 409, /changed since the page/);
  assert.deepEqual(await s.approve(), { status: 200, body: { ok: true } });
  const { approved: second, design: after } = await s.detail();
  assert.equal(second!.text, "The second plan.");
  assert.ok(after.state.kind === "approved" && !after.state.changed);
  // Nobody tells the builder.
  assert.equal(s.builds().length, 1);
  assert.deepEqual(s.state.sent, []);
  // The copy stays when the worktree goes.
  memory.removeWorktree(s.root, s.tree);
  s.state.workspaces.pop();
  s.state.agents = [];
  const last = await s.detail();
  assert.equal(last.approved!.text, "The second plan.");
  assert.deepEqual([last.now, last.file], [undefined, undefined]);
  assert.equal(last.design.state.kind, "approved");
});

test("A new version waits until the designer is done, and its worktree waits for the owner", async (t) => {
  const s = await studio(t);
  await s.designed();
  await s.approve();
  s.end(s.agent(s.ids.build));
  s.pass(30 * 24 * 60);
  assert.doesNotMatch((await s.row()).note ?? "", /approved/);
  s.set(s.agent(s.ids.design), { status: "running" });
  s.write("# Half of");
  assert.match((await s.detail()).blocked!, /designer is working/);
  refused(await s.approve(), 409, /designer is working/);
  assert.match((await s.detail()).approved!.text, /Keep it small/);
  s.rest();
  s.pass(30 * 24 * 60);
  const row = await s.row();
  assert.deepEqual([row.group, row.removable], ["waiting", false]);
  assert.match(row.note, /issue-1\.md changed after you approved it/);
  assert.equal((await s.detail()).blocked, undefined);
  assert.equal((await s.approve()).status, 200);
  assert.doesNotMatch((await s.row()).note ?? "", /approved/);
});

test("A message from Ducky is work of the designer, before and after the approval", async (t) => {
  const s = await studio(t);
  await s.designed();
  await s.observe();
  const message = async () => {
    const { workflow: _, ...request } = s.approved({
      profile: "architect",
      existingAgentId: s.agent(s.ids.design),
      bot: undefined,
      account: undefined,
      instructions: "Say more.",
    });
    const { status, body } = await s.post("launch", request);
    assert.equal(status, 200, JSON.stringify(body));
    s.write("# Half of");
  };
  await message();
  assert.equal(await kindOf(s), "working");
  refused(await s.approve(), 409, /designer is working/);
  await s.observe();
  s.rest();
  await s.observe();
  assert.equal(await kindOf(s), "review");
  assert.deepEqual(await s.news(), ["design-ready", "design-ready"]);
  s.write("The second plan.");
  assert.equal((await s.approve()).status, 200);
  s.end(s.agent(s.ids.build));
  await message();
  refused(await s.approve(), 409, /designer is working/);
  assert.equal((await s.detail()).approved!.text, "The second plan.");
});

test("A builder without a design gets the direction of the owner", async (t) => {
  const s = await studio(t);
  const direction = "Never use the network.";
  await s.start(s.form({ instructions: direction }));
  s.rest();
  assert.equal((await s.skip()).status, 200);
  const [{ prompt }] = s.builds();
  assert.match(prompt, /^Implement the task/);
  assert.match(prompt, /work from the task/);
  assert.ok(prompt.endsWith("The direction of the owner:\n" + direction));
});

test("A direction that would not fit in the prompt of the builder starts nothing", async (t) => {
  const s = await studio(t);
  const long = "a".repeat(4096);
  const bot = { id: uuid(1), instructions: long };
  await s.save({ ...s.bots[0], instructions: long });
  const form = s.form({ instructions: "b".repeat(4000) }, { bot });
  refused(await s.send(form), 400, /direction is \d+ characters too long/);
  assert.equal(s.state.started.length, 0);
});

test("Ignored files are named wherever they are, except those of the main checkout", async (t) => {
  const s = await studio(t, {
    prepare: (path) =>
      writeFileSync(
        join(path, ".gitignore"),
        "*.local\nnode_modules/\nbuild/\n",
      ),
  });
  const put = (root: string, path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  await s.designed();
  // A setup copies or installs these.
  for (const root of [s.root, s.tree]) {
    put(root, "same.local", "1");
    put(root, "node_modules/a.js", root);
  }
  assert.deepEqual((await s.detail()).notes, []);
  put(s.root, "edited.local", "1");
  put(s.tree, "edited.local", "2");
  put(s.tree, "src/config.local", "1");
  put(s.tree, "build/out.js", "1");
  s.write("More.", "specs/notes.md");
  const { notes, blocked } = await s.detail();
  assert.equal(blocked, undefined);
  assert.equal(notes.length, 1);
  for (const name of ["edited.local", "src/", "build/", "specs/notes.md"])
    assert.ok(notes[0].includes(name), name);
  assert.doesNotMatch(notes[0], /same|node_modules/);
});

test("An approved file that Ducky cannot show any more says so, without a choice", async (t) => {
  const s = await studio(t);
  await s.designed();
  await s.approve();
  rmSync(join(s.tree, file));
  const { state } = (await s.detail()).design;
  assert.ok(state.kind === "approved" && !state.changed);
  assert.match(state.note!, /not the approved one any more.* has no file/);
});

test("A designer that failed is a failure, also with a file", async (t) => {
  const s = await studio(t);
  await s.start();
  await s.observe();
  s.write("# Half of");
  s.end(s.agent(s.ids.design), { status: "failed" });
  await s.observe();
  await s.observe();
  const { state } = (await s.detail()).design;
  assert.ok(state.kind === "review" && state.failed);
  assert.deepEqual(await s.news(), ["agent-failed"]);
  const [news] = (await s.read()).activity!;
  assert.equal(news.item, "Design:" + s.ids.design);
  rmSync(join(s.tree, file));
  const { state: without } = (await s.detail()).design;
  assert.ok(without.kind === "missing" && without.failed);
});

test("Other files that Git ignores in the folder are named before the approval", async (t) => {
  const s = await studio(t);
  await s.designed();
  s.write("More.", "specs/other.md");
  s.write("", "specs/.DS_Store");
  const { notes, blocked } = await s.detail();
  assert.equal(blocked, undefined);
  assert.equal(notes.length, 1);
  assert.match(notes[0], /also has specs\/other\.md\. Git ignores it/);
});

test("Once the project has files in the folder, Git hides only the designs", async (t) => {
  const s = await studio(t);
  await s.designed();
  const first = s.tree;
  mkdirSync(join(s.github, "specs"));
  writeFileSync(join(s.github, "specs/team.md"), "Of the team.");
  memory.add(s.github);
  memory.commit(s.github, "team");
  memory.fetch(s.root);
  const other = { taskId: "example/app#2" };
  await s.start(s.form(other, other));
  await s.start(s.form(other, other));
  assert.deepEqual(s.rules().slice(0, 3), ["/specs/", "!/specs/", "/" + file]);
  // Not again at each start.
  assert.equal(s.rules().filter((rule) => rule === "!/specs/").length, 1);
  assert.deepEqual(await memory.git.uncommittedFiles(first), []);
  mkdirSync(join(s.root, "specs"));
  writeFileSync(join(s.root, "specs/mine.md"), "Mine.");
  assert.deepEqual(await memory.git.uncommittedFiles(s.root), [
    "specs/mine.md",
  ]);
});

test("A rule of the owner for the whole folder stays", async (t) => {
  const s = await studio(t, {
    prepare(path) {
      mkdirSync(join(path, "specs"));
      writeFileSync(join(path, "specs/team.md"), "Of the team.");
    },
  });
  writeFileSync(join(s.root, ".git/info/exclude"), "/specs/\n");
  await s.designed();
  assert.deepEqual(s.rules(), ["/specs/"]);
});

test("The copy of an approved design stays with its task when a later one is stopped", async (t) => {
  const s = await studio(t);
  await s.designed();
  await s.approve();
  assert.equal((await s.detail()).approved!.earlier, undefined);
  s.end(s.agent(s.ids.build));
  await s.start();
  await s.send({ type: "stop", id: s.ids.design });
  const [design] = await s.shown();
  assert.deepEqual([design.id, design.state.kind], [s.ids.design, "stopped"]);
  const { approved } = await s.detail();
  assert.ok(approved!.earlier);
  assert.match(approved!.text, /Keep it small/);
});

test("A design whose worktree is gone says so", async (t) => {
  const s = await studio(t);
  await s.designed();
  memory.removeWorktree(s.root, s.tree);
  s.state.workspaces.pop();
  s.state.agents = [];
  // A tool can list a new agent late.
  s.pass(5);
  const { blocked, design, file } = await s.detail();
  assert.ok(design.state.kind === "missing");
  assert.match(design.state.reason, /worktree of this design is gone/);
  assert.match(blocked!, /worktree of this design is gone/);
  assert.equal(file, undefined);
  refused(await s.skip(), 409, /is gone/);
});

test("The page names the bots that changed since the start, and the start keeps the choice", async (t) => {
  const s = await studio(t);
  const { build } = await s.designed();
  const [builder, reviewer] = s.bots;
  await s.save({ ...builder, name: "Cook", picture: "dog" });
  assert.deepEqual((await s.detail()).notes, []);
  await s.save({ ...builder, name: "Cook", instructions: "Be long." });
  await s.post("bots", { type: "delete", id: reviewer.id });
  const { notes, blocked } = await s.detail();
  assert.equal(blocked, undefined);
  assert.equal(notes.length, 2);
  assert.match(notes[0], /^Cook changed since .* keeps what you chose/);
  assert.match(notes[1], /^Bot 2 was deleted since /);
  assert.equal((await s.approve()).status, 200);
  assert.equal(
    unfilled(s.builds()[0].prompt),
    build.prompt.replace(fileBlank, file),
  );
  assert.deepEqual((await s.detail()).notes, []);
});

test("A tool that does not answer hides no design and starts nothing", async (t) => {
  const s = await studio(t);
  await s.designed();
  s.state.down = ["paseo"];
  const { design, blocked } = await s.detail();
  assert.deepEqual(design.state, {
    ...{ kind: "working", unread: true, note: "Ducky cannot check Paseo." },
  });
  assert.match(blocked!, /cannot check Paseo/);
  refused(await s.skip(), 502, /cannot check Paseo/);
  // Any tool can have an agent there.
  s.state.down = ["orca"];
  assert.equal(await kindOf(s), "review");
  refused(await s.approve(), 502, /could not check Orca/);
  s.state.down = [];
  s.state.hiding = ["paseo"];
  const hidden = (await s.shown())[0].state;
  assert.ok(hidden.kind === "working" && hidden.unread);
  s.state.hiding = [];
  assert.equal(s.builds().length, 0);
  assert.equal(await kindOf(s), "review");
});

test("The owner hears once that a design is ready, and again after new work", async (t) => {
  const s = await studio(t);
  await s.start();
  await s.observe();
  s.write("The plan.");
  s.rest();
  await s.observe();
  await s.observe();
  // The end of the designer is not another news.
  assert.deepEqual(await s.news(), ["design-ready"]);
  const [news] = (await s.read()).activity!;
  assert.deepEqual(
    [news.item, news.title],
    ["Design:" + s.ids.design, "Issue 1"],
  );
  s.state.down = ["paseo"];
  await s.observe();
  await s.restart();
  await s.observe();
  s.state.down = [];
  await s.observe();
  assert.deepEqual(await s.news(), ["design-ready"]);
  // The owner asks for a change in the conversation.
  s.set(s.agent(s.ids.design), { status: "running" });
  await s.observe();
  assert.equal(await kindOf(s), "working");
  s.set(s.agent(s.ids.design), { status: "waiting" });
  await s.observe();
  assert.match(
    (await s.detail()).blocked!,
    /waits for an answer or a permission/,
  );
  s.rest();
  await s.observe();
  assert.deepEqual(await s.news(), [
    "design-ready",
    "agent-waiting",
    "design-ready",
  ]);
  await s.approve();
  await s.observe();
  assert.equal((await s.news()).length, 3);
  // What it does after the decision is other work.
  s.pass(1);
  s.set(s.agent(s.ids.design), { status: "running" });
  await s.observe();
  s.rest();
  await s.observe();
  assert.equal((await s.news()).at(-1), "agent-finished");
});

test("Without a click, the worktree of a design is never offered for removal", async (t) => {
  const s = await studio(t);
  await s.designed();
  // Also when it was active in the last week.
  const before = await s.row();
  assert.deepEqual([before.group, before.removable], ["waiting", false]);
  assert.match(before.note, /no approval yet/);
  s.pass(30 * 24 * 60);
  s.state.agents = [];
  assert.equal((await s.row()).removable, false);
  assert.match((await s.row()).note, /no approval yet/);
  await s.send({ type: "stop", id: s.ids.design });
  assert.doesNotMatch((await s.row()).note ?? "", /design/);
});

test("Orca shows the file in its worktree", async (t) => {
  const s = await studio(t, { tool: "orca" });
  await s.designed();
  const open = () => s.send({ type: "open", id: s.ids.design });
  assert.deepEqual(await open(), { status: 200, body: { ok: true } });
  assert.deepEqual(s.state.opened, [[s.tree, file]]);
  s.state.down = ["orca"];
  refused(await open(), 409, /Orca answered with an error/);
});

test("Paseo has no way to show a file", async (t) => {
  const s = await studio(t);
  await s.designed();
  refused(
    await s.send({ type: "open", id: s.ids.design }),
    409,
    /Paseo cannot open a file\. Open the designer in Paseo/,
  );
});

for (const tool of ["paseo", "orca"] as const)
  test(`A designer whose start ${tool} did not confirm is found later`, async (t) => {
    const s = await studio(t, { tool });
    s.state.answer = () => Promise.reject(Error("private"));
    const form = s.form();
    const { body } = await s.send(form);
    assert.equal(body.assignment.status, "uncertain");
    s.ids = {
      design: form.request.requestId,
      build: form.build.requestId,
    };
    s.tree = join(s.trees, s.ids.design);
    assert.equal(await kindOf(s), "working");
    s.write("The plan.");
    s.state.workspaces.push({
      ...{ path: s.tree, root: s.root, name: "New", handle: s.tree },
    });
    s.state.agents.push({
      ...{ id: "late", tool, provider: "codex", account: "codex" },
      ...{ title: "Work", parsableTitle: "", status: "done", unread: true },
      ...{ updatedAt: new Date().toISOString(), reusable: true },
      ...{ cwd: s.tree, path: s.tree },
      launchId: tool === "orca" ? s.ids.build : s.ids.design,
    });
    s.pass(1);
    const { design } = await s.detail();
    assert.deepEqual(
      [design.state.kind, design.designer.agentId],
      ["review", "late"],
    );
    s.state.answer = undefined;
    assert.equal((await s.approve()).status, 200);
    // Two agents of one branch are not mixed up.
    const { assignments } = await s.read();
    assert.deepEqual(
      assignments!.map((a) => a.agentId),
      [s.agent(s.ids.build), "late"],
    );
  });

for (const confirmed of [true, false])
  test(`A design on a branch with a number has its builder there, with a start that was ${confirmed ? "" : "not "}confirmed`, async (t) => {
    const s = await studio(t, { tool: "orca", settings: { openPR: true } });
    s.state.suffix = "-2";
    if (!confirmed) s.state.answer = () => Promise.reject(Error("private"));
    const form = s.form();
    assert.equal((await s.send(form)).status, 200);
    s.state.suffix = "";
    s.state.answer = undefined;
    s.ids = { design: form.request.requestId, build: form.build.requestId };
    s.tree = join(s.trees, s.ids.design);
    s.write("The plan.");
    if (confirmed) s.rest();
    else {
      s.state.workspaces.push({
        ...{ path: s.tree, root: s.root, name: "New", handle: s.tree },
      });
      s.pass(10);
    }
    const branch = launchBranch(s.ids.build) + "-2";
    assert.equal(memory.branchOf(s.tree), branch);
    assert.match((await s.row()).note, /no approval yet/);
    if (confirmed) {
      memory.checkout(s.tree, { create: "elsewhere" });
      const { blocked } = await s.detail();
      assert.ok(blocked!.includes(`Run git switch ${branch} there`), blocked);
      memory.checkout(s.tree, branch);
    }
    assert.equal((await s.detail()).blocked, undefined);
    assert.equal((await s.approve()).status, 200);
    const { assignments } = await s.read();
    const builder = assignments!.find((a) => a.requestId === s.ids.build)!;
    assert.equal(builder.workspaceId, s.tree);
    memory.commit(s.tree, "Build");
    s.state.answers[s.agent(s.ids.build)] = "The work is done.";
    s.end(s.agent(s.ids.build));
    await s.observe();
    assert.equal(await s.at(), "waiting open");
    assert.match(s.state.sent[0].prompt, new RegExp("is on `" + branch + "`"));
  });

test("The builder joins its designer when another worktree has the name that Ducky asked for", async (t) => {
  const s = await studio(t);
  const form = s.form();
  memory.addWorktree(s.root, join(s.trees, "other"), {
    ...{ create: launchBranch(form.build.requestId), from: "origin/main" },
  });
  s.state.suffix = "-2";
  await s.designed(form);
  s.state.suffix = "";
  assert.equal((await s.detail()).blocked, undefined);
  assert.equal((await s.approve()).body.assignment.workspaceId, s.tree);
});

test("An unconfirmed designer takes no worktree when two have a branch of its launch", async (t) => {
  const s = await studio(t, { tool: "orca" });
  s.state.answer = () => Promise.reject(Error("private"));
  const form = s.form();
  await s.send(form);
  s.state.answer = undefined;
  s.ids = { design: form.request.requestId, build: form.build.requestId };
  s.tree = join(s.trees, s.ids.design);
  s.write("The plan.");
  s.pass(10);
  const place = async () => {
    const { file, now } = await s.detail();
    return [file, now?.text];
  };
  assert.deepEqual(await place(), [join(s.tree, file), "The plan."]);
  memory.addWorktree(s.root, join(s.trees, "other"), {
    create: launchBranch(s.ids.build) + "-2",
    from: "origin/main",
  });
  assert.deepEqual(await place(), [undefined, undefined]);
});

test("A designer that was never listed keeps its worktree, and is not taken for the builder", async (t) => {
  const s = await studio(t, { tool: "orca" });
  s.state.answer = () => Promise.reject(Error("private"));
  const form = s.form();
  await s.send(form);
  s.state.answer = undefined;
  s.ids = { design: form.request.requestId, build: form.build.requestId };
  s.tree = join(s.trees, s.ids.design);
  s.write("The plan.");
  s.state.workspaces.push({
    ...{ path: s.tree, root: s.root, name: "New", handle: s.tree },
  });
  s.pass(10);
  const { note, removable, taskIds } = await s.row();
  assert.match(note, /no approval yet/);
  assert.deepEqual([removable, taskIds], [false, [taskId]]);
  assert.equal((await s.approve()).status, 200);
  const { assignments } = await s.read();
  assert.deepEqual(
    assignments!.map((a) => [a.requestId, a.agentId]),
    [
      [s.ids.build, s.agent(s.ids.build)],
      [s.ids.design, undefined],
    ],
  );
  // Orca gives both agents the launch ID of the branch.
  s.state.agents.push({
    ...s.state.agents.find((a) => a.id === s.agent(s.ids.build))!,
    ...{ id: "late", status: "done" },
  });
  const later = (await s.read()).assignments!;
  assert.equal(
    later.find((a) => a.requestId === s.ids.design)!.agentId,
    "late",
  );
});

test("A format that is too long is not saved", async (t) => {
  const s = await studio(t);
  const [long, format] = ["a".repeat(4096), "Write one line."];
  refused(
    await s.save({ ...s.designer, instructions: long, format: long + long }),
    400,
    /format of the design is \d+ characters too long/,
  );
  assert.equal((await s.save({ ...s.designer, format })).status, 200);
  const form = s.form({ design: { kind: "write", format } });
  await s.start(form);
  assert.match(s.state.started[0].prompt, /Write one line\./);
  assert.equal(
    (await s.save({ ...s.bots[0], format })).status,
    400,
    "Only a designer has a format",
  );
});
