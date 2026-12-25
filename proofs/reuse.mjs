import assert from "node:assert/strict";
import { prove, proveDemo } from "./lib/demo.mjs";
import { answerProject } from "./lib/server.mjs";

const parts = ({ button, dialog }) => ({
  reuse: dialog.getByRole("button", { name: "Reuse agent" }),
  send: button("Send to agent"),
  // Send stays disabled after the check of the task, which also disables it.
  unsent: async () => {
    await dialog
      .getByText("Checking task references…")
      .waitFor({ state: "detached" });
    assert(await button("Send to agent").isDisabled());
  },
  existing: dialog.getByLabel("Existing agent"),
  gone: dialog.getByText("This agent is busy or unavailable."),
  // The titles in the list, without the empty choice.
  titles: async () =>
    (
      await dialog
        .getByLabel("Existing agent")
        .locator("option")
        .allInnerTexts()
    )
      .slice(1)
      .map((text) => text.split(" · ")[0]),
});

// A task offers only its own agents. The demo has a task with one, with several and
// with none.
await proveDemo(async (demo) => {
  const { page, base, dialog, button, shot, narrow, wide, fits } = demo;
  const { taskChoice, pickBot } = demo;
  const { reuse, send, unsent, existing, gone, titles } = parts(demo);
  const openTask = (project, id) =>
    page.goto(
      `${base}/?demo#projects/${project}/tasks/${encodeURIComponent(id)}`,
    );

  await button("Light mode").click();
  await openTask("browser", "1000");
  // The keyboard opens the form with the only agent already chosen.
  await reuse.focus();
  await page.keyboard.press("Enter");
  await existing.waitFor();
  assert.equal(await existing.inputValue(), "demo-review");
  assert.deepEqual(await titles(), ["Review tab restoration"]);
  await pickBot("Implementer");
  await send.click({ trial: true });
  await shot("one-light");

  // Another task clears the agent, and the first one does not choose it again.
  await taskChoice.selectOption("2000");
  assert.equal(await existing.inputValue(), "");
  assert.deepEqual(await titles(), []);
  await unsent();
  assert.equal(await gone.count(), 0);
  await shot("task-changed-light");
  await taskChoice.selectOption("1000");
  assert.equal(await existing.inputValue(), "");
  await unsent();

  await button("Cancel").click();

  await openTask("browser", "2000");
  await dialog.getByText("This task has no agent yet.").waitFor();
  assert(await reuse.isDisabled());
  await shot("none-light");
  await narrow();
  assert(await fits(dialog));
  await shot("none-mobile");
  await wide();

  // The panel of an agent still offers it for any task.
  await page.goto(base + "/?demo#open/Agent%3Ademo-review");
  await reuse.click();
  assert.equal(await existing.inputValue(), "demo-review");
  await taskChoice.selectOption("1004");
  assert.equal(await existing.inputValue(), "demo-review");
  await pickBot("Implementer");
  await send.click({ trial: true });
  await button("Cancel").click();

  await page.keyboard.press("Escape");
  await button("Dark mode").click();
  await openTask("notes", "example/notes#19");
  await reuse.click();
  assert.equal(await existing.inputValue(), "");
  assert.deepEqual((await titles()).sort(), [
    "Highlight the words found",
    "Ignore accents in a search",
    "Keep the index up to date",
    "Search in the archive",
    "Show the best notes first",
  ]);
  await unsent();
  assert.equal(await gone.count(), 0);
  // The keyboard chooses one.
  await existing.focus();
  await page.keyboard.type("Keep");
  assert.equal(await existing.inputValue(), "demo-search-index");
  await send.click({ trial: true });
  await shot("several-dark");
  await narrow();
  assert(await fits(dialog));
  await shot("several-mobile");
  await wide();
  // Without a task, the list has the agents of the whole project.
  await taskChoice.selectOption("");
  assert.equal(await existing.inputValue(), "demo-search-index");
  const all = await titles();
  assert(all.includes("Keep the index up to date"));
  assert(all.includes("Sync notes between devices"));
});

