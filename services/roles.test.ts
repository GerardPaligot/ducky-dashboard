import "../testing/setup.ts";
import "./sample.fixture.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { adapters } from "../server/adapters.ts";
import { createGate } from "../server/sources/gate.ts";
import { createPace } from "../server/sources/pace.ts";
import {
  type CodeReads,
  type TasksReads,
  type Tools,
} from "../server/sources/roles.ts";
import { type Read } from "../server/sources/run.ts";
import { fromOutside } from "../shared/outside.ts";
import { type Agent } from "../shared/schema/agents.ts";
import { pr } from "../shared/schema/pulls.ts";
import { task, taskId, taskSource } from "../shared/schema/tasks.ts";
import { agentOn, placeOn } from "../shared/places.ts";
import { linux, pretend } from "../server/computers/pretend.fixture.ts";
import { onComputer } from "../server/orchestrators/together.ts";
import { type AgentsCase, type Cases } from "./cases.fixture.ts";
import {
  agentServices,
  codeOf,
  codeServices,
  services,
  tasksIn,
  tasksOf,
  taskServices,
  toolOf,
} from "./index.ts";

// Every service of a role passes the same tests, with false commands. A new one needs its
// `cases.fixture.ts` only.

const cases = new Map<string, Cases>(
  await Promise.all(
    services.map(async ({ folder }): Promise<[string, Cases]> => {
      const file: { cases: Cases } = await import(
        `./${folder}/cases.fixture.ts`
      );
      return [folder, file.cases];
    }),
  ),
);

const silent = () =>
  Object.assign(Error("private"), { stderr: "error connecting to it" });

// One service whose command answers, says nothing, or counts.
function reading(folder: string, answers: Read, more?: Partial<Tools>) {
  const state = { down: false, asked: [] as string[][] };
  const read: Read = async (command, args, ...more) => {
    state.asked.push([command, ...args]);
    if (state.down) throw silent();
    return answers(command, args, ...more);
  };
  const reads = adapters.get(folder)!.create!({
    read,
    gate: createGate(),
    pace: createPace({ level: () => "normal" }),
    watched: (_, load) => load,
    linked: (load) => load,
    repositories: () => [],
    written: () => [],
    lists: {
      get: () => undefined,
      kept: () => undefined,
      keep: () => {},
      closedSince: () => new Set(),
      whyRefused: async () => undefined,
    },
    workspace: { get: () => undefined, save: () => {} },
    ...more,
  });
  return { state, reads };
}

const seconds = (t: TestContext, count: number) =>
  t.mock.timers.tick(count * 1000);

// A test cannot pass without its case.
const required = <T>(found: T | undefined, what: string): T => {
  assert.ok(found, what + " has no case");
  return found;
};

test("Each service has a case for each of its roles", () => {
  for (const service of services)
    assert.deepEqual(
      Object.keys(cases.get(service.folder)!).sort(),
      (["agents", "code", "tasks"] as const).filter((role) => service[role]),
      service.folder,
    );
});

test("No two services have the same ID, name of a notice or folder", () => {
  const errors = [
    ...agentServices().map((s) => s.id),
    ...taskServices().map((s) => s.errors),
    ...codeServices().flatMap((s) => [s.errors, s.account]),
  ];
  const ids = [
    ...agentServices().map((s) => s.id),
    ...taskServices().map((s) => s.id),
    ...codeServices().map((s) => s.id),
  ];
  for (const all of [errors, ids, services.map((s) => s.folder)])
    assert.equal(new Set(all).size, all.length, all.join());
});

