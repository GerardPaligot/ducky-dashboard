import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { nameBlanks } from "../shared/branches.ts";
import { launchPrompt } from "../shared/launch.ts";
import { type LaunchRequest } from "../shared/schema/launch.ts";
import { type LessonRequest } from "../shared/schema/lessons.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { type Workflow } from "../shared/schema/workflows.ts";
import { publishPrompt } from "../shared/publish.ts";
import { withoutList } from "../shared/tasks.ts";
import { aloneWorld } from "./alone.fixture.ts";
import {
  chosen,
  keyOf,
  lateKey,
  named,
  naming,
  namesIn,
  opening,
  sendName,
} from "./branches.fixture.ts";
import {
  answer,
  back,
  checkers,
  mergeable,
  setMerger,
} from "./final.fixture.ts";
import { cleanup, gardener } from "./garden.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import {
  automatic,
  broken,
  byHand,
  lead,
  mainAt,
  review,
  thread,
  uuid,
  world,
  type World,
} from "./workflows.fixture.ts";

// What an agent gets, in each prompt that can push: both names of the branch, and its key only
// when it opens the pull request.

const promptsOf = ({ state }: World) =>
  [...state.started, ...state.sent, ...state.asked].map((s) => s.prompt);

const filled = (w: World) => {
  for (const prompt of promptsOf(w))
    for (const blank of [nameBlanks.key, nameBlanks.remote])
      assert.ok(!prompt.includes(blank), blank + " in " + prompt);
};

