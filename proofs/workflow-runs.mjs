import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";
import { areaViewsOf as viewsOf } from "./lib/views.mjs";
import { workflowIn } from "./lib/workflow.mjs";
import { workflowTools } from "./lib/workflow-start.mjs";

// The tasks that follow a workflow, until each one ends.
await proveDemo(async (demo) => {
  const { page, map, dialog, button, tabs, shot, board, narrow, wide } = demo;
  const { fits, now, openLine, openMore } = demo;
  const views = viewsOf(demo);
  const { toggle } = workflowIn(page);
  const { list, visit } = workflowTools(demo);

  // One is in review, one is ready and one stopped.
  const taskOf = async (number, ...lines) => {
    await visit(`projects/recipes/tasks/example%2Frecipes%23${number}`);
    for (const line of lines) await openLine(line);
  };
  await taskOf(32, "Steps");
  await now.getByText("Reviewing #42").waitFor();
  await openMore();
  await now.getByText("An agent that is working goes on.").waitFor();
  const step = (name) => list.locator("ol > li").filter({ hasText: name });
  await step("Taster").getByText("Finished").waitFor();
  await step("Stopwatch").getByText("Working").waitFor();
  // Both reviewers are in the worktree of the pull request.
  const place = "Worktree of this pull request";
  const refusal = "The worktree of this pull request is not available.";
  for (const name of ["Taster", "Stopwatch"])
    await step(name).getByText(place, { exact: true }).waitFor();
  assert.equal(await list.getByText(place, { exact: true }).count(), 2);
  assert.equal(await list.getByText(refusal).count(), 0);
  await views("running", dialog, now);
  await openLine("Agents");
  // The panel of one names the author and the other one.
  await dialog.locator(".session", { hasText: "Stopwatch" }).click();
  const sharing = dialog.getByRole("heading", {
    name: "Shares its worktree with",
  });
  await sharing.waitFor();
  assert.deepEqual(
    await sharing.locator("~ .line > .break-anywhere").allInnerTexts(),
    ["#32 · Cook Paseo", "#32 · Taster Paseo"],
  );
  await views("neighbours", dialog, sharing);
  await taskOf(32, "Steps", "Agents");
  await openMore();
  await button("Stop the workflow").click();
  await list.getByText("You stopped it.").waitFor();
  await list.getByText("You can still choose Review PR").waitFor();
  // The agent goes on, and the owner can do the step by hand.
  await dialog
    .locator(".session", { hasText: "Stopwatch" })
    .getByText("Working")
    .waitFor();
  await step("Stopwatch").getByText("Working").waitFor();
  assert.equal(await button("Dismiss").count(), 0);
  assert.equal(await button("Resume").count(), 0);
  await button("Review PR").click({ trial: true });
  await shot("stopped-by-me-dark");
  await taskOf(33, "Steps");
  await now.getByText("1 finding stays open.").waitFor();
  // One reviewer got a new worktree, and the task says why.
  await step("Taster").getByText(place, { exact: true }).waitFor();
  assert.equal(await step("Taster").getByText(refusal).count(), 0);
  await step("Stopwatch").getByText("New worktree", { exact: true }).waitFor();
  await step("Stopwatch")
    .getByText(refusal + " An agent is working there.")
    .waitFor();
  await views("ready", dialog, now);
  await taskOf(34, "Steps");
  await now
    .getByText("Stopwatch: Choose a Claude account that is signed in.")
    .waitFor();
  await step("Taster").getByText("Finished").waitFor();
  await step("Stopwatch").getByText("Failed").waitFor();
  // It never started, so it has no worktree.
  assert.equal(await step("Stopwatch").getByText("worktree").count(), 0);
  await now.getByText("A step that already started does not").waitFor();
  await views("stopped", dialog, now);
  // It continues from its step.
  await now.getByRole("button", { name: "Resume", exact: true }).click();
  await now.getByText("Reviewing #44").waitFor();
  await now.getByText("Ducky continues it in less than a minute.").waitFor();
  assert.equal(await now.getByRole("button", { name: "Resume" }).count(), 0);
  await views("resumed", dialog, now);

  // The conflicts of one are being solved, one is ready again and one stopped.
  const solver = list.getByRole("list", { name: "If it gets conflicts" });
  await taskOf(35, "Steps");
  await now.getByText("Fixing conflicts", { exact: true }).waitFor();
  await solver.getByText("Untangler").waitFor();
  await solver.getByText("Started 1 of at most 3 times").waitFor();
  await views("conflicts-running", dialog, now);
  await taskOf(37, "Pull requests");
  await now.getByText("the agent pushed nothing").waitFor();
  await now.getByText("You can still choose Fix conflicts").waitFor();
  await dialog
    .getByRole("button", { name: "Fix conflicts", exact: true })
    .click({ trial: true });
  await views("conflicts-stopped", dialog, now);
  await taskOf(36, "Steps");
  await now
    .getByText("Conflicts were solved after the review.", { exact: false })
    .waitFor();
  await views("conflicts-solved", dialog, now);
  // A ready one can leave the list and go on, or stop.
  await openMore();
  await button("Dismiss").click();
  await button("Dismiss").waitFor({ state: "detached" });
  await solver.getByText("Watching").waitFor();
  await button("Stop the workflow").click();
  await solver.getByText("Off", { exact: true }).waitFor();
  assert.equal(await button("Stop the workflow").count(), 0);

  // One fixes its findings while its pull request has conflicts, and says who solves them.
  const also = dialog.getByText("The pull request also has conflicts.");
  const solved = dialog.getByText("The workflow of its task solves them.");
  await taskOf(50, "Pull requests");
  await now.getByText("Fixing the findings", { exact: true }).waitFor();
  await also.waitFor();
  assert.equal(
    await also.innerText(),
    "The pull request also has conflicts. Ducky fixes them after this step.",
  );
  await solved.waitFor();
  await views("conflicts-later", dialog, now);
  // Without the workflow of the project, the owner has to do it.
  await page.keyboard.press("Escape");
  await tabs.getByText("Workflow").click();
  await toggle.click();
  await page.locator(".toast").getByText("Workflow saved").waitFor();
  await tabs.getByText("Tasks").click();
  await map.getByText("Add a note to a recipe").first().click();
  await openLine("Pull requests");
  // The conflicts come first in the card, so the steps say it.
  await now.getByText("Has conflicts", { exact: true }).waitFor();
  await openLine("Steps");
  await also.waitFor();
  assert.equal(
    await also.innerText(),
    "The pull request also has conflicts. No bot fixes them now, so you have to do it.",
  );
  assert.equal(await solved.count(), 0);
  await now
    .getByRole("button", { name: "Fix conflicts", exact: true })
    .click({ trial: true });
  await views("conflicts-by-hand", dialog, now);
  // A task whose conflicts are being solved has its own text.
  await taskOf(35, "Steps");
  await now.getByText("Fixing conflicts", { exact: true }).waitFor();
  assert.equal(await also.count(), 0);
  // The demo starts over.
  await visit("projects/recipes/tasks/example%2Frecipes%2334");

  // Each of them is one entry, without its agents, and opens its task.
  const toBoard = map.getByRole("button", { name: /^Board/ });
  await page.keyboard.press("Escape");
  await toBoard.click();
  const needs = board.locator(":scope > div").first();
  const cards = needs.locator(":scope > div");
  assert.deepEqual(await cards.locator(".status").allTextContents(), [
    "Broken",
    // The planned agents of three other tasks.
    "Plan · Not started",
    "Plan · Unconfirmed",
    "Plan · Your choice",
    // The plan of the Chief of Staff.
    "Plan · Needs you",
    // The plan that waits for the owner while two others run.
    "Plan to approve",
    "Design to review",
    // The Architect that asks the owner.
    "Needs you",
    "Ready for you",
    "Workflow stopped",
    "Ready for you",
    "Workflow stopped",
    // The ones whose conflicts are being solved, or wait for the fix, need nobody.
    "Has conflicts",
    // The task that a planned agent waits for.
    "Ready to merge",
  ]);
  for (const one of await cards.all()) assert(await fits(one));
  await views("board", map, needs);
  const card = (text) =>
    needs.locator(":scope > div").filter({ hasText: text });
  assert.equal(await card("Convert cups to grams").count(), 1);
  assert.equal(await card("#34 · Taster").count(), 0);
  const total = async () => Number((await toBoard.innerText()).match(/\d+/)[0]);
  // Only a workflow that stopped has the button.
  assert.equal(await button("Resume Convert cups to grams").count(), 0);
  await button("Resume Remember the last portion size").click();
  await page.locator(".toast").getByText("Workflow resumed").waitFor();
  assert.equal(
    await board
      .getByRole("button", { name: "Resume Remember the last portion size" })
      .count(),
    0,
  );
  const before = await total();
  await card("Keep the screen on").getByRole("button").first().click();
  await now.getByText("Workflow stopped").waitFor();
  await openMore();
  await now.getByRole("button", { name: "Dismiss", exact: true }).click();
  await button("Dismiss").waitFor({ state: "detached" });
  await page.keyboard.press("Escape");
  assert.equal(await card("Keep the screen on").count(), 0);
  await button("Dismiss Convert cups to grams").click();
  await card("Convert cups to grams").waitFor({ state: "detached" });
  // Their agents do not come in their place.
  assert.equal(await total(), before - 2);

  // A notification and the search open the task too.
  await visit("open/Workflow%3A10000000-0000-4000-8000-000000000002");
  await dialog
    .getByRole("heading", { name: "Convert cups to grams" })
    .waitFor();
  await now.getByText("Ready for you").waitFor();
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+k");
  await dialog.getByLabel("Search").fill("Workflow:10000000");
  await dialog.locator(".row").filter({ hasText: "Print a shopping" }).click();
  await now.getByText("Reviewing #42").waitFor();
  await page.keyboard.press("Escape");
  await button("Overview").click();
  await narrow();
  assert(await fits(map));
  await wide();
});
