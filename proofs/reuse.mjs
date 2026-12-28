import assert from "node:assert/strict";
import { prove, proveDemo } from "./lib/demo.mjs";
import { answerProject } from "./lib/server.mjs";
import { contrast } from "./lib/views.mjs";

const parts = ({ button, dialog }) => {
  const agents = dialog.getByRole("group", { name: "Which agent continues?" });
  // Its name also has the bot that started the agent.
  const send = dialog.getByRole("button", { name: /^Send to / });
  return {
    reuse: dialog.getByRole("button", { name: "Reuse agent" }),
    send,
    agents,
    agent: (title) => agents.getByRole("radio", { name: title }),
    chosen: agents.getByRole("radio", { checked: true }),
    // Without an agent, the form says why it cannot send.
    unsent: async () => {
      await dialog.getByText("Choose an agent.", { exact: true }).waitFor();
      assert(await button("Send to agent").isDisabled());
    },
    gone: dialog.getByText("This agent is busy or unavailable."),
    titles: () => agents.locator("small:first-of-type").allInnerTexts(),
  };
};

// A task offers only its own agents. The demo has a task with one, with several and
// with none.
await proveDemo(async (demo) => {
  const { page, base, dialog, button, shot, narrow, wide, fits } = demo;
  const { taskChoice, pickBot, openMore } = demo;
  const { reuse, send, unsent, agents, agent, chosen, gone, titles } =
    parts(demo);
  const openTask = (project, id) =>
    page.goto(
      `${base}/?demo#projects/${project}/tasks/${encodeURIComponent(id)}`,
    );

  await button("Light mode").click();
  await openTask("browser", "1000");
  await openMore();
  // The keyboard opens the form with the only agent already chosen.
  await reuse.focus();
  await page.keyboard.press("Enter");
  await agents.waitFor();
  assert(await agent("Fix native input focus… · Reviewer").isChecked());
  assert.deepEqual(await titles(), ["Fix native input focus… · Reviewer"]);
  // The form is about this task, so it has no field to choose another one.
  await dialog.getByText("Browser · Asana 1000", { exact: true }).waitFor();
  assert.equal(await taskChoice.count(), 0);
  await pickBot("Implementer");
  await button("Send to Reviewer").click({ trial: true });
  await shot("one-light");

  await button("Cancel").click();

  await openTask("browser", "2001");
  await openMore();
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
  assert(await agent("Fix native input focus… · Reviewer").isChecked());
  await taskChoice.selectOption("1004");
  assert(await agent("Fix native input focus… · Reviewer").isChecked());
  await pickBot("Implementer");
  await send.click({ trial: true });
  await button("Cancel").click();

  await page.keyboard.press("Escape");
  await button("Dark mode").click();
  await openTask("notes", "example/notes#19");
  await openMore();
  await reuse.click();
  await agents.waitFor();
  assert.equal(await chosen.count(), 0);
  assert.deepEqual((await titles()).sort(), [
    "Highlight the words found",
    "Ignore accents in a search",
    "Keep the index up to date",
    "Search in the archive",
    "Show the best notes first",
  ]);
  await unsent();
  assert.equal(await gone.count(), 0);
  // Without a bot, the logo of its tool stands for an agent.
  assert.equal(await agents.locator(".round svg").count(), 5);
  assert.deepEqual(
    new Set(await agents.locator(".round").allInnerTexts()),
    new Set([""]),
  );
  assert((await contrast(agents.locator(".round").first())) >= 3);
  // The keyboard chooses one.
  await agents.getByRole("radio").first().focus();
  await page.keyboard.press("Space");
  assert.equal(await chosen.count(), 1);
  const wanted = agent("Keep the index up to date");
  for (let n = 0; n < 5 && !(await wanted.isChecked()); n++)
    await page.keyboard.press("ArrowDown");
  assert(await wanted.isChecked());
  await send.click({ trial: true });
  await shot("several-dark");
  await narrow();
  assert(await fits(dialog));
  await shot("several-mobile");
  await wide();
  // From an agent, the list has the agents of the whole project.
  await page.goto(base + "/?demo#open/Agent%3Ademo-search-index");
  await reuse.click();
  assert(await wanted.isChecked());
  const all = await titles();
  assert(all.includes("Keep the index up to date"));
  assert(all.includes("#12 · Write the code"));
});

// On the live page, agents change while the panel or the form is open.
await prove(async (live) => {
  const { page, base, dialog, button, shot, taskChoice } = live;
  const {
    reuse,
    send,
    unsent,
    agent: card,
    chosen,
    gone,
    titles,
  } = parts(live);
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
  const openTask = async (id) => {
    await page.goto("about:blank");
    await page.goto(`${base}/#projects/${projectId}/tasks/${id}`);
    await live.openMore();
    await reuse.waitFor();
  };

  // An agent of both tasks is offered for each. The others only for their own.
  await openTask("456");
  await reuse.click();
  await card("Shared session").waitFor();
  assert(await card("Shared session").isChecked());
  assert.deepEqual(await titles(), ["Shared session"]);
  await openTask("123");
  await reuse.click();
  await card("Own session").waitFor();
  assert.equal(await chosen.count(), 0);
  assert.deepEqual(await titles(), ["Shared session", "Own session"]);
  await unsent();
  await card("Shared session").check();
  await live.pickBot("Builder");
  await send.click({ trial: true });

  // The chosen agent starts to work, and the other one does not replace it.
  await card("Own session").check();
  await send.click({ trial: true });
  own.status = "running";
  await page.clock.runFor(16000);
  await gone.waitFor();
  assert.deepEqual(await titles(), ["Shared session"]);
  assert.equal(await chosen.count(), 0);
  await unsent();
  await shot("busy");
  // Another refresh does not choose the only one left. The owner does.
  await page.clock.runFor(16000);
  assert.equal(await chosen.count(), 0);
  await unsent();
  await card("Shared session").check();
  assert.equal(await gone.count(), 0);
  await send.click({ trial: true });
  await button("Cancel").click();

  // From the panel of an agent, the form offers every agent for any task.
  own.status = "done";
  await page.goto("about:blank");
  await page.goto(base + "/#projects/" + projectId);
  await live.tabs.getByText("Team").click();
  await live.map.locator(".agent", { hasText: "Shared session" }).click();
  await reuse.click();
  await card("Third session").waitFor();
  assert(await card("Shared session").isChecked());
  assert.deepEqual(await titles(), [
    "Shared session",
    "Own session",
    "Third session",
  ]);
  await taskChoice.selectOption("789");
  assert(await card("Shared session").isChecked());
  await live.pickBot("Builder");
  await send.click({ trial: true });
  await button("Cancel").click();

  // Every agent of the task is busy, while one of another task is not.
  shared.status = own.status = "running";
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
  await (
    await live.openLine("Agents")
  )
    .getByText("Started · Agent unavailable")
    .waitFor();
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
