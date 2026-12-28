import "../../testing/setup.ts";
import { fakeServices } from "../../server/services.fixture.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createDucky } from "../../server/server.ts";
import { blockPath } from "../../shared/blocked.ts";
import { checkPath } from "../../shared/final.ts";
import { leadPath } from "../../shared/chat.ts";
import { fixesPath, reviewPath } from "../../shared/local.ts";
import { lessonPath } from "../../shared/lessons.ts";
import { screenshotPath } from "../../shared/screenshots.ts";
import { answer, routes } from "./server.ts";
import { change } from "./state.ts";

const ask = async (path: string, value?: unknown) => {
  const response = await answer(
    path,
    value === undefined ? {} : { method: "POST", body: JSON.stringify(value) },
  );
  return { status: response.status, body: await response.json() };
};

test("the demo answers the same requests as the server", () => {
  const names = (list: { method: string; path: string }[]) =>
    list.map(({ method, path }) => method + " " + path).sort();
  const ducky = createDucky(fakeServices);
  assert.ok(ducky.routes.length > 1);
  // Only an agent asks the first ones, never the page. The browser loads an image from the
  // address in the snapshot, and those of the demo are its own.
  const ofPage = ducky.routes.filter(
    (r) =>
      ![blockPath, fixesPath, leadPath, lessonPath, reviewPath].includes(
        r.path,
      ) &&
      !r.path.startsWith(checkPath) &&
      !r.path.startsWith(screenshotPath),
  );
  assert.deepEqual(names(routes), names(ofPage));
});

test("the demo remembers a change and refuses what it cannot do", async () => {
  const pause = { type: "pause", paused: true };
  assert.deepEqual(await ask("/api/plans", pause), {
    status: 200,
    body: { ok: true },
  });
  const { body } = await ask("/api/snapshot");
  assert.equal(body.plans.paused, true);
  const refused = await ask("/api/projects/missing");
  assert.equal(refused.status, 404);
  assert.equal(typeof refused.body.error, "string");
});

test("the switch of the demo removes the reason of a pause, and nothing else does", async () => {
  const reason = "Sample reason.";
  change((data) => ({
    ...data,
    plans: { ...data.plans!, paused: true, reason },
  }));
  const after = async (request: unknown) => {
    await ask("/api/plans", request);
    const { paused, reason } = (await ask("/api/snapshot")).body.plans;
    return { paused, reason };
  };
  const id = crypto.randomUUID();
  assert.deepEqual(await after({ type: "cancel", id }), {
    paused: true,
    reason,
  });
  assert.deepEqual(await after({ type: "pause", paused: false }), {
    paused: false,
    reason: undefined,
  });
});