for (const words of taskServices()) {
  const { folder, name } = words;
  const given = () => required(cases.get(folder)!.tasks, folder);
  const readsOf = () => {
    const { read, tools } = given();
    const { reads, state } = reading(folder, read, tools?.());
    return { state, tasks: reads.tasks as TasksReads };
  };
  // A service that reads its lists only so often answers from the last one until then.
  const later = (t: TestContext) => {
    if (!words.readEvery) return;
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    return () => seconds(t, words.readEvery! + 1);
  };

  test(`${name} reads the forms of its tasks and lists`, () => {
    const { home, id, missing, url } = given();
    assert.deepEqual(
      taskServices()
        .filter((s) => s.owns(id))
        .map((s) => s.folder),
      [folder],
    );
    assert.equal(tasksOf(id).folder, folder);
    assert.equal(tasksIn(home.tasks).folder, folder);
    for (const known of [id, missing])
      assert.ok(taskId.safeParse(known).success, known);
    for (const wrong of ["", " " + id, id + " ", id + "\n", id + ";"])
      assert.ok(!words.isId(wrong), JSON.stringify(wrong));
    const [tracker, ...parts] = words.toText(home.tasks).split(":");
    assert.equal(tracker, words.tracker);
    assert.deepEqual(taskSource.parse(words.fromText(parts)), home.tasks);
    assert.deepEqual(words.references(`See ${url}, and ${url}.`), [id]);
    assert.deepEqual(words.references("No link"), []);
    assert.ok(url.startsWith(words.home));
    assert.ok(words.words.link(home).url.startsWith(words.home));
    assert.ok(words.prompts.instruction(id).startsWith(words.prompts.read(id)));
    const listed = { id, title: "", url, projects: [] };
    const inList = home.tasks.id && [{ id: home.tasks.id, name: "" }];
    assert.ok(
      words.holds({ ...listed, ...(inList && { projects: inList }) }, home),
    );
  });

  test(`${name} gives its list, and what is of the owner`, async () => {
    const { home, id, url, page = url } = given();
    const { tasks } = readsOf();
    assert.equal(tasks.last(home), undefined);
    assert.equal(tasks.readAt(home), undefined);
    await tasks.check(home);
    const { listed } = await tasks.list(home);
    const found = task.parse(listed.find((l) => l.task.id === id)?.task);
    assert.equal(found.url, page);
    assert.ok(!found.completed);
    // Without them, the page says that Ducky could not read them.
    assert.ok(found.relations ?? listed.find((l) => l.task.id === id)?.related);
    assert.equal(typeof found.openSubtasks, "number");
    const own = await tasks.own(home, () => assert.fail("Nothing failed"));
    assert.ok(own.mine.has(id) && own.whole);
    assert.ok(tasks.last(home)!.some((t) => t.id === id));
    assert.ok(tasks.readAt(home));
  });

  test(`${name} tells a task that is not there from one it cannot read`, async (t) => {
    const wait = later(t);
    const { home, id, missing } = given();
    const { state, tasks } = readsOf();
    const first = await tasks.detail(id, home);
    assert.ok(first.digest);
    assert.equal((await tasks.detail(id, home)).digest, first.digest);
    assert.equal((await tasks.state(id))?.state, "open");
    assert.equal(await tasks.wrote(id), true);
    assert.equal(await tasks.hasOutside(id), false);
    assert.ok(Array.isArray(await tasks.linkedPulls(id)));
    assert.equal(await tasks.state(missing), undefined);
    wait?.();
    state.down = true;
    await assert.rejects(tasks.state(missing));
    await assert.rejects(tasks.state(id));
    await assert.rejects(tasks.detail(id, home));
    await assert.rejects(tasks.wrote(id));
    await assert.rejects(tasks.check(home));
  });

  test(`${name} says who wrote a task, from an answer of now`, async (t) => {
    const wait = later(t);
    const { home, id, missing } = given();
    const { state, tasks } = readsOf();
    const origin = await tasks.origin(id);
    // Only invited people can write there, so nobody has to be asked.
    if (origin === "inside") return;
    assert.ok(!fromOutside(origin));
    assert.equal(origin.digest, (await tasks.detail(id, home)).digest);
    const before = state.asked.length;
    wait?.();
    await tasks.origin(id);
    assert.ok(state.asked.length > before);
    await assert.rejects(tasks.origin(missing));
    wait?.();
    state.down = true;
    await assert.rejects(tasks.origin(id));
  });

  test(`${name} never gives an empty list instead of a failure`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const { home, id } = given();
    const silence = readsOf();
    silence.state.down = true;
    await assert.rejects(silence.tasks.list(home));
    await assert.rejects(silence.tasks.own(home, () => {}));

    // A page keeps the last answer and hears why. A change gets the failure.
    const { state, tasks } = readsOf();
    await tasks.list(home);
    state.down = true;
    const heard: unknown[] = [];
    for (let i = 0; i < 3; i++) {
      seconds(t, 1000);
      const { listed } = await tasks.list(home, (error) => heard.push(error));
      assert.ok(listed.some((l) => l.task.id === id));
      await new Promise(setImmediate);
    }
    assert.ok(heard.length);
    await assert.rejects(tasks.list(home));
    const said = tasks.explain(silent(), undefined, Date.now());
    assert.match(said, new RegExp(words.name));
    assert.doesNotMatch(said, /private|error connecting/);
  });
}

