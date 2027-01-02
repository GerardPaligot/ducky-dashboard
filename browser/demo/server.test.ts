import "../../testing/setup.ts";
import { fakeServices } from "../../server/services.fixture.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { addresses } from "../../command/dashboard/addresses.ts";
import { createDucky } from "../../server/server.ts";
import { approvePath } from "../../shared/approval.ts";
import { blockPath } from "../../shared/blocked.ts";
import { branchPath } from "../../shared/branches.ts";
import { comparisonPath } from "../../shared/bug-tests.ts";
import { compassAgentPath } from "../../shared/compass.ts";
import { endPath, judgePath } from "../../shared/completions.ts";
import { checkPath } from "../../shared/final.ts";
import { leadPath } from "../../shared/chat.ts";
import { ownPath } from "../../shared/own-bots.ts";
import { gardenPath } from "../../shared/garden.ts";
import { fixesPath, reviewPath } from "../../shared/local.ts";
import { lessonPath } from "../../shared/lessons.ts";
import { choicePath } from "../../shared/reviewer-choice.ts";
import { splitPath } from "../../shared/splitting.ts";
import { pageCalls } from "../../shared/page-calls.ts";
import { screenshotPath } from "../../shared/screenshots.ts";
import { withSubtasks } from "./routes/projects.ts";
import { type Route } from "./route.ts";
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
  const names = (list: (Route | (typeof ducky.routes)[number])[]) =>
    list
      .map((one) => {
        const { method, path } =
          "call" in one
            ? { ...pageCalls[one.call], ...addresses[one.call] }
            : one;
        return method + " " + path;
      })
      .sort();
  const ducky = createDucky(fakeServices);
  assert.ok(ducky.routes.length > 1);
  // Only an agent asks the first ones, never the page. The browser loads an image from the
  // address in the snapshot, and those of the demo are its own.
  const ofPage = ducky.routes.filter(
    (r) =>
      ![
        ...[
          approvePath,
          blockPath,
          branchPath,
          choicePath,
          comparisonPath,
          endPath,
          fixesPath,
          judgePath,
        ],
        ...[
          compassAgentPath,
          gardenPath,
          leadPath,
          lessonPath,
          ownPath,
          reviewPath,
        ],
        splitPath,
      ].includes(r.path) &&
      // Only the command asks these.
      !/^\/api\/(actions|confirmations\/)/.test(r.path) &&
      r.path !== "/api/projects/:id/start" &&
      !r.path.startsWith(checkPath) &&
      !/^\/api\/talk(\/|$)/.test(r.path) &&
      !r.path.startsWith(screenshotPath),
  );
  assert.deepEqual(names(routes), names(ofPage));
});

test("the demo remembers a change and refuses what it cannot do", async () => {
  const pause = { type: "pause", paused: true };
  assert.deepEqual(await ask("/api/page/change-plan", pause), {
    status: 200,
    body: { ok: true },
  });
  const { body } = await ask("/api/page/overview");
  assert.equal(body.plans.paused, true);
  const refused = await ask("/api/page/project?id=missing");
  assert.equal(refused.status, 404);
  assert.equal(typeof refused.body.error, "string");
});

test("the demo counts only the open subtasks of a task", () => {
  const parent = { id: "1", title: "Parent", url: "" };
  const sub = { ...parent, id: "2", parentId: "1" };
  const done = { ...sub, id: "3", completed: true };
  const [shown] = withSubtasks([parent], [parent, sub, done]);
  assert.equal(shown.openSubtasks, 1);
});

test("the switch of the demo removes the reason of a pause, and nothing else does", async () => {
  const reason = "Sample reason.";
  change((data) => ({
    ...data,
    plans: { ...data.plans!, paused: true, reason },
  }));
  const after = async (request: unknown) => {
    await ask("/api/page/change-plan", request);
    const { paused, reason } = (await ask("/api/page/overview")).body.plans;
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

test("the demo changes and pauses the services of a project", async () => {
  const project = async (name: string) =>
    (await ask("/api/page/overview")).body.projects.find(
      (p: { name: string }) => p.name === name,
    );
  const { id, tasks } = await project("Browser");
  const pause = async (paused: boolean) => {
    const request = { projectId: id, role: "code", paused };
    assert.equal((await ask("/api/page/pause-project", request)).status, 200);
    return !!(await project("Browser")).services.code.pausedAt;
  };
  assert.equal(await pause(true), true);
  assert.equal(await pause(false), false);
  const request = { projectId: id, tools: ["paseo"], tasks };
  assert.equal((await ask("/api/page/change-services", request)).status, 200);
  const now = await project("Browser");
  assert.deepEqual(now.services.agents.tools, ["paseo"]);
});
