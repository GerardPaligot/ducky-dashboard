import assert from "node:assert/strict";
import { prove, proveDemo } from "./lib/demo.mjs";
import { pullMerged } from "../shared/workflows-words.ts";
import { later } from "./lib/page.mjs";
import { partsOf } from "./lib/project.mjs";
import { answerProject } from "./lib/server.mjs";
import { viewsOf } from "./lib/views.mjs";

const address = (project, number) =>
  `/?demo#projects/${project}/tasks/tasks/${encodeURIComponent(`example/${project}#${number}`)}`;

const words = "Show the whole week, not only today.";

// The goal of a bot beside its name, and the correction of the owner, only with the keyboard,
// on a computer and on a phone.
await proveDemo(async (demo) => {
  const {
    page,
    base,
    dialog,
    now,
    button,
    wide,
    narrow,
    fits,
    openLine,
    openTask,
  } = demo;
  const { enter } = partsOf(demo);
  const views = viewsOf(demo);
  const goal = dialog.getByRole("region", { name: "Goal", exact: true });
  const visit = async (project, number) => {
    await page.goto("about:blank");
    await page.goto(base + address(project, number));
    await now.waitFor();
  };

  // One task has a goal. The others say nothing about it.
  for (const [project, number] of [
    ["recipes", 40],
    ["plants", 88],
    ["plants", 112],
  ]) {
    await visit(project, number);
    assert.equal(await goal.count(), 0, `${project}#${number}`);
  }

  for (const [size, resize] of [
    ["computer", wide],
    ["phone", narrow],
  ]) {
    await page.evaluate(() => sessionStorage.clear());
    await resize();
    await visit("plants", 83);
    const title = goal.locator("summary");
    await title.getByText("Botanist", { exact: true }).waitFor();
    await title.getByText(/^Goal: The page of the garden shows if/).waitFor();
    const rest = goal.getByText("Not included", { exact: true });
    assert.equal(await rest.isVisible(), false);
    if (size === "computer") await views("closed");
    // The page starts from the size of its views.
    await resize();
    await enter(title);
    await rest.waitFor();
    await goal.getByText("How it will know", { exact: true }).waitFor();
    if (size === "computer") await views("open");
    await resize();

    // Cancel sends nothing, and gives the focus back.
    await enter(button("Not what I meant"));
    const field = goal.getByRole("textbox", { name: "What you meant" });
    assert.equal(await button("Send to the bot").isDisabled(), true);
    await field.fill("Nothing.");
    await enter(button("Cancel"));
    await field.waitFor({ state: "detached" });
    assert.equal(await goal.locator(":focus").count(), 1);

    // What the owner wrote is still there after the panel was closed.
    await enter(button("Not what I meant"));
    // The field has the focus.
    await page.keyboard.type(words);
    await button("Close").click();
    await dialog.waitFor({ state: "detached" });
    await openTask("Read the weather of my town");
    assert.equal(await field.inputValue(), words);
    // The words answer the goal that the owner read, also when there is a new one now.
    const changed = goal.getByText(/^The goal changed while you were writing/);
    assert.equal(await changed.count(), 0);
    await button("Close").click();
    await dialog.waitFor({ state: "detached" });
    await page.evaluate(() => {
      const name = Object.keys(sessionStorage).find((k) => /goal/.test(k));
      const { text } = JSON.parse(sessionStorage.getItem(name));
      const at = "2026-01-02T12:00:00.000Z";
      sessionStorage.setItem(name, JSON.stringify({ at, text }));
    });
    await openTask("Read the weather of my town");
    await changed.waitFor();
    assert.equal(await field.inputValue(), words);
    if (size === "computer") await views("writing");
    await resize();
    assert(await fits(dialog), size);

    // The bot works, so the words wait. Then it says its goal again.
    await enter(button("Send to the bot"));
    await goal.getByText(/^The bot does not have your words yet/).waitFor();
    assert.equal(await field.count(), 0);
    assert.equal(await button("Not what I meant").count(), 0);
    assert.equal(await goal.locator(":focus").count(), 1);
    if (size === "computer") await views("waiting");
    await resize();
    await later(goal.getByText(/^The bot has your words/), { within: 20_000 });
    await later(goal.getByText(/rain of this week/), { within: 20_000 });
    const changedAt = goal.getByText(/· Changed/);
    await changedAt.waitFor();
    // It stays in the sentence of the goal.
    const flow = await changedAt.evaluate((el) => getComputedStyle(el).display);
    assert.equal(flow, "inline");
    await button("Not what I meant").waitFor();
    // Its card still says where the code is, and nothing asks the owner.
    await now.getByText("Writing the code", { exact: true }).waitFor();

    const history = await openLine("History");
    const said = history.getByRole("list", { name: "Goals of the bots" });
    await said.getByText(words, { exact: true }).waitFor();
    await said.getByText(/shows if it rains today/).waitFor();
    if (size === "computer") await views("history");
  }
});

// Outside the demo: the code is merged while the owner writes what they meant.
await prove(async (tools) => {
  const { page, base, dialog, button, openLine } = tools;
  const { projectId, scoped, synthetic } = await answerProject(page);
  const id = crypto.randomUUID();
  const at = new Date().toISOString();
  const launch = {
    ...{ requestId: id, projectId, taskId: "123", workspaceId: "demo" },
    ...{ profile: "auto", provider: "codex", orchestrator: "paseo" },
    ...{ createdAt: at, status: "started" },
  };
  const said = { goal: "A reader keeps their place.", excluded: "The rest." };
  const goals = [
    {
      ...{ id, projectId, taskId: "123", corrections: [], open: true },
      goals: [{ at, ...said, check: "I read the position." }],
    },
  ];
  Object.assign(synthetic, { goals, assignments: [launch] });
  Object.assign(scoped, { assignments: [launch] });
  await page.goto(`${base}/#projects/${projectId}/tasks/123`);
  const goal = dialog.getByRole("region", { name: "Goal", exact: true });
  await button("Not what I meant").click();
  await goal.getByRole("textbox", { name: "What you meant" }).fill(words);
  const { url } = scoped.prs[0];
  const workflows = {
    saved: [],
    runs: [
      {
        ...{ id, projectId, taskId: "123", title: "Example task" },
        ...{ createdAt: at, botId: synthetic.bots[0].id },
        pull: { number: 42, url },
        state: { kind: "stopped", step: "code", reason: pullMerged, at },
        steps: [{ id: "code", by: synthetic.bots[0].id, requestId: id }],
      },
    ],
  };
  Object.assign(synthetic, { workflows });
  Object.assign(scoped, { workflows });
  await later(goal, { within: 20_000, state: "detached" });
  const texts = (await openLine("Decisions")).getByRole("region", {
    name: "Text that was not sent",
  });
  await texts.getByText(words, { exact: true }).waitFor();
  await texts.getByRole("button", { name: "Copy" }).waitFor();
  await texts.getByRole("button", { name: "Remove" }).click();
  await texts.waitFor({ state: "detached" });
  const kept = await page.evaluate(() =>
    Object.keys(sessionStorage).filter((k) => /goal/.test(k)),
  );
  assert.deepEqual(kept, []);
});
