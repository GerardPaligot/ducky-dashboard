import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { folder } from "../testing/folder.ts";
import { createContext } from "./context.ts";
import { historyReads, historyWorld } from "./history.fixture.ts";
import { pageText } from "./pages.ts";
import { memory } from "./repositories.fixture.ts";
import { fakeServices } from "./services.fixture.ts";
import { createSources } from "./sources/sources.ts";

// One refresh of the tasks at work, with the same work in each case.
async function overview(t: TestContext, projects: number, history: number) {
  const at = folder("size");
  const world = historyWorld(at, memory, { history, projects });
  const answer = historyReads(history, projects);
  const asked = new Map<string, number>();
  const ducky = createContext({
    ...fakeServices,
    ...createSources((command, args, heard) => {
      const name =
        /query (\w+)/.exec(args.join(" "))?.[1] ?? args.slice(0, 2).join(" ");
      const key = `${command} ${name}`;
      asked.set(key, (asked.get(key) ?? 0) + 1);
      return Promise.resolve(answer(command, args, heard));
    }),
    ...{ dbPath: world.dbPath, home: at },
    orchestrators: [world.tool(async () => {})],
  });
  t.after(() => ducky.close());
  const value = await ducky.work.next();
  assert.ok(value.agents.length, JSON.stringify(value.errors));
  // The path of this folder is in each agent, and `npm run check` makes it longer. With one
  // length, the size does not depend on where the test runs.
  const text = pageText(value).replaceAll(world.root, "/".padEnd(93, "x"));
  return {
    bytes: Buffer.byteLength(text),
    asked: Object.fromEntries([...asked].sort()),
  };
}

test("The overview stays small, and does not grow with the projects or the history", async (t) => {
  const small = await overview(t, 6, 1);
  assert.ok(small.bytes < 500_000, `${small.bytes} bytes`);
  for (const [projects, history] of [
    [60, 1],
    [6, 10],
    [60, 10],
  ]) {
    const grown = await overview(t, projects, history);
    const what = `${projects} projects and ${history} times the history`;
    assert.deepEqual(grown.asked, small.asked, what);
    assert.ok(
      grown.bytes < small.bytes * 1.1,
      `${small.bytes} then ${grown.bytes} bytes with ${what}`,
    );
  }
});
