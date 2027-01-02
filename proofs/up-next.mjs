import assert from "node:assert/strict";
import { withServices } from "../shared/services.ts";
import { prove, proveDemo } from "./lib/demo.mjs";
import { answerOverview } from "./lib/server.mjs";

const section = (map) =>
  map.locator("section").filter({
    has: map.page().getByRole("heading", { name: /^Up next/ }),
  });

// Overview says which task to start next, and why.
await proveDemo(async (demo) => {
  const { page, map, dialog, button, shot, wide, narrow, fits } = demo;
  const next = section(map);
  const rows = next.locator(".row.task");
  await rows.first().waitFor();
  assert.deepEqual(
    await rows.evaluateAll((all) =>
      all.map((row) => [
        row.querySelector("b").firstChild.textContent,
        row.querySelector("small").textContent,
      ]),
    ),
    [
      ["Update tracker blocking rules", "Overdue by 2 days · Unblocks 1 task"],
      ["Paste text without its style", "Due tomorrow"],
      ["Support headings and lists", "Unblocks 1 task"],
      ["Show the wind of the next hours", "Unblocks 1 task"],
      ["Sign in with an email address", "Next in its project"],
    ],
  );
  // It is ready, but one of its subtasks is open.
  assert.equal(await next.getByText("Sync notes between devices").count(), 0);
  // The list of one project does not say what blocks each task.
  assert.equal(await next.getByText(/may be incomplete/).count(), 1);
  await next.scrollIntoViewIfNeeded();
  await shot("dark");
  await button("Light mode").click();
  await next.scrollIntoViewIfNeeded();
  await shot("light");
  await narrow();
  await next.scrollIntoViewIfNeeded();
  assert(await next.getByText("Due tomorrow").isVisible());
  assert(await fits(map));
  await shot("mobile");
  await wide();
  await next.getByText("Support headings and lists").click();
  await dialog
    .getByRole("heading", { name: "Support headings and lists" })
    .waitFor();
  await button("Start").click();
  await demo.addBot();
  await button("Start Executor").click({ trial: true });
  await shot("launch");
  await button("Cancel").click();
  await page.keyboard.press("Escape");
  assert.equal(await next.getByRole("button", { name: "View all" }).count(), 0);
});

// Nothing to start, then a source that failed.
await prove(async ({ page, map, base, shot }) => {
  const synthetic = await answerOverview(page);
  const related = (...tasks) => ({ tasks, unchecked: 0 });
  const other = { id: "124", title: "Other", url: "", completed: false };
  const next = section(map);
  const warning = next.getByText(
    "Ducky could not check everything, so this list may be incomplete.",
  );
  synthetic.agents = [];
  await page.goto(base);
  // Without a project, there is nothing to suggest.
  await next.getByText("Link a project to see").waitFor();
  // The menu has only what something in Ducky uses, which is the tool of its folder.
  const sources = page.locator(".sources");
  await sources.getByText("Paseo", { exact: true }).waitFor();
  assert.equal(await sources.locator(".status").count(), 1);
  synthetic.errors = {};
  await page.reload();
  await next.getByText("Link a project to see").waitFor();
  assert.equal(await warning.count(), 0);
  await shot("unlinked");
  await next.getByRole("button", { name: "Open Projects" }).click();
  await map.getByRole("heading", { name: "Projects", exact: true }).waitFor();
  synthetic.projects = [
    withServices({
      id: "one",
      name: "Example",
      repository: "example/app",
      sourceId: "p1",
      workspaceId: "w1",
      workspaceName: "Base",
      tasks: { tracker: "asana", kind: "project", id: "7" },
      uses: [{ id: "asana", role: "tasks" }],
    }),
  ];
  // The list of a project that is not open can be old, and Up next says it.
  const hours = new Date(Date.now() - 3 * 3_600_000 - 60_000).toISOString();
  synthetic.known = "1";
  await page.route("**/api/page/known", (route) =>
    route.fulfill({
      json: {
        ...{ version: "1", projects: [], sources: [], unavailable: [] },
        ...{ bots: [], teams: [], follows: [], starred: [] },
        ...{ counts: [], health: [] },
        lists: [{ projectId: "one", readAt: hours, tasks: [] }],
      },
    }),
  );
  synthetic.errors = {};
  synthetic.tasks = [
    {
      id: "123",
      title: "Synthetic task",
      url: "",
      openSubtasks: 0,
      relations: { blockedBy: related(other), blocking: related() },
    },
  ];
  await page.goto(base);
  await next
    .getByText("No task is ready to start. 1 task is blocked.")
    .waitFor();
  const asana = sources.locator(".passed").getByText("Asana", { exact: true });
  await asana.waitFor();
  assert.equal(await warning.count(), 0);
  await next.getByText("Some lists were read 3h ago.").waitFor();
  await shot("empty");
  synthetic.errors = { github: "Unavailable" };
  await page.reload();
  await warning.waitFor();
  await shot("incomplete");
  const ready = { blockedBy: related(), blocking: related() };
  synthetic.tasks = Array.from({ length: 6 }, (_, i) => ({
    ...synthetic.tasks[0],
    id: String(200 + i),
    title: `Ready task ${i + 1}`,
    relations: ready,
  }));
  synthetic.errors = {};
  await page.reload();
  // The five first ones, and no more.
  await next.getByText("Ready task 5").waitFor();
  assert.equal(await next.locator(".row.task").count(), 5);
  assert.equal(await next.getByText("Ready task 6").count(), 0);
  synthetic.errors = { github: "Unavailable" };
  synthetic.tasks = [];
  await page.reload();
  await next.getByText("No task is ready to start.", { exact: true }).waitFor();
  synthetic.errors = {};
  await page.reload();
  await next
    .getByText("No task is ready to start. No task is blocked.")
    .waitFor();
});
