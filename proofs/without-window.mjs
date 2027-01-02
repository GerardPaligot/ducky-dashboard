import assert from "node:assert/strict";
import * as clock from "../browser/demo/data/alone.ts";
import { bot } from "./lib/bots.mjs";
import { prove } from "./lib/demo.mjs";
import { openLine } from "./lib/page.mjs";
import { answerOverview } from "./lib/server.mjs";
import { viewsOf } from "./lib/views.mjs";
import { withServices } from "../shared/services.ts";

// Ducky on a computer that cannot show a folder, and whose Orca has no window. No button
// asks for what cannot work there.

const cannotShow = { folder: true, tools: ["orca"] };

// Opens a task of the only project, and gives what the clipboard then has.
async function toolsOf({ page, base, button }, projectId, taskId) {
  await page
    .context()
    .grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
  return {
    async open() {
      await page.goto("about:blank");
      await page.goto(
        `${base}/#projects/${projectId}/tasks/${encodeURIComponent(taskId)}`,
      );
    },
    async copied() {
      await button("Copy the path").click();
      await page.getByText("Path copied").first().waitFor();
      return page.evaluate(() => navigator.clipboard.readText());
    },
  };
}

// The file of a design, and its agent.
await prove(async ({ page, base, dialog, button, ...more }) => {
  const views = viewsOf({ page, dialog, ...more });
  const overview = await answerOverview(page);
  const projectId = crypto.randomUUID();
  const sage = bot("p1", "Sage", { kind: "architect", picture: "turtle" });
  const cook = bot("p1", "Cook");
  const [task] = overview.tasks;
  const file = "/work/tree/specs/synthetic-task.md";
  const design = {
    id: crypto.randomUUID(),
    ...{ projectId, taskId: task.id, title: task.title },
    state: { kind: "review", version: "1".repeat(64), words: 2 },
    ...{ path: "specs/synthetic-task.md", createdAt: new Date().toISOString() },
    designer: { agentId: "sample1", botId: sage.id, orchestrator: "orca" },
    builder: { requestId: crypto.randomUUID(), botId: cook.id },
  };
  Object.assign(overview.agents[0], {
    ...{ orchestrator: "orca", status: "done", canOpen: true, url: undefined },
  });
  Object.assign(overview, {
    ...{ tasks: [task], errors: {}, bots: [cook, sage], designs: [design] },
    projects: [
      withServices({
        ...{ id: projectId, name: "Example project", sourceId: "p1" },
        ...{ workspaceName: "Example", workspaceId: "demo" },
        repository: "example/android",
        tasks: { tracker: "asana", kind: "project", id: "345" },
      }),
    ],
  });
  await page.route(/\/api\/page\/(project|task)\?/, (route) =>
    route.fulfill({
      json: route.request().url().includes("/api/page/task?")
        ? { task, prs: [] }
        : { ...overview, designs: undefined },
    }),
  );
  const now = { text: "First version", version: design.state.version };
  await page.route(/\/api\/page\/design\?/, (route) =>
    route.fulfill({ json: { design, now, file, notes: [] } }),
  );
  const { open, copied } = await toolsOf(
    { page, base, button },
    projectId,
    task.id,
  );
  const openers = ["Open the file in Orca", "Open Sage in Orca"];
  await open();
  await openLine(dialog, "Design");
  for (const name of openers) await button(name).waitFor();
  assert.equal(await button("Copy the path").count(), 0);

  overview.cannotShow = cannotShow;
  await open();
  await openLine(dialog, "Design");
  assert.equal(await copied(), file);
  for (const name of openers) assert.equal(await button(name).count(), 0, name);
  await views("design");
  console.log("a design gives its path where Orca has no window");
});

// The folder of finished work.
await prove(async ({ page, base, dialog, button, ...more }) => {
  const views = viewsOf({ page, dialog, ...more });
  const overview = await answerOverview(page);
  const { agents, assignments, bots, project, run, source, task } = clock;
  const projectId = crypto.randomUUID();
  const mine = (record) => ({ ...record, projectId });
  Object.assign(overview, {
    ...{ agents, bots, errors: {}, sources: [source] },
    tasks: [task],
    assignments: assignments.map(mine),
    projects: [{ ...project, id: projectId }],
    workflows: { saved: [clock.workflow], runs: [mine(run)] },
  });
  await page.route(/\/api\/page\/(project|task)\?/, (route) =>
    route.fulfill({
      json: route.request().url().includes("/api/page/task?")
        ? { task, prs: [] }
        : overview,
    }),
  );
  const { open, copied } = await toolsOf(
    { page, base, button },
    projectId,
    task.id,
  );
  await open();
  await button("Open the folder").waitFor();
  assert.equal(await button("Copy the path").count(), 0);

  overview.cannotShow = cannotShow;
  await open();
  assert.equal(await copied(), run.local.end.path);
  assert.equal(await button("Open the folder").count(), 0);
  await views("folder");
  console.log(
    "finished work gives the path of its folder where nothing shows it",
  );
});