// On the live page, agents change while the panel or the form is open.
await prove(async (live) => {
  const { page, base, dialog, button, shot, taskChoice } = live;
  const { reuse, send, unsent, existing, gone, titles } = parts(live);
  const { synthetic, scoped, projectId } = await answerProject(page);
  const agent = (id, title, tasks, status = "done") => ({
    ...synthetic.agents[0],
    id,
    title,
    status,
    unread: false,
    url: undefined,
    workspace: { id: "tree-" + id, name: title },
    taskLinks: tasks.map((taskId) => ({ taskId, via: "agent" })),
  });
  const shared = agent("shared", "Shared session", ["123", "456"]);
  const own = agent("own", "Own session", ["123"]);
  const third = agent("third", "Third session", ["789"]);
  const agents = [shared, own, third];
  synthetic.agents = scoped.agents = agents;
  // They work in worktrees that Ducky made.
  synthetic.assignments = scoped.assignments = agents.map((a) => ({
    requestId: crypto.randomUUID(),
    projectId,
    orchestrator: "paseo",
    provider: "codex",
    profile: "auto",
    status: "started",
    createdAt: new Date().toISOString(),
    agentId: a.id,
    workspaceId: a.workspace.id,
  }));
  await page.route("**/api/projects/*/tasks/*", (route) => {
    const id = new URL(route.request().url()).pathname.split("/").at(-1);
    const task = scoped.tasks.find((t) => t.id === id);
    return route.fulfill({ json: { task, prs: [] } });
  });
  await page.clock.install();
  const openTask = async (id) => {
    await page.goto("about:blank");
    await page.goto(`${base}/#projects/${projectId}/tasks/${id}`);
    await reuse.waitFor();
  };

  await openTask("123");
  await reuse.click();
  assert.equal(await existing.inputValue(), "");
  assert.deepEqual(await titles(), ["Shared session", "Own session"]);
  await existing.selectOption("shared");
  await live.pickBot("Builder");
  await send.click({ trial: true });

  // An agent of both tasks stays. One of the first task only does not.
  await taskChoice.selectOption("456");
  assert.equal(await existing.inputValue(), "shared");
  await send.click({ trial: true });
  await taskChoice.selectOption("123");
  await existing.selectOption("own");
  await taskChoice.selectOption("456");
  assert.equal(await existing.inputValue(), "");
  assert.deepEqual(await titles(), ["Shared session"]);
  await unsent();
  assert.equal(await gone.count(), 0);
  await taskChoice.selectOption("");
  assert.deepEqual(await titles(), [
    "Shared session",
    "Own session",
    "Third session",
  ]);

  // The chosen agent starts to work, and the other one does not replace it.
  await taskChoice.selectOption("123");
  await existing.selectOption("own");
  await send.click({ trial: true });
  own.status = "running";
  await page.clock.runFor(16000);
  await gone.waitFor();
  assert.deepEqual(await titles(), [
    "Agent no longer available",
    "Shared session",
  ]);
  assert.equal(await existing.inputValue(), "own");
  await unsent();
  await shot("busy");
  // A change of task clears it too, with its warning.
  await taskChoice.selectOption("456");
  assert.equal(await existing.inputValue(), "");
  assert.equal(await gone.count(), 0);
  // A refresh with only one agent left does not choose it.
  await page.clock.runFor(16000);
  assert.equal(await existing.inputValue(), "");
  await button("Cancel").click();

  // Every agent of the task is busy, while one of another task is not.
  shared.status = "running";
  await openTask("123");
  const busy = dialog.getByText(
    "The agents of this task cannot be reused now.",
  );
  await busy.waitFor();
  assert(await reuse.isDisabled());
  await shot("none-reusable");
  // The panel also lists a launch whose agent is gone.
  scoped.assignments[1].taskId = "456";
  synthetic.agents = scoped.agents = [third];
  await openTask("456");
  await dialog.getByText("Started · Agent unavailable").waitFor();
  await busy.waitFor();
  assert(await reuse.isDisabled());
  // A tool that does not answer may hide agents, so its reason comes first.
  synthetic.errors = scoped.errors = { orca: "Unavailable" };
  for (const id of ["123", "456"]) {
    await openTask(id);
    await dialog
      .getByText("Reuse is unavailable while Ducky cannot check Orca.")
      .waitFor();
    assert(await reuse.isDisabled());
    assert.equal(await busy.count(), 0);
    assert.equal(await dialog.getByText("has no agent yet").count(), 0);
  }
  await shot("unanswered");
});
