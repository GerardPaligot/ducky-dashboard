import assert from "node:assert/strict";
import { withServices } from "../shared/services.ts";
import { launchBranch } from "../shared/launch.ts";
import { noteIn, said, tryAgain } from "./lib/clicks.mjs";
import { bot } from "./lib/bots.mjs";
import { prove } from "./lib/demo.mjs";
import { openLine } from "./lib/page.mjs";
import { answerOverview } from "./lib/server.mjs";
import { viewsOf } from "./lib/views.mjs";

// A second opinion that did not end in time can still be looked at and stopped.
await prove(
  async ({ page, base, dialog, button, shot, narrow, wide, fits }) => {
    const views = viewsOf({ page, dialog, shot, narrow, wide, fits });
    const synthetic = await answerOverview(page);
    const projectId = crypto.randomUUID();
    const requestId = crypto.randomUUID();
    const sage = bot("p1", "Sage", { kind: "architect", picture: "turtle" });
    const cook = bot("p1", "Cook");
    const critic = bot("p1", "Critic", { kind: "architect" });
    const task = { id: "123", title: "Synthetic task", url: "" };
    const version = "1".repeat(64);
    const [sample] = synthetic.agents;
    let status = "running";
    const reason =
      "The second opinion did not end after 4 hours. Check it, or stop here.";
    const orchestrator = "orca";
    const design = {
      id: "33333333-3333-4333-8333-333333333333",
      ...{ projectId, taskId: task.id, title: task.title },
      state: { kind: "review", version, words: 2 },
      path: "specs/synthetic-task.md",
      createdAt: new Date().toISOString(),
      designer: { agentId: "sample2", botId: sage.id, orchestrator },
      builder: { requestId, botId: cook.id },
      opinion: {
        ...{ id: crypto.randomUUID(), version },
        by: { agentId: sample.id, botId: critic.id, orchestrator },
        state: { kind: "missing", reason },
      },
    };
    synthetic.tasks = [task];
    synthetic.errors = {};
    synthetic.bots = [cook, sage, critic];
    synthetic.projects = [
      withServices({
        id: projectId,
        name: "Example project",
        repository: "example/android",
        workspaceName: "Example",
        workspaceId: "demo",
        sourceId: "p1",
        tasks: { tracker: "asana", kind: "project", id: "345" },
      }),
    ];
    await page.route(/\/api\/page\/(overview|project|task)/, (route) => {
      const agent = {
        ...{ ...sample, orchestrator, status, canOpen: true },
        ...{ url: undefined, branch: launchBranch(requestId) },
      };
      const { pathname } = new URL(route.request().url());
      return route.fulfill({
        json:
          pathname === "/api/page/task"
            ? { task, prs: [] }
            : { ...synthetic, agents: [agent], designs: [design] },
      });
    });
    let opinionText;
    let launched = "uncertain";
    await page.route(/\/api\/page\/(change-)?design\b/, (route) => {
      if (route.request().method() === "POST")
        return route.fulfill({
          json: { assignment: { status: launched, orchestrator } },
        });
      return route.fulfill({
        json: {
          opinion: opinionText,
          ...{ design, now: { text: "First version", version }, notes: [] },
          file: "/work/tree/specs/synthetic-task.md",
        },
      });
    });
    const opinion = dialog.getByRole("region", { name: "Second opinion" });
    const open = async () => {
      await page.goto("about:blank");
      await page.goto(`${base}/#projects/${projectId}/tasks/${task.id}`);
      await openLine(dialog, "Design");
      await opinion.getByText(reason).waitFor();
    };
    await open();
    await button("Stop Critic").click({ trial: true });
    await button("Open Critic in Orca").click({ trial: true });
    // The button that the reason names.
    await button("Stop here").click({ trial: true });
    await views("late");
    // Nothing is left to stop once its agent ended.
    status = "done";
    await open();
    assert.equal(await button("Stop Critic").count(), 0);

    // A message that its tool did not confirm is never called sent.
    design.opinion.state = { kind: "ready" };
    const message = "Read the opinion.";
    opinionText = { text: "Keep the old file.", version, message };
    await page.goto("about:blank");
    await page.goto(`${base}/#projects/${projectId}/tasks/${task.id}`);
    await openLine(dialog, "Design");
    const send = async () => {
      await button("Send to Sage").click();
      await button("Send").click();
    };
    await send();
    const note = noteIn(dialog);
    await note.getByText("Not confirmed", { exact: true }).waitFor();
    await note.getByText("Launch uncertain. Check Orca.").waitFor();
    assert.equal(await page.getByText("Sent to Sage").count(), 0);
    launched = "started";
    await tryAgain(dialog);
    await send();
    await said(page, "Sent to Sage");
    console.log("a late second opinion can still be opened and stopped");
  },
);