for (const words of codeServices()) {
  const { folder, name } = words;
  const given = () => required(cases.get(folder)!.code, folder);
  const readsOf = () => {
    const { read } = given();
    const { reads, state } = reading(folder, read);
    return { state, code: reads.code as CodeReads };
  };

  test(`${name} reads the forms of its repositories and pull requests`, () => {
    const { number, remote, repository } = given();
    assert.equal(words.atRemote(remote), repository);
    assert.equal(
      words.atRemote("git@elsewhere.test:example/app.git"),
      undefined,
    );
    assert.deepEqual(
      codeServices()
        .filter((s) => s.owns(repository))
        .map((s) => s.folder),
      [folder],
    );
    assert.equal(codeOf(repository).folder, folder);
    assert.ok(words.isRepository(repository));
    for (const wrong of ["", "app", repository + "/..", repository + " x"])
      assert.ok(!words.isRepository(wrong), wrong);
    const url = words.pull.url(repository, number);
    assert.ok(url.startsWith(words.home) && url.endsWith("/" + number));
    assert.ok(words.url(repository).startsWith(words.home));
    assert.ok(words.commitUrl(repository, "a").startsWith(words.home));
    const file = words.fileUrl(repository, "docs/a.md");
    assert.ok(file.startsWith(words.home) && file.endsWith("/docs/a.md"));
    assert.ok(words.pull.isUrl(url) && !words.pull.isUrl(url + "/files"));
    assert.equal(words.pull.repositoryOf(url), repository);
    assert.deepEqual(words.pull.references(`Look at ${url}.`), [url]);
    assert.ok(words.pull.isIn(`Look at ${url}.`));
    assert.ok(!words.pull.isIn("Look at nothing."));
    // Its pull request comes from the branch that was pushed, whatever its name is here.
    assert.ok(words.commands.openFrom("fix/total").includes(" fix/total"));
  });

  test(`${name} gives the pull requests of a repository`, async () => {
    const { branch, head, number, repository } = given();
    const { code } = readsOf();
    assert.equal(code.lastPulls(repository), undefined);
    const open = (await code.listPulls(repository)).find(
      (o) => o.pr.number === number,
    )!;
    pr.parse(open.pr);
    assert.ok(open.authored);
    assert.ok(code.lastPulls(repository)?.length);
    assert.ok(code.pullsReadAt(repository));

    // What each step of a workflow needs.
    const found = (await code.readOpenPR(repository, number))!;
    pr.parse(found);
    assert.deepEqual(
      {
        ...{ branch: found.branch, head: found.headRefOid },
        ...{ base: found.baseRefName, mine: found.mine },
        fork: found.isCrossRepository,
      },
      { branch, head, base: "main", mine: true, fork: false },
    );
    assert.ok(found.baseRefOid);

    const url = words.pull.url(repository, number);
    assert.equal(found.url, url);
    assert.equal(await code.readPRState(url), "OPEN");
    const outcomes = code.readOutcomes(repository, [number, branch]);
    for (const wanted of [number, branch])
      assert.deepEqual(
        (await outcomes.get(wanted)!).map((o) => [o.number, o.state]),
        [[number, "OPEN"]],
      );
    assert.deepEqual(await code.readBranch(repository, branch, head), {
      ...{ prNumber: number, pushed: true },
    });
    assert.equal(
      (await code.readFindings(repository, number, "", "fresh")).head,
      head,
    );
    assert.ok((await code.readCommenter(repository)).account);
    const { account, owner } = await code.readOwner(repository);
    assert.ok(account);
    assert.equal(
      owner.toLowerCase(),
      codeOf(repository).ownerOf(repository).toLowerCase(),
    );
    assert.ok(await code.readHealth(repository));
  });

  test(`${name} merges only the commit that Ducky saw, from an answer of now`, async () => {
    const { head, number, repository } = given();
    const { code, state } = readsOf();
    const facts = await code.readMergeFacts(repository, number);
    assert.equal(facts.head, head);
    assert.ok(facts.methods.length);
    // Neither is kept, because a merge follows them.
    for (const read of [
      () => code.readMergeFacts(repository, number),
      () => code.readOpenPR(repository, number),
    ]) {
      await read();
      const before = state.asked.length;
      await read();
      assert.ok(state.asked.length > before);
    }
    const url = words.pull.url(repository, number);
    state.asked.length = 0;
    await code.mergePull(repository, number, facts.methods[0], head);
    // It can first ask what else is in the way.
    const sent = state.asked.filter((args) => args.includes(head));
    assert.deepEqual(sent, state.asked.slice(-1));
    assert.ok(!code.isMerged(url));
    code.settleMerge(repository, url);
    assert.ok(code.isMerged(url));
    // What it says beside a refusal stays private.
    assert.equal(code.whyRefused(silent()), undefined);
  });

  test(`${name} rejects each question that it cannot answer`, async () => {
    const { branch, head, number, repository } = given();
    const { code, state } = readsOf();
    state.down = true;
    const url = words.pull.url(repository, number);
    const questions: Record<string, () => unknown> = {
      listPulls: () => code.listPulls(repository),
      readOpenPR: () => code.readOpenPR(repository, number),
      readAssignedPR: () => code.readAssignedPR(repository, number, () => {}),
      readOutcomes: () =>
        code.readOutcomes(repository, [branch], "fresh").get(branch),
      readPRState: () => code.readPRState(url),
      readBranchPRs: () => code.readBranchPRs(repository, branch),
      readBranch: () => code.readBranch(repository, branch, head, "fresh"),
      readPublished: () =>
        code.readPublished(repository, {
          ...{ heads: [head], branches: [branch], pushes: [] },
        }),
      me: () => code.me(),
      readCommenter: () => code.readCommenter(repository),
      readOwner: () => code.readOwner(repository),
      wrotePull: () => code.wrotePull(repository, number),
      pullHasOutside: () => code.pullHasOutside(repository, number),
      readFindings: () => code.readFindings(repository, number, "", "fresh"),
      readHealth: () => code.readHealth(repository, "fresh"),
      readAftermath: () =>
        code.readAftermath(repository, "2026-01-01T00:00:00.000Z", [head]),
      readStarts: () => code.readStarts(repository, [number]),
      readMerge: () => code.readMerge(repository, number),
      readMergeFacts: () => code.readMergeFacts(repository, number),
      readChangedFiles: () => code.readChangedFiles(repository, number),
      mergePull: () => code.mergePull(repository, number, "squash", head),
    };
    for (const [name, ask] of Object.entries(questions))
      await assert.rejects(async () => ask(), name);
  });
}

