import "../../../testing/setup.ts";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { cameBack, lesson } from "../../../shared/schema/lessons.ts";
import { pullsOf } from "../../../shared/lessons.ts";
import { type Snapshot } from "../../../shared/schema/snapshot.ts";
import { lessons as recorded } from "../data/lessons.ts";
import { answer } from "../server.ts";

const projectId = "plants";

const send = async (path: string, value: unknown) => {
  const response = await answer(path, {
    method: "POST",
    body: JSON.stringify(value),
  });
  return { status: response.status, body: await response.json() };
};

const ask = (value: unknown) => send("/api/page/change-lesson", value);

const read = async (): Promise<Snapshot> =>
  (await answer("/api/page/overview")).json();

const shown = async () =>
  (await read()).lessons!.list.find((l) => l.projectId === projectId);

const learnAnd = async (t: TestContext, meanwhile?: () => Promise<unknown>) => {
  const { status } = await ask({ type: "learn", projectId });
  assert.equal(status, 200);
  assert.equal((await shown())!.state.kind, "working");
  await meanwhile?.();
  t.mock.timers.tick(5000);
  return (await shown())!;
};

test("the demo has proposals that Ducky would take", () => {
  // The projects of the demo have a name as their ID.
  const [{ rules }] = recorded.map((l) =>
    lesson.parse({ ...l, projectId: crypto.randomUUID() }),
  );
  assert.deepEqual(
    rules.map((r) => (r.type === "add" ? r.how : r.type)),
    ["test", "text", "remove"],
  );
  for (const rule of rules.filter((r) => r.type === "add"))
    assert.ok(pullsOf(rule).length >= cameBack);
});

test("the demo takes a decision, refuses a leak, and applies only the accepted rules", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { id, rules } = (await shown())!;
  const decide = (i: number, answer?: string, text?: string) =>
    ask({ type: "decide", id, rule: rules[i].id, answer, text });
  const leak = await decide(0, "accepted", "Read ~/notes first.");
  assert.equal(leak.status, 400);
  assert.match(leak.body.error, /a path of this computer/);
  assert.equal((await shown())!.rules[0].answer, undefined);
  const launch = (requestId: string) =>
    send("/api/page/launch", {
      ...{ requestId, projectId, lessons: id, profile: "auto" },
      ...{ orchestrator: "paseo", provider: "claude", account: "claude" },
      ...{ instructions: "", prompt: "Sample" },
    });
  const early = await launch(crypto.randomUUID());
  assert.equal(early.status, 409);
  assert.match(early.body.error, /each rule/);
  await decide(0, "accepted", "In my words.");
  await decide(1, "refused");
  await decide(2, "refused");

  // Its agent stopped, so the proposals can come back.
  const first = crypto.randomUUID();
  assert.equal((await launch(first)).status, 200);
  assert.deepEqual((await shown())!.state.kind, "applied");
  assert.equal((await ask({ type: "reopen", id })).status, 409);
  const hides = await ask({ type: "learn", projectId });
  assert.match(hides.body.error, /still writes the last rules/);
  await send("/api/page/act", { type: "stop", id: "demo-" + first });
  t.mock.timers.tick(5000);
  assert.equal((await ask({ type: "reopen", id })).status, 200);
  assert.equal((await shown())!.rules[0].text, "In my words.");

  assert.equal((await launch(crypto.randomUUID())).status, 200);
  t.mock.timers.tick(5000);
  const { prs, agents } = await read();
  assert.ok(prs.some((p) => p.url.endsWith("/example/plants/pull/95")));
  assert.ok(agents.some((a) => a.title.startsWith("Project rules")));
  const twice = await ask({ type: "reopen", id });
  assert.match(twice.body.error, /^#95 has these rules/);
});

test("the demo learns again from what was merged since the last answer", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { state } = await learnAnd(t, async () => {
    const twice = await ask({ type: "learn", projectId });
    assert.match(twice.body.error, /already reads/);
    const { id } = (await shown())!;
    assert.equal((await ask({ type: "close", id })).status, 409);
    await send("/api/page/act", { type: "stop", id: "demo-" + id });
  });
  assert.equal(state.kind, "stopped");
  const { id } = (await shown())!;
  assert.equal((await ask({ type: "close", id })).status, 200);
  assert.equal(await shown(), undefined);
  assert.equal((await learnAnd(t)).state.kind, "empty");
  // One correction with "Never again" is enough, and older ones without it are not.
  const corrections = async () =>
    (await answer("/api/page/corrections?project=" + projectId)).json();
  const { id: correction } = (await corrections()).find(
    (c: { never: boolean }) => c.never,
  );
  const never = (id: string, on: boolean) =>
    ask({ type: "never", projectId, correction: id, on });
  assert.equal((await never("missing", true)).status, 404);
  assert.equal((await learnAnd(t)).state.kind, "empty");
  assert.equal((await never(correction, false)).status, 200);
  assert.ok((await corrections()).every((c: { never: boolean }) => !c.never));
  const none = await ask({ type: "learn", projectId });
  assert.equal(none.status, 409);
  assert.match(none.body.error, /^No pull requests were merged/);
});
