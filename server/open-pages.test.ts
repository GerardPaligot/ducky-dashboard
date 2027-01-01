import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { folder } from "../testing/folder.ts";
import { createContext } from "./context.ts";
import { historyReads, historyWorld } from "./history.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { fakeServices } from "./services.fixture.ts";
import { createSources } from "./sources/sources.ts";

// A server with six projects, what it asks the services, and a way to hold their answers.
function start(t: TestContext) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
  const world = historyWorld(folder("pages"), memory);
  const answer = historyReads();
  const asked: string[] = [];
  const said: string[] = [];
  const held: { until?: Promise<void> } = {};
  const ducky = createContext({
    ...fakeServices,
    ...createSources(async (command, args, heard) => {
      asked.push(`${command} ${args.join(" ")}`);
      await held.until;
      return answer(command, args, heard);
    }),
    ...{ dbPath: world.dbPath, home: world.root, shared: true },
    orchestrators: [world.tool(async () => {})],
    failures: {
      note: (line: string) => void said.push(line),
      failed() {},
      worked() {},
    },
  });
  t.after(() => ducky.close());
  const about = (repository: string) =>
    asked.filter(
      (line) =>
        line.includes(repository + " ") ||
        line.endsWith(repository) ||
        line.includes(`name=${repository.split("/")[1]} `),
    );
  const bugs = () => said.filter((line) => line.includes("This is a bug"));
  return { world, ducky, asked, held, about, bugs };
}

const inNews = (ducky: ReturnType<typeof createContext>) =>
  ducky
    .openNews()
    .projects.map((p) => p.id)
    .sort();

test("Two open projects are both read, each with its own content, and no third one", async (t) => {
  const { world, ducky, asked, about, bugs } = start(t);
  const [one, two, third] = world.projects;
  // Two pages on the first project, and one on the second, all at once.
  const [first, again, other] = await Promise.all(
    [one, one, two].map((p) => ducky.projectView(p.id).show()),
  );

  for (const [project, shown] of [
    [one, first],
    [two, other],
  ] as const) {
    const { value } = shown;
    assert.ok(!("status" in value));
    assert.deepEqual(
      value.projects!.map((p) => p.id),
      [project.id],
    );
    assert.ok(value.prs.length && value.tasks.length);
    const own = `https://github.com/${project.repository}/`;
    assert.ok(value.prs.every((pr) => pr.url.startsWith(own)));
    assert.ok(
      value.tasks.every((t) => t.id.startsWith(project.repository + "#")),
    );
    assert.ok(about(project.repository).length);
  }
  assert.deepEqual(about(third.repository), []);
  assert.deepEqual(bugs(), []);

  // The two pages of one project got one refresh, and it asked each thing once.
  assert.equal(again.value, first.value);
  const twice = about(one.repository).filter(
    (line, i, all) => all.indexOf(line) !== i,
  );
  assert.deepEqual(twice, []);
  const before = asked.length;
  await ducky.projectView(one.id).show();
  assert.equal(asked.length, before);
  assert.deepEqual(inNews(ducky), [one.id, two.id].sort());
});

test("A page that leaves during its refresh lets it end, starts no other and gives no news", async (t) => {
  const { world, ducky, asked, held, about } = start(t);
  const [project] = world.projects;
  const view = ducky.projectView(project.id);
  const release = Promise.withResolvers<void>();
  held.until = release.promise;
  const shown = view.show();
  while (!asked.length) await setImmediate();
  // A page that asks no more has left.
  t.mock.timers.tick(41_000);
  assert.equal(view.openSince(), undefined);
  release.resolve();
  await shown;
  // A refresh of a project notes its merged work after its answer.
  await ducky.aftermathEngine.noted();

  assert.ok(view.peek());
  assert.ok(about(project.repository).length);
  assert.deepEqual(inNews(ducky), []);
  const after = asked.length;
  for (let i = 0; i < 8; i++) {
    t.mock.timers.tick(15_000);
    await setImmediate();
  }
  assert.equal(asked.length, after);
  assert.deepEqual(inNews(ducky), []);
});
