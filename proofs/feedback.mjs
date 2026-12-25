import assert from "node:assert/strict";
import { prove } from "./lib/demo.mjs";
import { answerProject } from "./lib/server.mjs";

// The feedback of a pull request goes to a new or an existing agent, and a launch
// that failed is sent again with the same ID.
await prove(async (tools) => {
  const { page, base, map, dialog, button, shot } = tools;
  const { tabs, rows, unread, board, card, working } = tools;
  const { inspectCard, feedback } = tools;
  const { taskChoice, job, model, reasoning, preview, pickBot, adjust } = tools;
  const { synthetic, scoped, projectId } = await answerProject(page);
  const launches = [];
  await page.route("**/api/launch", (route) => {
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
  assert.equal(await dialog.getByText("Private Asana description").count(), 0);
  const nativeLink = (scope) =>
    scope.getByRole("link", { name: "Open in Paseo" });
  assert.equal(
    await nativeLink(dialog).getAttribute("href"),
    "paseo://h/local/agent/sample1",
  );
  await unread.getByText("Linked only").waitFor();
  await unread.getByText("Example task").waitFor();
  assert.equal(await rows.getByText("Linked only").count(), 0);
  await shot("linked-session");
  await dialog.getByText("New agent").click();
  assert.equal(
    await dialog.getByRole("option", { name: "Linked only" }).count(),
    0,
  );
  await pickBot("Builder");
  await dialog.getByText(/Prompt preview/).click();
  const prompt = await preview.innerText();
  assert.match(prompt, /123[\s\S]*example\/android/);
  assert(!prompt.includes("Private Asana description"));
  assert.equal(launches.length, 0);
  await button("Launch agent").click();
  await dialog.getByText(/Test interruption/).waitFor();
  await button("Launch agent").click();
  await dialog.getByText(/Unconfirmed/).waitFor();
  assert.equal(launches.length, 2);
  assert.deepEqual(launches[0], launches[1]);
  assert.equal(launches[0].projectId, projectId);
  assert.equal(launches[0].taskId, "123");
  assert.equal(launches[0].existingAgentId, undefined);
  assert.equal(launches[0].prompt, prompt);
  await page.reload();
  await dialog.getByText(/Unconfirmed/).waitFor();
  await page.keyboard.press("Escape");
  await tabs.getByText("Attention").click();
  assert.equal(
    await nativeLink(board).getAttribute("href"),
    "paseo://h/local/agent/sample1",
  );
  assert.equal(await card("Unlinked session").getByRole("button").count(), 1);
  await working.getByText("Unlinked session").waitFor();
  await inspectCard("Finished without PR");
  await dialog.getByText("New agent").click();
  assert.equal(await taskChoice.inputValue(), "789");
  await button("Cancel").click();
  await page.keyboard.press("Escape");
  await feedback("Shared PR", "42");
  await adjust();
  await model.selectOption("sample-model");
  await reasoning.selectOption("low");
  await shot("pr-feedback-new");
  const freshPrompt = await preview.innerText();
  await button("Launch agent").click();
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
  const existing = dialog.getByLabel("Existing agent");
  await existing.selectOption("sample1");
  assert.equal(await existing.getByText(/Unlinked session/).count(), 0);
  await dialog.getByText(/Prompt preview/).click();
  const reusePrompt = await preview.innerText();
  assert.match(
    reusePrompt,
    /pull\/42[\s\S]*comments[\s\S]*verification succeeds[\s\S]*push/i,
  );
  await shot("pr-feedback-reuse");
  await button("Send to agent").click();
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
  await tabs.getByText("Agents").click();
  await map.getByText("Linked only").waitFor();
  await map.getByText("Example task").waitFor();
  await shot("linked-agents");

  // An agent keeps its own setup, so a project without bots can still reuse it.
  synthetic.bots = [];
  Object.assign(scoped.agents[0], { status: "done" });
  await page.goto("about:blank");
  await page.goto(base + "/#projects/" + projectId + "/tasks/123");
  await button("Reuse agent").click();
  await existing.selectOption("sample1");
  await job.selectOption("investigator");
  assert.equal(await button("Create a bot").count(), 0);
  assert.match(await preview.textContent(), /Investigate the cause/);
  await shot("reuse-without-bot");
  await button("Send to agent").click();
  await dialog.getByRole("link", { name: "Open Asana" }).waitFor();
  assert.equal(launches.length, 5);
  assert.equal(launches[4].existingAgentId, "sample1");
  assert.equal(launches[4].profile, "investigator");
  assert.equal(launches[4].taskId, "123");
  assert.equal(launches[4].bot, undefined);
  assert.equal(launches[4].model, undefined);
});
