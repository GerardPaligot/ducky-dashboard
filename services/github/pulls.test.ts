import "../../testing/setup.ts";
import "../../server/fixture.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { queryOf, questionOf } from "./github.fixture.ts";
import { hub } from "./hub.fixture.ts";
import { sourcesOf } from "../../server/sources/sources.fixture.ts";

const app = "example/app";

// What the first page of a project needs with so many open pull requests.
async function open(count: number) {
  const github = hub();
  github.add(app, count, 10);
  const sources = sourcesOf(github.run);
  const read = async () => {
    const { prs, errors } = await sources.readProjectSources(
      { tracker: "github" },
      app,
    );
    assert.deepEqual(errors, {});
    return prs;
  };
  const prs = await read();
  return { github, prs, read, sources };
}

const requests = ({ uses }: ReturnType<typeof hub>) =>
  uses.filter((u) => u.question !== "Issues").length;

test("All the open pull requests of a repository come in one request, up to 25", async () => {
  for (const count of [0, 1, 5, 24, 25]) {
    const { github, prs } = await open(count);
    assert.equal(prs.length, count);
    assert.ok(
      prs.every((p) => p.ci === "passed" && p.conflicts === false),
      String(count),
    );
    assert.equal(requests(github), 1, String(count));
  }
});

test("More pull requests do not lose one of the owner", async () => {
  const { github, prs } = await open(40);
  assert.ok(requests(github) <= 2, JSON.stringify(github.uses));
  assert.ok([200, 201, 202].every((n) => prs.some((p) => p.number === n)));
});

test("A page never asks for more than 25 pull requests, also when it knows of more", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 0, 1, 10) });
  const github = hub();
  github.add(app, 60, 10);
  const sizes: number[] = [];
  const sources = sourcesOf((command, args, heard) => {
    if (questionOf(args) === "Pulls")
      sizes.push(
        Number(queryOf(args).match(/pullRequests\(.*?first: (\d+)/)![1]),
      );
    return github.run(command, args, heard);
  });
  for (let i = 0; i < 2; i++) {
    const { prs } = await sources.readProjectSources(
      { tracker: "github" },
      app,
    );
    assert.equal(prs.length, 50);
    t.mock.timers.tick(61_000);
  }
  assert.deepEqual(sizes, [25, 25, 25, 25]);
});

test("A merge state that could not be read does not replace the last one, and is read again soon", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 0, 1, 10) });
  const github = hub();
  github.add(app, 1, 0);
  const oid = "b".repeat(40);
  // GitHub kept this branch after its merge.
  Object.assign(github.repository(app).pulls[0], {
    baseRefName: "topic",
    baseRef: {
      ...{ name: "topic", target: { oid } },
      associatedPullRequests: { nodes: [{ headRefOid: oid }] },
    },
  });
  let down = false;
  const sources = sourcesOf(async (command, args, heard) => {
    if (down && questionOf(args) === "PullPages") throw Error("private");
    return github.run(command, args, heard);
  });
  const state = async () => {
    const read = () =>
      sources.readProjectSources(
        { tracker: "github" },
        app,
        [],
        undefined,
        true,
      );
    await read();
    await sources.arrived();
    return (await read()).prs[0].mergeState;
  };
  assert.equal(await state(), "leftover");
  down = true;
  t.mock.timers.tick(61_000);
  assert.equal(await state(), "leftover");
  down = false;
  github.repository(app).mergedInto = { topic: 1 };
  t.mock.timers.tick(11_000);
  assert.equal(await state(), "allowed");
});

test("The same question at the same time is asked once", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 0, 1, 10) });
  const { github, sources } = await open(5);
  t.mock.timers.tick(61_000);
  github.uses.length = 0;
  const project = () => sources.readProjectSources({ tracker: "github" }, app);
  await Promise.all([
    project(),
    project(),
    sources.readSources([], undefined, [
      { tasks: { tracker: "github" }, repository: app },
    ]),
  ]);
  const asked = github.uses.map((u) => u.question);
  assert.equal(asked.filter((q) => q === "Pulls").length, 1);
  assert.equal(asked.length, new Set(asked).size, asked.join(", "));
});
