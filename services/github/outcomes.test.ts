import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { createOutcomes } from "./outcomes.ts";
import { isRefused } from "../../server/sources/problems.ts";

const pull = (number: number, more: object = {}) => ({
  number,
  title: "Topic " + number,
  url: `https://github.com/example/app/pull/${number}`,
  state: "OPEN",
  closedAt: null,
  isCrossRepository: false,
  ...more,
});

// Stands in for gh, which fails when one number is unknown and prints the rest.
function gitHub(pulls: Record<string, object[]>) {
  const queries: string[] = [];
  const read = async (_command: string, args: string[]) => {
    const query = args.find((a) => a.startsWith("query="))!;
    queries.push(query);
    const repository: Record<string, unknown> = {};
    const errors: object[] = [];
    for (const [, name, branch, number] of query.matchAll(
      /(p\d+): pullRequests?\((?:headRefName: "([^"]+)"|number: (\d+))/g,
    )) {
      const found = pulls[branch ?? number];
      if (!found && number)
        errors.push({ type: "NOT_FOUND", path: ["repository", name] });
      repository[name] = branch ? { nodes: found ?? [] } : (found?.[0] ?? null);
    }
    const answer = { data: { repository }, errors };
    if (errors.length)
      throw Object.assign(Error("failed"), { stdout: JSON.stringify(answer) });
    return answer;
  };
  return { queries, read: createOutcomes(read) };
}

test("Branches and numbers are read together, without the ones of a fork", async () => {
  const { queries, read } = gitHub({
    topic: [pull(1), pull(2, { isCrossRepository: true })],
    9: [pull(9, { state: "MERGED", closedAt: "2026-01-01T00:00:00Z" })],
  });
  const found = read("example/app", ["topic", "other", 9, "topic"]);
  const numbers = async (item: string | number) =>
    (await found.get(item)!).map((p) => p.number);
  assert.deepEqual(await numbers("topic"), [1]);
  assert.deepEqual(await numbers("other"), []);
  assert.deepEqual(await numbers(9), [9]);
  assert.equal(queries.length, 1);
});

test("A fresh read does not use the last answer", async () => {
  const pulls = { 9: [pull(9, { state: "CLOSED" })] };
  const { queries, read } = gitHub(pulls);
  const state = async (late?: "fresh") =>
    (await read("example/app", [9], late).get(9)!)[0].state;
  assert.equal(await state(), "CLOSED");
  pulls[9] = [pull(9)];
  assert.equal(await state(), "CLOSED");
  assert.equal(queries.length, 1);
  assert.equal(await state("fresh"), "OPEN");
});

test("A pull request gives its title and the tasks that it names", async () => {
  const { read } = gitHub({
    9: [
      pull(9, {
        body: "Asana: https://app.asana.com/0/1/42",
        closingIssuesReferences: {
          nodes: [{ url: "https://github.com/example/app/issues/12" }],
        },
      }),
    ],
  });
  const [found] = await read("example/app", [9]).get(9)!;
  assert.deepEqual(found.taskIds, ["42", "example/app#12"]);
  assert.equal(found.title, "Topic 9");
});

test("One number that does not exist hides no other", async () => {
  const { queries, read } = gitHub({ 9: [pull(9)] });
  const found = read("example/app", [9, 404]);
  assert.equal((await found.get(9)!)[0].number, 9);
  assert.deepEqual(await found.get(404)!, []);
  assert.equal(queries.length, 1);
});

test("An open pull request is read again after a minute, a merged one is not", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 0 });
  const pulls = { topic: [pull(1)] };
  const { queries, read } = gitHub(pulls);
  const state = async () =>
    (await read("example/app", ["topic"]).get("topic")!)[0].state;
  assert.equal(await state(), "OPEN");
  pulls.topic = [pull(1, { state: "MERGED" })];
  t.mock.timers.tick(59_000);
  await state();
  assert.equal(queries.length, 1);
  t.mock.timers.tick(1_000);
  // The older answer stays until the new one is there.
  assert.equal(await state(), "OPEN");
  await setImmediate();
  assert.equal(await state(), "MERGED");
  t.mock.timers.tick(60_000);
  await state();
  assert.equal(queries.length, 2);
});

test("A closed pull request can open again, which shows within ten minutes", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 0 });
  const pulls = { topic: [pull(1, { state: "CLOSED" })] };
  const { read } = gitHub(pulls);
  const state = async () =>
    (await read("example/app", ["topic"]).get("topic")!)[0].state;
  assert.equal(await state(), "CLOSED");
  pulls.topic = [pull(1)];
  t.mock.timers.tick(300_000);
  await state();
  await setImmediate();
  assert.equal(await state(), "OPEN");
});

test("A failure of GitHub is not an empty answer, and is not asked again at once", async () => {
  let calls = 0;
  const read = createOutcomes(async () => {
    calls++;
    throw Object.assign(Error("failed"), {
      stdout: JSON.stringify({
        data: null,
        errors: [{ type: "RATE_LIMITED" }],
      }),
    });
  });
  const found = read("example/app", [1, 2, "topic"]);
  for (const answer of found.values()) await assert.rejects(answer);
  assert.equal(calls, 1);
});

test("A repository that was renamed is not one without pull requests, nor an outage", async () => {
  const { read } = gitHub({ topic: [pull(1)] });
  await assert.rejects(read("example/old", ["topic"]).get("topic")!, (error) =>
    isRefused("GitHub", error),
  );
});

test("A wrong repository name is refused without a command", async () => {
  const { queries, read } = gitHub({});
  await assert.rejects(read("not a repository", ["topic"]).get("topic")!);
  assert.equal(queries.length, 0);
});
