import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { type OrchestratorId } from "../../shared/schema/tools.ts";
import { farWorld } from "./world.fixture.ts";

const origin = "git@github.com:example/app.git";
const folder = "/account/ducky/app";
const part = folder + ".ducky-part";

// A project that is not on the other computer yet, where a clone works.
async function bareWorld(t: TestContext, tool?: OrchestratorId) {
  const far = await farWorld(t, {}, tool, { bare: true });
  const { computer, there, w } = far;
  const { repositories } = there;
  const clone = {
    asked: 0,
    // How it ends, once it made a part of its work.
    ends: "well" as "badly" | "half" | "well",
    from: origin,
  };
  there.programs.gh = ({ argv }) => {
    clone.asked++;
    assert.deepEqual(argv, ["gh", "example/app", part]);
    const at = there.path(part);
    repositories.init(at, clone.from);
    if (clone.ends === "half") return "";
    if (clone.ends === "badly") throw Error("No access");
    repositories.connect(at, there.path("/srv/github"));
    repositories.fetch(at);
    repositories.setDefault(at, "main");
    repositories.commit(at, "base");
    return "";
  };
  const { project } = w;
  const bring = (more: object = {}) =>
    w.post("computers/clone", { projectId: project.id, computer, ...more });
  const saved = () => {
    const db = new DatabaseSync(w.services.dbPath!);
    try {
      const rows = db.prepare(
        "SELECT home, computer, root, runs FROM checkouts",
      );
      return rows.all().map((row) => ({ ...row }));
    } finally {
      db.close();
    }
  };
  return {
    ...{ ...far, bring, clone, project, saved },
    has: (path: string) => existsSync(there.path(path)),
    runsOn: (computer?: string) =>
      w.post("computers/runs-on", { sourceId: project.sourceId, computer }),
    // What the owner reads when it fails.
    async refused(answer: Promise<{ status: number; body: unknown }>) {
      const { body, status } = await answer;
      assert.notEqual(status, 200);
      assert.deepEqual(saved(), []);
      return (body as { error: string }).error;
    },
  };
}

for (const tool of ["paseo", "orca"] as const)
  test(`a project gets its clone and its row once ${tool} knows the folder`, async (t) => {
    const f = await bareWorld(t, tool);
    const { computer, project } = f;
    assert.match(
      await f.refused(f.runsOn(computer)),
      /Bring this project to that computer first/,
    );
    const root = `${computer}:${folder}`;
    const answer = await f.bring();
    assert.deepEqual(answer, { status: 200, body: { root } });
    assert.ok(f.has(folder) && !f.has(part) && !f.has(part + ".json"));
    const each = { paseo: [folder], orca: [folder] };
    assert.deepEqual(f.state.projects, each);
    const row = { home: project.sourceId, computer, root };
    assert.deepEqual(f.saved(), [{ ...row, runs: 0 }]);
    // Again changes nothing, and clones nothing.
    assert.equal((await f.bring()).status, 200);
    assert.deepEqual([f.clone.asked, f.state.projects], [1, each]);
    assert.equal((await f.runsOn(computer)).status, 200);
    assert.deepEqual(f.saved(), [{ ...row, runs: 1 }]);
    assert.equal((await f.runsOn()).status, 200);
    assert.deepEqual(f.saved(), [{ ...row, runs: 0 }]);
  });

test("a clone that fails leaves nothing, and can be tried again", async (t) => {
  const f = await bareWorld(t);
  f.clone.ends = "badly";
  assert.match(await f.refused(f.bring()), /did not clone example\/app on/);
  assert.ok(!f.has(part) && !f.has(part + ".json") && !f.has(folder));
  f.clone.ends = "well";
  assert.equal((await f.bring()).status, 200);
});

test("a clone of another repository is never used", async (t) => {
  const f = await bareWorld(t);
  f.clone.from = "git@github.com:example/other.git";
  assert.match(await f.refused(f.bring()), /not the one of example\/app/);
  assert.ok(!f.has(part) && !f.has(folder));
});

test("a clone whose answer got lost is taken, and not made again", async (t) => {
  const f = await bareWorld(t);
  const gh = f.there.programs.gh;
  f.there.programs.gh = (command) => {
    const answer = gh(command);
    f.there.become("away");
    return answer;
  };
  assert.match(await f.refused(f.bring()), /can go on there|does not answer/);
  f.there.become("ready");
  assert.equal((await f.bring()).status, 200);
  assert.equal(f.clone.asked, 1);
  assert.ok(f.has(folder) && !f.has(part));
});

test("a cut clone gets the time to end before Ducky removes its part", async (t) => {
  const f = await bareWorld(t);
  f.clone.ends = "half";
  const gh = f.there.programs.gh;
  f.there.programs.gh = (command) => {
    const answer = gh(command);
    f.there.become("away");
    return answer;
  };
  await f.refused(f.bring());
  f.there.become("ready");
  f.there.programs.gh = gh;
  f.clone.ends = "well";
  assert.match(await f.refused(f.bring()), /can still be running/);
  assert.equal(f.clone.asked, 1);
  const mark = f.there.path(part + ".json");
  const { startedAt } = JSON.parse(readFileSync(mark, "utf8"));
  writeFileSync(mark, JSON.stringify({ startedAt: startedAt - 3_600_000 }));
  assert.equal((await f.bring()).status, 200);
  assert.equal(f.clone.asked, 2);
});

test("a folder that Ducky did not make stays", async (t) => {
  const f = await bareWorld(t);
  f.there.folder(part);
  assert.match(await f.refused(f.bring()), /Ducky did not make the folder/);
  f.there.folder(folder);
  assert.match(await f.refused(f.bring()), /already has another folder/);
  assert.ok(f.has(part) && f.has(folder));
  assert.equal(f.clone.asked, 0);
});

test("the owner can choose a clone that is there", async (t) => {
  const f = await bareWorld(t);
  const { repositories } = f.there;
  const other = f.there.path(f.there.folder("/account/other"));
  repositories.init(other, "git@github.com:example/other.git");
  assert.match(
    await f.refused(f.bring({ folder: "~/other" })),
    /not a clone of example\/app/,
  );
  assert.match(
    await f.refused(f.bring({ folder: "~/none" })),
    /does not exist on The Linux computer/,
  );
  assert.equal((await f.bring({ folder: "/srv/app" })).status, 200);
  assert.deepEqual([f.clone.asked, f.state.projects.paseo], [0, ["/srv/app"]]);
});

test("a tool that refuses the folder, or is on another computer, gives no row", async (t) => {
  const f = await bareWorld(t);
  f.state.adds = false;
  assert.match(await f.refused(f.bring()), /did not add this folder/);
  f.state.adds = true;
  for (const seen of [undefined, "git@github.com:example/other.git"]) {
    f.state.origin = seen;
    assert.match(await f.refused(f.bring()), /two different computers/);
  }
  f.state.origin = origin;
  assert.equal((await f.bring()).status, 200);
  assert.equal(f.clone.asked, 1);
});

test("a computer that is off or away gets nothing", async (t) => {
  const f = await bareWorld(t);
  f.there.become("away");
  assert.match(await f.refused(f.bring()), /does not answer/);
  f.computers.change((all) => all.map((c) => ({ ...c, on: false })));
  assert.match(await f.refused(f.bring()), /Turn on The Linux computer/);
  assert.equal(f.clone.asked, 0);
});
