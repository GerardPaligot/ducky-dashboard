import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createCheck } from "./workflows-check.ts";

test("A check of each minute whose list is older than the one of a signal skips that work", async () => {
  const advanced: number[] = [];
  // Only the check of each minute sends work back without the owner.
  let followed = 0;
  const run = { id: "run", projectId: "app", state: { kind: "waiting" } };
  const none = { list: () => [], latest: () => [], open: () => [] };
  // The list of the check of each minute, which was asked for first.
  let listed = 50;
  const { tick, check } = createCheck(
    {
      ...{ designs: none, plans: none },
      completions: { get: () => undefined },
      projects: { list: () => [{ id: "app" }] },
      workflows: { runs: () => [run], run: () => run },
    } as never,
    {
      ending: {
        open: () => ({ rest: [], moves: [] }),
        holds: () => false,
      },
      talking: {
        hasUnsettled: () => false,
        first: async () => {},
        settle: async () => {},
      },
      catalogAndAgents: async () => ({ catalog: { at: listed } }),
      linkedAgents: async () => {},
      lookingHere: () => () => {},
      woken: async () => new Set(),
      retire: async () => {},
      follow: async () => void followed++,
      offAt: () => {},
      goingOn: () => [],
      mayAsk: () => true,
      noteWaiting: () => {},
      isPaused: () => false,
      advance: async (_: unknown, { at }: { at: number }) => {
        advanced.push(at);
      },
    } as never,
  );

  await check("run", async () => ({ at: 100 }) as never);
  assert.equal(followed, 0);
  await tick({} as never);
  assert.deepEqual(advanced, [100]);
  listed = 200;
  await tick({} as never);
  assert.deepEqual(advanced, [100, 200]);
  assert.equal(followed, 1);
});
