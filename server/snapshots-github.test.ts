import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { folder } from "../testing/folder.ts";
import { overviewOf } from "../browser/lib/held.ts";
import { needs } from "../browser/lib/needs.ts";
import { key, queue } from "../browser/lib/work.ts";
import { launchPrompt } from "../shared/launch.ts";
import {
  type ApprovedLaunch,
  type LaunchRequest,
} from "../shared/schema/launch.ts";
import { type LinkedProject } from "../shared/schema/projects.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { type RunState } from "../shared/schema/workflows.ts";
import { firstWorkflow, stepsAfter } from "../shared/workflows.ts";
import { memory } from "./repositories.fixture.ts";
import { hub } from "./sources/hub.fixture.ts";
import { createSources } from "./sources/index.ts";
import { createPoints } from "./sources/points.ts";
import { createFailureLog, guard } from "./sources/problems.ts";
import { uuid, world } from "./workflows.fixture.ts";

const names = ["example/app", "example/two", "example/three"];

const short = (state: RunState) =>
  state.kind + ("step" in state ? " " + state.step : "");

// Three projects on a false GitHub that counts its points. In each one, a workflow is at
// another step: the agent writes, its pull request is reviewed, and it is ready.
async function busy(t: TestContext) {
  const w = await world(t, { openPR: true });
  const github = hub();
  for (const name of names) github.add(name, 5, 30);
  const lines: string[] = [];
  const points = createPoints();
  const log = createFailureLog((line) => void lines.push(line));
  Object.assign(
    w.services,
    createSources(
      guard(github.run, log, points),
      { originUrl: async () => `https://github.com/${names[0]}.git` },
      log,
      points,
    ),
    { failures: log, shared: true },
  );
  await w.restart();
  const post = async (path: string, body: unknown) => {
    const { body: answer, status } = await w.post(path, body);
    assert.equal(status, 200, JSON.stringify(answer));
  };
  const projects: LinkedProject[] = [w.project];
  for (const name of names.slice(1)) {
    const path = folder("clone");
    memory.init(path, `git@github.com:${name}.git`);
    memory.connect(path, w.github);
    memory.fetch(path);
    memory.setDefault(path, "main");
    w.state.others.push(path);
    w.state.workspaces.push({ path, root: path, name, handle: path });
    await post("projects", {
      ...{ sourceId: path, workspaceId: path },
      tasks: { tracker: "github" },
    });
    const known = (await w.read()).projects!;
    projects.push(known.find((p) => p.sourceId === path)!);
  }
  const detail = async (id: string): Promise<Snapshot> =>
    (await w.get("projects/" + id)).body;
  const requests: ApprovedLaunch[] = [];
  for (const [i, project] of projects.entries()) {
    const { sourceId } = project;
    const bots = w.bots.slice(0, 4).map((bot, n) => ({
      ...{ ...bot, id: uuid(100 + i * 10 + n), sourceId },
      name: `Bot ${i}-${n}`,
    }));
    await post("bots", { type: "save", bots });
    const [writer, reviewer] = bots;
    const workflow = {
      ...{ ...firstWorkflow(sourceId), on: true, openPR: true },
      ...{ review: [reviewer.id], conflicts: bots[3].id },
    };
    await post("workflows", { type: "save", workflow });
    const request: LaunchRequest = {
      ...{ requestId: crypto.randomUUID(), orchestrator: "paseo" },
      ...{ taskId: names[i] + "#1", projectId: project.id, profile: "auto" },
      ...{ provider: "codex", account: "codex", instructions: "" },
      bot: { id: writer.id, instructions: "Be brief." },
    };
    const data = await detail(project.id);
    const approved = {
      ...request,
      prompt: launchPrompt(request, {
        ...{ ...data, agents: [], projects: [project] },
      }),
      workflow: stepsAfter(request, {
        ...{ workflow, bots, project, base: "main" },
        ids: {
          ...{ open: crypto.randomUUID(), fix: crypto.randomUUID() },
          review: { [reviewer.id]: crypto.randomUUID() },
          withDesign: [reviewer.id],
          conflicts: [1, 2, 3].map(() => crypto.randomUUID()),
          final: {},
        },
        comments: { account: "owner", audience: "public" },
      }),
    };
    await post("launch", approved);
    requests.push(approved);
  }
  for (const i of [1, 2]) {
    w.write(requests[i]);
    const branch = w.branchOf(requests[i]);
    const head = memory.id(projects[i].sourceId, branch);
    memory.setRef(projects[i].sourceId, "refs/remotes/origin/" + branch, head);
    github.open(names[i], branch, head);
  }
  const settle = async () => {
    await w.noted();
    await w.services.arrived();
  };
  const observe = async (minutes: number) => {
    w.pass(minutes);
    await w.observe();
    await settle();
  };
  await observe(2);
  await observe(2);
  w.end("agent-" + requests[2].workflow!.review![0].requestId);
  for (let i = 0; i < 4; i++) await observe(1);
  const states = async () => {
    const { runs } = (await w.read()).workflows!;
    return projects.map(
      ({ id }) => runs.find((run) => run.projectId === id)!.state,
    );
  };
  return {
    ...{ ...w, detail, github, lines, observe, projects, requests, states },
    // A page asks every 15 seconds, and Ducky looks at its work each minute.
    async minutes(count: number, page?: string) {
      for (let i = 1; i <= count * 4; i++) {
        t.mock.timers.tick(15_000);
        if (page) await detail(page);
        const { errors } = await w.read();
        assert.deepEqual(errors, {});
        if (i % 4 === 0) await w.observe();
        await settle();
      }
    },
  };
}

