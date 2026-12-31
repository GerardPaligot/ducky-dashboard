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

async function overview(t: TestContext, history: number) {
  const at = folder("size");
  const world = historyWorld(at, memory, { history });
  const answer = historyReads(history);
  const ducky = createContext({
    ...fakeServices,
    ...createSources((command, args, heard) =>
      Promise.resolve(answer(command, args, heard)),
    ),
    ...{ dbPath: world.dbPath, home: at },
    orchestrators: [world.tool(async () => {})],
  });
  t.after(() => ducky.close());
  // Ducky compares the pull requests in the background, and the next refresh has them.
  await ducky.overview.next();
  await ducky.compared();
  const value = await ducky.overview.next();
  assert.equal(value.agents.length, 180, JSON.stringify(value.errors));
  assert.ok(value.overlaps?.list.length, "no comparison of pull requests");
  // The path of this folder is in each agent, and `npm run check` makes it longer. With one
  // length, the size does not depend on where the test runs.
  const text = pageText(value).replaceAll(world.root, "/".padEnd(93, "x"));
  return Buffer.byteLength(text);
}

test("The overview stays small, and does not grow with the history", async (t) => {
  const once = await overview(t, 1);
  assert.ok(once < 500_000, `${once} bytes`);
  const twice = await overview(t, 2);
  assert.ok(twice < once * 1.1, `${once} then ${twice} bytes`);
});
