import assert from "node:assert/strict";
import { prove } from "./lib/demo.mjs";
import { noteIn, sends, tryAgain } from "./lib/clicks.mjs";
import { answerProject } from "./lib/server.mjs";

// The feedback of a pull request goes to a new or an existing agent, and a launch
// that failed is sent again with the same ID.
await prove(async (tools) => {
  const { page, base, map, dialog, button, shot } = tools;
  const { tabs, rows, unread, board, card, working } = tools;
  const { inspectCard, feedback, newAgent, openLine, openMore } = tools;
  const { taskChoice, model, reasoning, readPrompt, pickBot, adjust } = tools;
  const agents = dialog.getByRole("group", { name: "Which agent continues?" });
  const session = agents.getByRole("radio", { name: /Test session/ });
  const { synthetic, scoped, projectId } = await answerProject(page);
  const launches = [];
  await page.route("**/api/page/launch", (route) => {
    const req = route.request();
    assert.equal(req.headers()["x-ducky-token"], "example");
    const launch = req.postDataJSON();
    launches.push(launch);
    if (launches.length === 1)
      return route.fulfill({
        status: 503,
        json: { error: "Test interruption." },
      });
    const assignment = {
      ...launch,
      status: "uncertain",
      createdAt: new Date().toISOString(),
    };
    if (launches.length > 2) {
      assignment.status = "started";
      assignment.agentId = launch.existingAgentId ?? "fresh";
      if (launch.existingAgentId) {
        const session = scoped.agents.find(
          (a) => a.id === launch.existingAgentId,
        );
        Object.assign(session, {
          status: "running",
          unread: false,
          prNumber: launch.prNumber,
        });
      } else {
        scoped.agents.push({
          ...synthetic.agents[0],
          id: "fresh",
          title: "New review fixer",
          status: "running",
          unread: false,
          taskLinks: undefined,
          url: "paseo://h/local/agent/fresh",
          prNumber: launch.prNumber,
          workspace: { id: "fresh", name: "Fresh run" },
        });
      }
    }
    scoped.assignments.push(assignment);
    return route.fulfill({ json: { assignment } });
  });
  await page.goto(base);
  await button("Light mode").click();
  await page.goto(base + "/#projects/" + projectId + "/tasks/123");
  await page.reload();
  await dialog.getByRole("link", { name: "Open Asana" }).waitFor();
  // Also with every line open.
  for (const line of await dialog.locator(".task-line > summary").all())
    await line.click();
  assert.equal(await dialog.getByText("Private Asana description").count(), 0);
  const nativeLink = (scope) =>
    scope.getByRole("link", { name: "Open in Paseo" });
  assert.equal(
    await nativeLink(await openLine("Agents")).getAttribute("href"),
    "paseo://h/local/agent/sample1",
  );
  await unread.getByText("Linked only").waitFor();
  await unread.getByText("Example task").waitFor();
  await shot("linked-session");
  // The list of the tasks does not have it.
  await page.goto(base + "/#projects/" + projectId + "/tasks");
  await rows.getByText("Second task").waitFor();
  assert.equal(await rows.getByText("Linked only").count(), 0);
  await page.goto(base + "/#projects/" + projectId + "/tasks/tasks/123");
  await openMore();
  await newAgent.click();
  await pickBot("Builder");
  const prompt = await readPrompt();
  assert.match(prompt, /123[\s\S]*example\/android/);
  assert(!prompt.includes("Private Asana description"));
  assert.equal(launches.length, 0);
  await button("Start Builder").click();
  // Nobody answered, so the page does not know. The same form is still there.
  await noteIn(dialog).getByText("Not confirmed", { exact: true }).waitFor();
  await tryAgain(dialog);
  await button("Start Builder").click();
  await (await openLine("Agents")).getByText(/Unconfirmed/).waitFor();
  assert.equal(launches.length, 2);
  assert.deepEqual(launches[0], launches[1]);
  assert.equal(launches[0].projectId, projectId);
  assert.equal(launches[0].taskId, "123");
  assert.equal(launches[0].existingAgentId, undefined);
  assert.equal(launches[0].prompt, prompt);
  await page.reload();
  await (await openLine("Agents")).getByText(/Unconfirmed/).waitFor();
  await page.keyboard.press("Escape");
  await map.getByRole("button", { name: /^Board/ }).click();
  assert.equal(
    await nativeLink(board).getAttribute("href"),
    "paseo://h/local/agent/sample1",
  );
  assert.equal(await card("Unlinked session").getByRole("button").count(), 1);
  await working.getByText("Unlinked session").waitFor();
  await inspectCard("Finished without PR");
  await newAgent.click();
  assert.equal(await taskChoice.inputValue(), "789");
  // A task that only a branch names cannot be chosen.
  const tasks = await taskChoice.locator("option").allInnerTexts();
  assert(tasks.some((text) => text.startsWith("Second task")));
  assert(!tasks.some((text) => text.startsWith("Linked only")));
  await button("Cancel").click();
  await page.keyboard.press("Escape");
  await feedback("Shared PR", "42");
  await adjust();
  await model.selectOption("sample-model");
  await reasoning.selectOption("low");
  await shot("pr-feedback-new");
  const freshPrompt = await readPrompt();
  await sends(page, "/api/page/launch", () => button("Start Fixer").click());
  await working.getByText("New review fixer").waitFor();
  assert.equal(launches.length, 3);
  assert.equal(launches[2].projectId, projectId);
  assert.equal(launches[2].taskId, undefined);
  assert.equal(launches[2].existingAgentId, undefined);
  assert.equal(launches[2].prNumber, 42);
  assert.equal(launches[2].revision, "a".repeat(40));
  assert.equal(launches[2].model, "sample-model");
  assert.equal(launches[2].reasoning, "low");
  assert.equal(launches[2].profile, "review-fixer");
  assert.equal(launches[2].prompt, freshPrompt);
  assert.equal(
    await nativeLink(card("New review fixer")).getAttribute("href"),
    "paseo://h/local/agent/fresh",
  );
  await feedback("Shared PR", "42", true);
  assert(await button("Send to agent").isDisabled());
  await session.check();
  assert.equal(await agents.getByText(/Unlinked session/).count(), 0);
  const reusePrompt = await readPrompt();
  assert.match(
    reusePrompt,
    /pull\/42[\s\S]*comments[\s\S]*verification succeeds[\s\S]*push/i,
  );
  await shot("pr-feedback-reuse");
  await sends(page, "/api/page/launch", () => button("Send to agent").click());
  await working.getByText("Test session").waitFor();
  assert.equal(launches.length, 4);
  assert.equal(launches[3].existingAgentId, "sample1");
  assert.equal(launches[3].profile, "review-fixer");
  assert.equal(launches[3].prompt, reusePrompt);
  assert.equal(launches[3].model, undefined);
  assert.equal(await card("Test session").count(), 1);
  assert.equal(
    await nativeLink(card("Test session")).getAttribute("href"),
    "paseo://h/local/agent/sample1",
  );
  await board.getByText("Shared PR").waitFor();
  await shot("working-light");
  await button("Dark mode").click();
  await shot("working-dark");
  await inspectCard("Shared PR");
  assert(
    await dialog.getByRole("button", { name: "Reuse agent" }).isDisabled(),
  );
  await shot("pr-panel-dark");
  await page.keyboard.press("Escape");
  await tabs.getByText("Team").click();
  await map.getByText("Linked only").waitFor();
  await map.getByText("Example task").waitFor();
  await shot("linked-agents");

  // An agent keeps its own setup, so a project without bots can still reuse it.
  synthetic.bots = [];
  Object.assign(scoped.agents[0], { status: "done" });
  await page.goto("about:blank");
  await page.goto(base + "/#projects/" + projectId + "/tasks/123");
  await openMore();
  await button("Reuse agent").click();
  await session.check();
  await dialog
    .getByRole("group", { name: "What does it do?" })
    .getByRole("radio", { name: /^Find a cause/ })
    .check();
  assert.equal(await button("Create a bot").count(), 0);
  assert.match(await readPrompt(), /Investigate the cause/);
  await shot("reuse-without-bot");
  await sends(page, "/api/page/launch", () => button("Send to agent").click());
  await dialog.getByRole("link", { name: "Open Asana" }).waitFor();
  assert.equal(launches.length, 5);
  assert.equal(launches[4].existingAgentId, "sample1");
  assert.equal(launches[4].profile, "investigator");
  assert.equal(launches[4].taskId, "123");
  assert.equal(launches[4].bot, undefined);
  assert.equal(launches[4].model, undefined);
});
