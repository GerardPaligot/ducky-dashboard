import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { folder } from "../testing/folder.ts";
import { createContext } from "./context.ts";
import { createDucky } from "./server.ts";
import { withOpenWork } from "./open-work.fixture.ts";
import { historyReads, historyWorld } from "./history.fixture.ts";
import { watchQueries } from "./queries.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { fakeServices } from "./services.fixture.ts";
import { createSources } from "./sources/sources.ts";
import { openDatabase } from "./storage/database.ts";
import { openStores, type Stores } from "./storage/index.ts";
function world(t: TestContext, listed = async () => {}) {
  const at = folder("queries");
  const made = withOpenWork(historyWorld(at, memory));
  const answer = historyReads(1, 6);
  const ducky = createContext({
    ...fakeServices,
    ...createSources((command, args, heard) =>
      Promise.resolve(answer(command, args, heard)),
    ),
    ...{ dbPath: made.dbPath, home: at },
    orchestrators: [made.tool(listed)],
  });
  t.after(() => ducky.close());
  return { ducky, made };
}
test("Neither refresh reads a list again that nothing changed", async (t) => {
  const queries = watchQueries(t);
  const { ducky, made } = world(t);
  queries.start();
  for (const view of [ducky.work, ducky.projectView(made.projects[0].id)])
    for (const _ of [1, 2, 3]) {
      queries.nextRefresh();
      await view.next();
      assert.deepEqual(queries.problems(), []);
    }
});

test("The minute check reads no list again that nothing changed", async (t) => {
  const queries = watchQueries(t);
  const at = folder("queries");
  const made = withOpenWork(historyWorld(at, memory));
  const answer = historyReads(1, 6);
  const { observe, local } = createDucky({
    ...fakeServices,
    ...createSources((command, args, heard) =>
      Promise.resolve(answer(command, args, heard)),
    ),
    ...{ dbPath: made.dbPath, home: at },
    orchestrators: [made.tool()],
  });
  t.after(() => local.close());
  for (const _ of [1, 2, 3]) {
    queries.start();
    await observe();
    // A check with news refreshes the work twice, and each refresh asks for the
    // completions with its own time.
    assert.deepEqual(
      queries.problems().filter((p) => !p.startsWith("The list completions ")),
      [],
    );
  }
});

test("The check names a list that is read again", (t) => {
  const queries = watchQueries(t);
  const db = openDatabase(":memory:");
  t.after(() => db.close());
  db.exec("CREATE TABLE things (id TEXT)");
  const query = db.prepare("SELECT id FROM things");
  queries.start();
  query.all();
  query.all();
  assert.deepEqual(queries.problems(), [
    'The list things was read 2 times, and nothing changed it. Read "The database" in .agents/docs/architecture.md#the-database.',
  ]);
  // Also when each read asks with its own time.
  const since = db.prepare("SELECT id FROM things WHERE id > ?");
  queries.start();
  since.all("2000-01-01T00:00:00.000Z");
  since.all("2000-01-01T00:00:00.005Z");
  assert.equal(queries.problems().length, 1);
});

type Ducky = ReturnType<typeof world>["ducky"];
type Answer = Awaited<ReturnType<Ducky["work"]["next"]>>;

// Each change, and what the answer of a refresh says about it.
const changes = {
  project(ducky: Ducky, before: Answer) {
    const project = ducky.projects.list()[0]!;
    return {
      make: (stores: Pick<Stores, "projects" | "workflows">) =>
        stores.projects.rebind({ ...project, name: "Renamed" }),
      seen: (answer: Answer) =>
        answer.projects?.find((p) => p.id === project.id)?.name,
      after: "Renamed",
      before: before.projects?.find((p) => p.id === project.id)?.name,
    };
  },
  agent(ducky: Ducky, before: Answer) {
    const project = ducky.projects.list()[0]!;
    const listed = new Set(before.agents.map((a) => a.id));
    const launch = ducky.projects
      .assignments(project.id)
      .find((l) => l.agentId && listed.has(l.agentId))!;
    const taskId = "example/app0#999";
    const seen = (answer: Answer) =>
      answer.agents.find((a) => a.id === launch.agentId)?.taskId;
    return {
      make: (stores: Pick<Stores, "projects" | "workflows">) =>
        stores.projects.confirm({ ...launch, taskId }),
      seen,
      after: taskId,
      before: seen(before),
    };
  },
  workflow(ducky: Ducky, before: Answer) {
    const shown = new Set(before.workflows?.runs.map((r) => r.id));
    const { id } = ducky.workflows.open().find((r) => shown.has(r.id))!;
    const seen = (answer: Answer) =>
      answer.workflows?.runs.find((r) => r.id === id)?.title;
    return {
      make: (stores: Pick<Stores, "projects" | "workflows">) =>
        stores.workflows.change(id, { title: "Renamed" }),
      seen,
      after: "Renamed",
      before: seen(before),
    };
  },
};

test("A change in the middle of a refresh is in its answer", async (t) => {
  for (const [what, change] of Object.entries(changes))
    for (const from of ["the same connection", "another one"])
      await t.test(`the ${what}, through ${from}`, async (t) => {
        let during: (() => void) | undefined;
        const { ducky, made } = world(t, async () => {
          const run = during;
          during = undefined;
          run?.();
        });
        const first = await ducky.work.next();
        const { make, seen, before, after } = change(ducky, first);
        assert.notEqual(before, after);
        const other = from === "another one" && openStores(made.dbPath);
        t.after(() => other && other.close());
        during = () => make(other || ducky);
        const answer = await ducky.work.next();
        assert.equal(during, undefined);
        assert.equal(seen(answer), after);
      });
});
