import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { planLimit, type Roadmap } from "../shared/schema/roadmaps.ts";
import { targetOf } from "./roadmaps-target.ts";
import { uuid } from "./workflows.fixture.ts";

const at = "2026-01-01T00:00:00.000Z";

const plan = (
  n: number,
  kind: Roadmap["state"]["kind"],
  more: Partial<Roadmap> = {},
): Roadmap => ({
  ...{ id: uuid(n), projectId: uuid(1), createdAt: at, version: "1" },
  ...{ steps: [], state: kind === "proposed" ? { kind } : { kind, at } },
  ...more,
});

const speed = plan(10, "running", { name: "Speed" });
const search = plan(11, "running", { name: "Search" });
// The version of a plan that runs, and an answer for one that does not.
const version = plan(20, "proposed", { name: "Speed", topic: speed.id });
const accounts = plan(21, "proposed", { name: "Accounts", topic: uuid(90) });
const refused = plan(22, "refused", { name: "Themes", topic: uuid(91) });

const ask = (
  given: Parameters<typeof targetOf>[0],
  approved: Roadmap[] = [],
  answers: Roadmap[] = [],
) => targetOf(given, { approved, answers });

const why = (...given: Parameters<typeof ask>) => {
  const found = ask(...given);
  assert.ok("refusal" in found, JSON.stringify(found));
  assert.equal(found.refusal.status, 409);
  return (found.refusal.body as { error: string }).error;
};

const isVersion = {
  ...{ revises: speed.id, topic: speed.id, name: "Speed" },
};

test("Only the owner changes the name of a plan", () => {
  const given = { changes: speed.id, name: "Faster" };
  assert.match(why(given, [speed]), /Only the owner changes the name/);
});

test("The ID of a plan that runs makes a new version of it", () => {
  assert.deepEqual(ask({ changes: speed.id }, [speed, search], [accounts]), {
    ...isVersion,
    replaces: undefined,
  });
  assert.deepEqual(ask({ changes: speed.id }, [speed, search], [version]), {
    ...isVersion,
    replaces: version.id,
  });
});

test("The ID of one that waits or was refused replaces it, with its name and its topic", () => {
  for (const answer of [accounts, refused])
    assert.deepEqual(ask({ changes: answer.topic }, [speed], [answer]), {
      ...{ replaces: answer.id, topic: answer.topic, name: answer.name },
    });
});

test("Another ID is refused, with the plans that there are", () => {
  const text = why({ changes: uuid(99) }, [speed], [accounts]);
  assert.ok(text.includes(`“Speed” (${speed.id})`), text);
  assert.ok(text.includes(`“Accounts” (${accounts.topic})`), text);
  // The version of a plan is not a plan of its own.
  assert.match(why({ changes: version.id }, [speed], [version]), /No plan/);
  const stopped = plan(12, "stopped", { name: "Old" });
  assert.match(why({ changes: stopped.id }, [stopped]), /Leave out/);
});

test("The name of a plan that runs asks for its ID", () => {
  const text = why({ name: " speed " }, [speed]);
  assert.ok(text.includes(speed.id), text);
  // One without a name is called "Plan".
  assert.match(why({ name: "plan" }, [plan(13, "running")]), /“Plan” runs/);
});

test("The name of one that waits replaces it, and keeps its topic", () => {
  assert.deepEqual(ask({ name: "accounts" }, [speed], [accounts]), {
    ...{ replaces: accounts.id, topic: accounts.topic, name: "Accounts" },
  });
});

test("Another name is a new plan", () => {
  assert.deepEqual(ask({ name: "Search" }, [speed], [accounts]), {
    name: "Search",
  });
  // A plan that ended does not keep its name for itself.
  const done = plan(12, "done", { name: "Search" });
  assert.deepEqual(ask({ name: "Search" }, [done]), { name: "Search" });
});

test("Without a name and an ID, it is a version of the only plan that runs", () => {
  assert.deepEqual(ask({}, [speed], [accounts]), {
    ...isVersion,
    replaces: undefined,
  });
  // As before a project had several plans.
  const old = plan(14, "running");
  assert.deepEqual(ask({}, [old]), {
    ...{ revises: old.id, topic: old.id, name: undefined, replaces: undefined },
  });
});

test("Without a name and an ID, it is refused when several run", () => {
  const text = why({}, [speed, search]);
  for (const part of [
    ...[`“Speed” (${speed.id})`, `“Search” (${search.id})`],
    ...['Add "changes"', '"name" for a new plan'],
  ])
    assert.ok(text.includes(part), text);
});

test("Without a plan that runs, it is new, or replaces the only answer", () => {
  assert.deepEqual(ask({}), { name: undefined });
  assert.deepEqual(ask({}, [], [accounts]), {
    ...{ replaces: accounts.id, topic: accounts.topic, name: "Accounts" },
  });
  const text = why({}, [], [accounts, refused]);
  assert.match(text, /“Accounts”.*“Themes”/);
});

test("One that was refused before a project had several plans goes with the next one", () => {
  const old = plan(23, "refused");
  assert.deepEqual(ask({}, [speed], [old]), { ...isVersion, replaces: old.id });
  assert.deepEqual(ask({}, [], [old, accounts]), {
    ...{ replaces: old.id, topic: old.id, name: undefined },
  });
  // A new topic says nothing about it.
  assert.deepEqual(ask({ name: "Search" }, [speed], [old]), { name: "Search" });
});

test("A project has at most five plans that run or wait for the owner", () => {
  const many = Array.from({ length: planLimit - 1 }, (_, i) =>
    plan(30 + i, "running", { name: "Topic " + i }),
  );
  const more = { name: "More" };
  assert.deepEqual(ask(more, many, [refused]), more);
  const text = why(more, many, [accounts]);
  assert.match(text, /at most 5 plans.*“Topic 0”.*“Accounts”/);
  // A version of one of them is not one more, and neither is a new try for the same plan.
  const first = { ...version, topic: many[0].id };
  assert.deepEqual(ask(more, many, [first]), more);
  assert.ok("replaces" in ask({ name: "Accounts" }, many, [accounts]));
  assert.ok("revises" in ask({ changes: many[0].id }, many, [accounts]));
  // It was refused, so it did not count.
  assert.match(why({ name: "Themes" }, many, [accounts, refused]), /at most 5/);
});
