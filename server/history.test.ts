import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { folder } from "../testing/folder.ts";
import { forOverview } from "../shared/history.ts";
import { createContext } from "./context.ts";
import { historyReads, historyWorld } from "./history.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { fakeServices } from "./services.fixture.ts";
import { createSources } from "./sources/sources.ts";

// As a page gets it, so that absent and undefined are the same.
const sent = <T>(data: T): T => JSON.parse(JSON.stringify(data));

test("The history has everything that left the overview, with the reports", async (t) => {
  const at = folder("history");
  const world = historyWorld(at, memory);
  const answer = historyReads();
  const ducky = createContext({
    ...fakeServices,
    ...createSources((command, args, heard) =>
      Promise.resolve(answer(command, args, heard)),
    ),
    ...{ dbPath: world.dbPath, home: at },
    orchestrators: [world.tool(async () => {})],
  });
  t.after(() => ducky.close());
  const whole = sent((await ducky.work.show(true)).value);
  const short = sent(forOverview(whole));
  const kept = new Map(short.workflows!.runs.map((r) => [r.id, r]));
  const launches = new Set(short.assignments!.map((a) => a.requestId));
  const left = whole.workflows!.runs.filter(
    (run) => JSON.stringify(kept.get(run.id)) !== JSON.stringify(run),
  );
  assert.ok(left.some((run) => run.reports?.length));
  for (const run of left) {
    const found = sent(await ducky.historyOf(run.id));
    assert.deepEqual(
      found.runs.find((r) => r.id === run.id),
      run,
    );
  }
  const gone = whole.assignments!.filter((a) => !launches.has(a.requestId));
  assert.ok(gone.length);
  // Each one is found by its task. Many have the same one.
  const answers = new Map<
    string,
    Awaited<ReturnType<typeof ducky.historyOf>>
  >();
  for (const { taskId } of gone)
    if (!answers.has(taskId!))
      answers.set(taskId!, await ducky.historyOf(taskId!));
  for (const launch of gone) {
    const found = answers.get(launch.taskId!)!;
    assert.deepEqual(
      sent(found.assignments.find((a) => a.requestId === launch.requestId)),
      launch,
    );
  }
});

test("A design is in the history before the first refresh ends", async (t) => {
  const at = folder("history");
  const world = historyWorld(at, memory);
  const answer = historyReads();
  const ducky = createContext({
    ...fakeServices,
    ...createSources((command, args, heard) =>
      Promise.resolve(answer(command, args, heard)),
    ),
    ...{ dbPath: world.dbPath, home: at },
    orchestrators: [world.tool(async () => {})],
  });
  t.after(() => ducky.close());
  const [design] = ducky.designs.latest();
  const found = await ducky.historyOf(design.taskId);
  assert.ok(found.designs.some((d) => d.id === design.id));
});
