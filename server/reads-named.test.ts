import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { folder } from "../testing/folder.ts";
import { createContext } from "./context.ts";
import { historyReads, historyWorld } from "./history.fixture.ts";
import { observe } from "./observe.ts";
import { memory } from "./repositories.fixture.ts";
import { fakeServices } from "./services.fixture.ts";
import { createSources } from "./sources/sources.ts";

// A whole server with six projects, and all that it says in its failure log.
function start(t: TestContext, more = {}) {
  const world = historyWorld(folder("named"), memory, more);
  const answer = historyReads();
  const said: string[] = [];
  const asked: string[] = [];
  const ducky = createContext({
    ...fakeServices,
    ...createSources((command, args, heard) => {
      asked.push(`${command} ${args.join(" ")}`);
      return Promise.resolve(answer(command, args, heard));
    }),
    ...{ dbPath: world.dbPath, home: world.root },
    ...more,
    orchestrators: [world.tool(async () => {})],
    failures: {
      note: (line: string) => void said.push(line),
      failed() {},
      worked() {},
    },
  });
  t.after(() => ducky.close());
  const bugs = () => said.filter((line) => line.includes("This is a bug"));
  return { world, ducky, asked, bugs };
}

// A new feature that reads by itself has no reason for it, and fails here.
test("Every read of the refreshes and of the check of each minute has its reason", async (t) => {
  const { world, ducky, bugs } = start(t);
  await ducky.work.next();
  await ducky.projectView(world.projects[0].id).show();
  await ducky.reviewRequests.tick();
  await observe(ducky);
  await ducky.compared();
  assert.deepEqual(bugs(), []);
});

test("The page of one project among several reads nothing about another one", async (t) => {
  const { world, ducky, asked, bugs } = start(t);
  const [opened, ...others] = world.projects;
  await ducky.projectView(opened.id).show();
  assert.ok(asked.length);
  const about = asked.filter((line) =>
    others.some(
      ({ repository }) =>
        line.includes(repository + " ") ||
        line.endsWith(repository) ||
        line.includes(`name=${repository.split("/")[1]} `),
    ),
  );
  assert.deepEqual(about, []);
  // Git too, which a read for another project than its reason says.
  assert.deepEqual(bugs(), []);
});

test("A project with nothing at work is shown when somebody asks a review there", async (t) => {
  const asked = {
    ...{ number: 1, title: "Change", branch: "topic" },
    url: "https://github.com/example/app6/pull/1",
    ...{ review: "requested", reviewRequestedFromMe: true, mine: false },
  };
  const { ducky } = start(t, {
    projects: 7,
    readReviewRequests: async () => ({ prs: [asked], more: false }),
  });
  await ducky.reviewRequests.tick();
  const answer = await ducky.work.next();
  assert.ok(answer!.projects!.some((p) => p.repository === "example/app6"));
});
