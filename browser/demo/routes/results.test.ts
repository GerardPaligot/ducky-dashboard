import "../../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { mainText } from "../../lib/results.ts";
import {
  numbersOf,
  projectResults,
  resultsOf,
  reviewersIn,
} from "../../../shared/results.ts";
import {
  type Results,
  type ResultsRequest,
} from "../../../shared/schema/results.ts";
import { type ProjectCosts } from "../../../shared/schema/costs.ts";
import { type Snapshot } from "../../../shared/schema/snapshot.ts";
import { answer } from "../server.ts";

const projectId = "plants";

const read = async (project = projectId): Promise<Results> =>
  (await answer("/api/results?project=" + project)).json();

const ask = async <T>(path: string): Promise<T> => (await answer(path)).json();

const say = async (request: ResultsRequest) => {
  const body = JSON.stringify(request);
  const { status } = await answer("/api/results", { method: "POST", body });
  return status;
};

const findingsOf = async (pull: number) =>
  (await read()).findings.filter((f) => f.pull === pull);

test("the demo has reviewers to compare, and some with too few pull requests", async () => {
  const results = await read();
  const pulls = reviewersIn(results).map(
    (id) => resultsOf(results, id, { days: 30 }).pulls.length,
  );
  assert.equal(pulls.length, 5);
  assert.equal(pulls.filter((n) => n >= 20).length, 2);
  const { now, before } = projectResults(results, projectId);
  assert.ok(now.pulls >= 20 && before!.pulls >= 20);
  assert.deepEqual((await read("notes")).steps, []);
});

test("the demo keeps the importance and the groups that the owner chose", async () => {
  const pull = 99;
  const [first, twin, test] = await findingsOf(pull);
  const about = { projectId, pull };
  const none = "none" as const;
  assert.equal(first.problem, twin.problem);
  await say({ type: "judge", ...about, id: first.id, importance: none });
  // The other finding about the problem follows.
  let [a, b, c] = await findingsOf(pull);
  assert.deepEqual([a.importance, b.importance], [none, none]);
  assert.equal(c.importance, "test");
  await say({ type: "group", ...about, id: test.id, with: first.id });
  [a, b, c] = await findingsOf(pull);
  assert.equal(c.problem, a.problem);
  assert.equal(c.byYou, true);
  await say({ type: "group", ...about, id: twin.id });
  [a, b, c] = await findingsOf(pull);
  assert.notEqual(b.problem, a.problem);
  assert.equal(await say({ type: "group", ...about, id: "missing" }), 404);
});

test("the demo records one cause for a problem, and removes it", async () => {
  const item = { pull: 12 };
  const causes = async () =>
    (await read("browser")).causes.map(({ cause, item }) => ({ cause, item }));
  const about = { type: "cause", projectId: "browser", item } as const;
  await say({ ...about, cause: 3 });
  await say({ ...about, cause: 4 });
  assert.deepEqual(await causes(), [{ cause: 4, item }]);
  await say(about);
  assert.deepEqual(await causes(), []);
});

test("the demo has a bot of each kind, with a different result", async () => {
  const [results, costs, snapshot] = await Promise.all([
    read(),
    ask<ProjectCosts>("/api/costs/project?project=" + projectId),
    ask<Snapshot>("/api/snapshot"),
  ]);
  const { sourceId } = snapshot.projects!.find((p) => p.id === projectId)!;
  const bots = snapshot.bots!.filter((b) => b.sourceId === sourceId);
  const lines = bots.map((bot) => {
    const own = numbersOf(bot, projectId, { results, costs });
    return own ? own.main.kind + " " + mainText(own.main) : "unused";
  });
  for (const line of [
    ...[/^code \d/, /^review \d/, /^review No real bug/, /^check \d/],
    ...[/^other Worked/, /^unused/],
  ])
    assert.ok(
      lines.some((l) => line.test(l)),
      String(line),
    );
});