test("One hour with three projects and three workflows costs at most 1,000 points", async (t) => {
  const b = await busy(t);
  const states = ["waiting code", "waiting review", "ready"];
  assert.deepEqual((await b.states()).map(short), states);
  const before = b.github.points();
  await b.minutes(60, b.projects[0].id);
  const points = b.github.points() - before;
  assert.ok(points <= 1000, `It cost ${points} points.`);
  // Fewer would mean that the page did not read.
  assert.ok(points >= 200, `It cost only ${points} points.`);
  assert.deepEqual((await b.states()).map(short), states);
  const { github } = await b.read();
  assert.equal(github!.level, "normal");
  assert.equal(github!.left, b.github.hour.left);
  const hours = b.lines.filter((line) => line.includes("points left"));
  assert.equal(hours.length, 1, hours.join(""));
  assert.match(
    hours[0],
    /GitHub · \d+ of 5000 points left until \S+ · Ducky used about \d+ · most for .*Pulls \d+/,
  );
  assert.doesNotMatch(hours[0], /example|Change|Issue \d|https/);
});

test("A limit in the middle of a workflow makes it wait, and it goes on by itself", async (t) => {
  const b = await busy(t);
  const { hour, uses } = b.github;
  hour.left = 0;
  await b.observe(2);
  const refused = uses.length;
  assert.equal((await b.read()).github!.level, "reached");
  // The review ends while GitHub refuses everything.
  b.end("agent-" + b.requests[1].workflow!.review![0].requestId);
  const end = hour.until;
  while (Date.now() + 60_000 < end) {
    await b.observe(1);
    const { errors, prs } = await b.read();
    // What is old is neither hidden nor shown as new.
    assert.ok(prs.length > 0);
    assert.match(errors.github ?? "", /limit of GitHub is reached until/);
  }
  assert.equal(uses.length, refused);
  const state = (await b.states())[1];
  assert.equal(state.kind, "waiting");
  assert.match(
    "note" in state ? state.note! : "",
    /^Ducky waits for GitHub, because its limit is reached until \d\d:\d\d\. It goes on by itself\.$/,
  );
  while (Date.now() < end + 1000) await b.observe(1);
  assert.ok(uses.length > refused);
  assert.ok(uses[refused].at - end <= 60_000);
  for (let i = 0; i < 4; i++) await b.observe(1);
  assert.deepEqual((await b.states()).map(short), [
    "waiting code",
    "ready",
    "ready",
  ]);
  assert.deepEqual((await b.read()).errors, {});
  assert.equal((await b.read()).github!.level, "normal");
});

test("The page of a quiet project says how old its pull requests are, then reads them", async (t) => {
  const b = await busy(t);
  const [{ id }] = b.projects;
  b.end(b.agent(b.requests[0].requestId), { status: "failed" });
  await b.minutes(10);
  // Just before the next read of a quiet project.
  const age = () =>
    Date.now() - b.services.pullsReadAt(b.projects[0].repository)!;
  assert.ok(age() <= 60_000, String(age()));
  b.github.hour.left = 1400;
  for (let i = 0; i < 16 && age() < 200_000; i++) await b.minutes(1);
  const old = age();
  const shown = await b.detail(id);
  assert.equal(Date.now() - Date.parse(shown.pullsReadAt!), old);
  assert.ok(shown.prs.length >= 5);
  await b.minutes(2, id);
  assert.equal((await b.detail(id)).pullsReadAt, undefined);
});

test("The overview says what needs the owner in each project, like its page, and asks GitHub nothing more", async (t) => {
  const b = await busy(t);
  // Of somebody else, so only the page of the project had it.
  const theirs = b.github.repository(names[0]).pulls.at(-1)!;
  theirs.statusCheckRollup = [{ name: "CI", conclusion: "FAILURE" }];
  await b.minutes(10, b.projects[0].id);
  const overview = await b.read();
  assert.ok(!overview.prs.some((p) => p.url === theirs.url));
  const said = (data: Snapshot, all: Snapshot) =>
    queue(data, all).map(({ entry, reason }) => [key(entry), reason]);
  const items = async () => {
    const all = await b.read();
    const { groups } = needs(all);
    return new Map(
      groups.map(({ items, projects: [{ id }] }) => [
        id,
        items.map(({ entry, reason }) => [key(entry), reason]),
      ]),
    );
  };
  const panel = await items();
  for (const { id } of b.projects) {
    const page = await b.detail(id);
    // Everything that the page has, without what the overview says about it.
    const whole = {
      ...{ ...page, ...overviewOf(overview, page.tasks, id) },
      // The page takes the state of an agent from the overview.
      agents: page.agents.map(
        (a) => overview.agents.find((b) => b.id === a.id) ?? a,
      ),
      held: undefined,
    };
    assert.deepEqual(panel.get(id) ?? [], said(whole, overview));
  }
  assert.deepEqual(panel.get(b.projects[0].id)!.at(-1), [
    `${names[0]}#${theirs.number}`,
    "CI failed",
  ]);

  const { uses, hour } = b.github;
  const asked = uses.length;
  const { prs } = b.services.lastListed({ tracker: "github" }, names[0], []);
  assert.equal(prs.length, 5);
  assert.equal(uses.length, asked);

  // Without an answer, the items stay and each project says that it can miss something.
  hour.left = 0;
  let late = await b.read();
  // Ducky does not read a quiet project every minute.
  const isMissed = () => needs(late).unsure.length === names.length;
  for (let i = 0; i < 20 && !isMissed(); i++) {
    await b.observe(1);
    late = await b.read();
  }
  assert.match(late.errors.github ?? "", /limit of GitHub is reached/);
  assert.ok(isMissed());
  assert.deepEqual(await items(), panel);
});