const agentCases = agentServices().flatMap(({ folder, id, name }) => {
  const given = () => required(cases.get(folder)!.agents, folder);
  return [
    { folder, id, name, given },
    {
      ...{ folder, id },
      name: name + " on another computer",
      // Its commands never see the name of the computer.
      given() {
        const { agentId, createOn, root, run } = given();
        const { id: computer } = linux;
        const create: AgentsCase["create"] = (answer) => {
          const there = pretend();
          const tool = createOn(there, async (args) => {
            assert.ok(!args.join(" ").includes(computer), args.join(" "));
            try {
              return await answer(args);
            } catch (error) {
              // One that says nothing is away.
              if (error instanceof Error && !("code" in error))
                there.become("away");
              throw error;
            }
          });
          return onComputer(tool, computer);
        };
        return {
          ...{ create, createOn, run },
          agentId: agentOn(computer, agentId),
          root: placeOn(computer, root),
        };
      },
    },
  ];
});

for (const { folder, given, id, name } of agentCases) {
  test(`${name} lists its projects, worktrees and agents`, async () => {
    const { agentId, create, root, run } = given();
    assert.equal(toolOf(id).folder, folder);
    const tool = create(run);
    assert.equal(tool.id, id);
    const { agents, projects, workspaces } = (await tool.inventory())!;
    assert.deepEqual(
      projects.map((p) => p.root),
      [root],
    );
    assert.deepEqual(
      workspaces.map((w) => [w.path, w.root]),
      [[root, root]],
    );
    const [agent] = agents;
    assert.deepEqual([agent.id, agent.path], [agentId, root]);
    assert.ok(["done", "idle"].includes(agent.status));
  });

  test(`${name} gives its short list with one command, as its inventory does`, async () => {
    const { create, run } = required(cases.get(folder)!.agents, name);
    const state = { down: false, asked: 0 };
    const tool = create(async (args) => {
      state.asked++;
      if (state.down) throw silent();
      return run(args);
    });
    const { agents } = (await tool.inventory())!;
    state.asked = 0;
    const short = await tool.glance();
    assert.equal(state.asked, 1);
    assert.deepEqual(
      short.map(({ id, updatedAt }) => ({ id, updatedAt })),
      agents.map(({ id, updatedAt }) => ({ id, updatedAt })),
    );
    assert.equal(short[0].state, "rests");
    state.down = true;
    await assert.rejects(tool.glance());
  });

  test(`${name} lists a tool that Ducky never heard of, or fails`, async () => {
    const { create, run } = given();
    assert.deepEqual(await create(run).tools(), [
      { id: "sample", name: "Sample" },
    ]);
    const tool = create(async () => {
      throw silent();
    });
    await assert.rejects(tool.tools());
  });

  test(`${name} is absent without its command, and never empty when it is silent`, async () => {
    const { agentId, create, root } = given();
    const absent = create(async () => {
      throw Object.assign(Error("private"), { code: "ENOENT" });
    });
    assert.equal(await absent.inventory(), null);
    assert.deepEqual(await absent.worktrees(root), []);

    const tool = create(async () => {
      throw silent();
    });
    await assert.rejects(tool.inventory());
    await assert.rejects(tool.accounts("codex"));
    await assert.rejects(tool.models("codex", "codex"));
    await assert.rejects(tool.worktrees(root));
    await assert.rejects(tool.removeWorktree(root));
    await assert.rejects(tool.rename(agentId, "Name"));
  });

  test(`${name} confirms what Ducky asks for, or the change fails`, async () => {
    const { agentId, create, root } = given();
    const vague = create(async () => ({}));
    await assert.rejects(vague.rename(agentId, "Name"));
    const agent: Agent = {
      ...{ id: agentId, title: "Agent", provider: "codex", canStop: false },
      status: "idle",
      ...{ updatedAt: "2026-01-01", cwd: root },
      ...{ orchestrator: id, reusable: true, unread: false, canOpen: false },
    };
    await assert.rejects(vague.send(agent, "Go on", async () => {}));
    // The owner can change their mind while a message waits.
    await assert.rejects(
      create(async () => {
        throw silent();
      }).send(agent, "Go on", async () => {}),
    );
  });
}