// The branch that each command of a prompt pushes to.
const pushesIn = (prompt: string) => [
  ...new Set(
    [...prompt.matchAll(/git push origin HEAD:refs\/heads\/([^\s`]+)/g)].map(
      ([, name]) => name,
    ),
  ),
];

for (const by of ["author", uuid(3)])
  for (const what of ["findings", "conflicts"] as const)
    test(`The ${what} go to ${by === "author" ? "the author" : "a bot"} with the name of the service`, async (t) => {
      const settings: Partial<Workflow> =
        what === "findings"
          ? { fix: by }
          : { conflicts: by === "author" ? by : uuid(4) };
      const { local, w, request } = await named(t, settings, {
        pull: {
          ...{ conflicts: false, mine: true, intoDefault: true },
          baseRefOid: "c".repeat(40),
        },
      });
      w.state.listed = true;
      if (what === "findings") w.state.threads = [thread(501)];
      w.end(review(request));
      w.pass(3);
      await w.observe();
      if (what === "conflicts") {
        w.pull({ conflicts: true });
        await w.observe();
      }
      assert.equal(
        await w.at(),
        "waiting " + (what === "findings" ? "fix" : "conflicts"),
      );
      const { prompt } = (by === "author" ? w.state.sent : w.state.started).at(
        -1,
      )!;
      assert.deepEqual(pushesIn(prompt), [chosen]);
      // A new worktree for a merge is on no branch, so its bot needs no other name.
      if (by === "author") assert.ok(prompt.includes(local));
      assert.equal(keyOf(prompt), undefined);
      filled(w);
    });

test("The final check sends work back with the name of the service", async (t) => {
  const { ask, open, push, request, w } = await opening(t, {
    ...{ review: undefined, final: lead },
  });
  await setMerger(w, "lead");
  await ask();
  push();
  w.end(w.agent(request.requestId));
  open(mergeable);
  await w.observe();
  await w.observe();
  assert.equal(checkers(w).length, 1, JSON.stringify((await w.run()).state));
  await answer(w, back);
  await w.observe();
  const { prompt } = w.state.sent.at(-1)!;
  assert.match(prompt, /final check says:/);
  assert.deepEqual(pushesIn(prompt), [chosen]);
  filled(w);
});

test("What the owner starts from the pull request pushes to the name of the service", async (t) => {
  const { local, w } = await named(t);
  const { state } = w;
  const real = state.pull!;
  // The form got the pull request with both names.
  state.pull = { ...real, branch: local, remote: chosen };
  const started = byHand(w, "review-fixer");
  state.pull = real;
  await started;
  assert.deepEqual(pushesIn(state.started.at(-1)!.prompt), [chosen]);
  filled(w);
});

test("Each prompt about a pull request gives both names of its branch", () => {
  const pr: PR = {
    ...{ number: 7, title: "Change", branch: "ducky/one", remote: chosen },
    ...{ url: "https://github.com/example/app/pull/7", draft: false },
    ...{ review: "unknown", isCrossRepository: false, baseRefName: "main" },
    headRefOid: "a".repeat(40),
  };
  const project = { id: "p", sourceId: "/app", repository: "example/app" };
  const data = {
    ...{ tasks: [], agents: [], prs: [pr], sources: [] },
    projects: [project],
  } as unknown as Snapshot;
  for (const profile of [
    ...(["conflict-fixer", "docs-updater", "final-fixer"] as const),
    ...(["review-fixer", "reviewer"] as const),
  ])
    for (const worktreeId of [undefined, "/tree"]) {
      const prompt = launchPrompt(
        {
          ...{ requestId: uuid(1), orchestrator: "paseo", projectId: "p" },
          ...{ profile, provider: "claude", prNumber: 7, instructions: "" },
          ...{ revision: pr.headRefOid, worktreeId },
        } as LaunchRequest,
        data,
      );
      for (const name of [pr.branch, chosen])
        assert.ok(prompt.includes("`" + name + "`"), `${profile}: ${name}`);
      // Only once.
      assert.equal(prompt.split("`" + pr.branch + "`").length, 2, profile);
    }
});

test("Open PR gives a key each time, and the last one counts", async (t) => {
  const w = await world(t);
  const request = await w.launch();
  w.write(request);
  await w.observe();
  const agentId = w.agent(request.requestId);
  const send = async () => {
    const agent = (await w.read()).agents.find((a) => a.id === agentId)!;
    assert.equal(agent.unsent?.asks, true);
    const sent = await w.post("publish", {
      ...{ requestId: crypto.randomUUID(), agentId, draft: false },
      ...{ updatedAt: agent.updatedAt },
      prompt: publishPrompt(agent.unsent!, false),
    });
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    return naming(w, request, w.state.sent.at(-1)!.prompt);
  };
  const first = await send();
  // It ended without a pull request, so the owner sends it again.
  w.end(agentId);
  const second = await send();
  assert.notEqual(first.key, second.key);
  assert.equal((await first.ask()).status, 401);
  assert.equal((await second.ask()).status, 200);
  assert.equal(second.record()!.launch, request.requestId);
  filled(w);
  // A later message leads to the same name.
  w.end(agentId);
  assert.equal((await (await send()).ask("fix/alex/other")).body.push, chosen);
});

// The work that this agent can send now.
const unsentOf = async (w: World, id: string) =>
  (await w.read()).agents.find((a) => a.id === id)!.unsent;

test("Later work goes to the open pull request, and asks for no other name", async (t) => {
  const { local, w, request } = await named(t);
  const agentId = w.agent(request.requestId);
  memory.setRef(w.root, "refs/remotes/origin/" + chosen, local);
  assert.equal(await unsentOf(w, agentId), undefined);
  writeFileSync(join(w.trees, request.requestId, "later.txt"), "later");
  w.end(agentId);
  const unsent = (await unsentOf(w, agentId))!;
  assert.deepEqual(
    [unsent.prNumber, unsent.branch, unsent.remote, unsent.asks],
    [7, local, chosen, undefined],
  );
  assert.deepEqual(pushesIn(publishPrompt(unsent, false)), [chosen]);
});

test("Only what the pushed branch does not have counts as work to send", async (t) => {
  const { ask, local, request, w } = await opening(t);
  await ask();
  const path = join(w.trees, request.requestId);
  writeFileSync(join(path, "pushed.txt"), "pushed");
  memory.add(path);
  memory.commit(path, "Pushed");
  memory.setRef(w.root, "refs/remotes/origin/" + chosen, local);
  writeFileSync(join(path, "later.txt"), "later");
  const agentId = w.agent(request.requestId);
  w.end(agentId);
  assert.equal((await unsentOf(w, agentId))!.files, 1);
});

for (const [name, change] of [
  ["that failed", "'$.status','failed'"],
  ["that corrects a pull request", "'$.profile','review-fixer'"],
] as const)
  test(`The branch of a launch ${name} asks for no name`, async (t) => {
    const w = await world(t);
    const request = await w.launch({ ...w.approved(), workflow: undefined });
    w.write(request);
    const asks = async () =>
      (await w.read()).agents.flatMap((a) => a.unsent?.asks ?? []);
    assert.deepEqual(await asks(), [true]);
    w.sql(`UPDATE assignments SET record=json_set(record,${change})`);
    await w.restart();
    assert.deepEqual(await asks(), []);
  });

test("A repair names its branch as the project asks", async (t) => {
  const w = await world(t, automatic);
  w.state.health = mainAt("c", broken());
  const request = await w.launch(w.repair());
  const n = naming(w, request, w.state.started[0].prompt);
  assert.equal((await n.ask()).body.push, chosen);
  n.push();
  w.write(request);
  n.open();
  await w.observe();
  assert.equal(await w.at(), "waiting review");
  assert.equal(n.record()!.remote, chosen);
  filled(w);
});

test("The rules of a project name their branch as the project asks", async (t) => {
  const w = await world(t);
  const pulls = [101, 102, 103, 104].map((number) => ({
    ...{ number, mergedAt: new Date().toISOString() },
  }));
  w.services.readMergedTimes = async () => pulls;
  w.services.readFindings = async (_, number) => ({
    head: "",
    threads: [
      {
        ...thread(number * 10),
        ...{ at: new Date().toISOString(), resolved: true, answered: true },
        ...{ robot: true, fix: "a".repeat(7) },
      },
    ],
  });
  const assistant = {
    ...{ ...w.bots[0], id: uuid(40), name: "Mole" },
    kind: "assistant" as const,
  };
  const hired = await w.post("bots", { type: "save", bots: [assistant] });
  assert.equal(hired.status, 200, JSON.stringify(hired.body));
  const send = async (request: LessonRequest) => {
    const { body, status } = await w.post("lessons", request);
    assert.equal(status, 200, JSON.stringify(body));
  };
  await send({ type: "learn", projectId: w.project.id });
  const learner = w.state.started.at(-1)!;
  const [, key] = /Bearer ([\w-]{43})"/.exec(learner.prompt)!;
  const taught = await fetch(w.page().origin + "/api/lesson", {
    method: "POST",
    headers: {
      ...{ authorization: "Bearer " + key },
      "content-type": "application/json",
    },
    body: JSON.stringify({
      rules: [
        {
          ...{ type: "add", how: "test", text: "Each date has a time zone." },
          ...{ file: "src/dates.test.ts", comments: [1010, 1020, 1030] },
        },
      ],
    }),
  });
  assert.equal(taught.status, 200, await taught.text());
  w.end(w.agent(learner.requestId));
  const [{ id, rules }] = (await w.read()).lessons!.list;
  const decision = { rule: rules[0].id, answer: "accepted" as const };
  await send({ type: "decide", id, ...decision });
  w.state.lessons = (await w.read()).lessons;
  const request = await w.launch(
    w.approved({ taskId: undefined, lessons: id }),
  );
  const n = naming(w, request, w.state.started.at(-1)!.prompt);
  assert.equal((await n.ask()).body.push, chosen);
  filled(w);
});

test("A cleanup names its branch as the project asks", async (t) => {
  const w = await gardener(t, automatic);
  const [{ id }] = await w.found([cleanup("Water once")]);
  const request = await w.accepting(id);
  assert.equal((await w.post("launch", request)).status, 200);
  const n = naming(w, request, w.state.started.at(-1)!.prompt);
  assert.equal((await n.ask()).body.push, chosen);
  filled(w);
});

test("A project without a code service gets no key and no question", async (t) => {
  const w = await aloneWorld(t);
  const l = await w.start();
  await l.writes();
  for (const { unsent } of (await w.read()).agents)
    assert.equal(unsent?.asks, undefined);
  await l.commits();
  await l.observe();
  for (const prompt of promptsOf(w)) {
    assert.equal(keyOf(prompt), undefined);
    assert.doesNotMatch(prompt, /git push/);
  }
  filled(w);
  assert.deepEqual(namesIn(w.dbPath), []);
});

test("A key from before the project lost its code service names nothing", async (t) => {
  const { ask, record, request, w } = await opening(t);
  w.end(w.agent(request.requestId));
  for (const type of ["stop", "dismiss"])
    await w.post("workflows", { type, id: request.requestId });
  const saved = await w.post("projects/services", {
    ...{ projectId: w.project.id, tools: ["paseo", "orca"], code: "none" },
    tasks: withoutList(w.root),
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  // The work is over, and a key from after its end finds no code service.
  assert.equal((await ask()).status, 401);
  const key = lateKey(t, w, request);
  const { status, body } = await sendName(w, key, { name: chosen });
  assert.equal(status, 409, JSON.stringify(body));
  assert.equal(record(), undefined);
});
