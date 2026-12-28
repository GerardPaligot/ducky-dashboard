import "../../testing/setup.ts";
import "../fixture.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { hub } from "./hub.fixture.ts";
import { sourcesOf } from "./sources.fixture.ts";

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
