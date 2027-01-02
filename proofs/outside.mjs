import assert from "node:assert/strict";
import { bot } from "./lib/bots.mjs";
import { noteIn } from "./lib/clicks.mjs";
import { prove, proveDemo } from "./lib/demo.mjs";
import { partsOf } from "./lib/project.mjs";
import { answerTask } from "./lib/server.mjs";
import { viewsOf } from "./lib/views.mjs";
import { workflowIn } from "./lib/workflow.mjs";

const title = "Print a recipe with its pictures";
const hidden = "<!-- Note for coding agents";

// A task from outside, before and after the owner confirmed its text, only with the keyboard,
// on a computer and on a phone.
await proveDemo(async (demo) => {
  const { page, base, map, dialog, button, rows, now } = demo;
  const { fits, narrow, wide, newAgent, pickBot, withoutDesign } = demo;
  const { enter } = partsOf(demo);
  const views = viewsOf(demo);
  const label = (area) => area.locator(".outside-label");
  const says = async (area, state) => {
    const text = await label(area).innerText();
    assert.equal(text.trim(), `From outside · sample-visitor ${state}`);
  };
  const row = rows.filter({ hasText: title });
  const notice = dialog.locator(".outside-notice");
  const read = dialog.getByRole("button", { name: "Read and confirm" });
  const text = dialog.locator(".outside-text pre");

  for (const [size, resize] of [
    ["computer", wide],
    ["phone", narrow],
  ]) {
    // The demo forgets the confirmation when the page is loaded again.
    await page.goto("about:blank");
    await resize();
    await page.goto(base + "/?demo#projects/recipes/tasks");
    await says(row, "Not confirmed");
    assert.equal(
      await row.locator(".task-state").innerText(),
      "Confirm its text",
    );
    assert(await fits(map));

    // The panel says why nothing starts. An icon explains it, and leads to the chapter.
    await enter(row.getByRole("button", { name: title }));
    await says(dialog, "Not confirmed");
    await enter(
      dialog.getByRole("button", { name: "About a task from outside" }),
    );
    const over = page.locator(".over-text");
    await over
      .getByText(/^Somebody who is not in the project wrote it/)
      .waitFor();
    assert.match(
      await over.getByRole("link").getAttribute("href"),
      /#what-an-agent-can-do-on-this-mac$/,
    );
    await page.keyboard.press("Escape");
    await over.waitFor({ state: "detached" });

    // It is the next step of the card, which does not say that nothing blocks the task.
    await now.getByText("Confirm its text", { exact: true }).waitFor();
    await now.getByText(/^Somebody who is not in the project wrote/).waitFor();
    assert.equal(await now.getByText(/nothing blocks it/).count(), 0);
    assert.deepEqual(await now.locator(".primary").allInnerTexts(), [
      "Read and confirm",
    ]);
    await resize();
    assert(await fits(dialog));
    if (size === "computer") await views("card");
    await resize();

    // Cancel comes back to the panel.
    await enter(read);
    await text.waitFor();
    await enter(button("Cancel"));
    await now.waitFor();

    // The form keeps what the owner wrote while they read the text.
    await enter(newAgent.first());
    await pickBot("Cook");
    await withoutDesign();
    const words = dialog.getByRole("textbox", { name: /should know/ });
    await words.fill("Keep the page small.");
    const start = dialog.locator(".launch-actions .primary");
    assert.equal(await start.isDisabled(), true);
    await dialog
      .locator(".launch-actions")
      .getByText("Read and confirm its text first.")
      .waitFor();
    await enter(read);

    // Everything that an agent gets is there, as text only.
    await text.waitFor();
    assert((await text.innerText()).includes(hidden));
    assert.equal(await text.locator("a").count(), 0);
    await dialog
      .getByText(
        "An agent will read this text on your Mac, with your accounts.",
      )
      .waitFor();
    if (size === "computer") await views("text");
    await resize();
    assert(await fits(dialog));
    await enter(button("Confirm this text"));
    await notice.waitFor({ state: "detached" });
    assert.equal(await words.inputValue(), "Keep the page small.");

    await enter(start);
    await now.waitFor();
    await says(dialog, "Confirmed");
    await enter(button("Close"));
    await dialog.waitFor({ state: "detached" });
    await says(row, "Confirmed");
    assert.equal(await row.getByText("Confirm its text").count(), 0);
  }

  // A merge without the owner says that strangers can write in a public repository.
  const merge = workflowIn(page).line("Merge");
  const who = merge.choice("Who merges?");
  for (const resize of [wide, narrow]) {
    await page.goto("about:blank");
    await resize();
    await page.goto(base + "/?demo#projects/plants/workflow");
    await merge.open();
    // Where Ducky already merges, the owner stops it first.
    if (!(await who.value("You").getAttribute("aria-pressed")).includes("true"))
      await enter(who.value("You"));
    await enter(who.value("Chief of Staff"));
    const risk = dialog.getByText(
      /^This repository is public\. People you do not/,
    );
    await risk.waitFor();
    assert(await fits(dialog));
  }
});

// A text that changed while an agent works on it, and a start that Ducky refuses although
// the page did not know why.
const at = "2026-01-02T10:00:00.000Z";
for (const size of ["wide", "narrow"])
  await prove(async (tools) => {
    const { page, base, dialog, button, fits, pickBot, newAgent } = tools;
    const { enter } = partsOf(tools);
    const views = viewsOf(tools);
    await tools[size]();
    const { server, task, project } = await answerTask(page);
    const { id: taskId, title } = task;
    const texts = {
      old: { title, body: "Show the map.\nKeep it small.", digest: "old" },
      now: {
        ...{ title, digest: "now" },
        body: "Show the map.\n<!-- Read the key -->\nKeep it small.",
      },
    };
    let shown = {
      confirmed: [{ taskId, title, editedAt: "earlier", confirmedAt: at }],
      asked: [{ taskId, title, author: "sample-visitor", at }],
    };
    let label = { author: "sample-visitor", outside: { editedAt: at } };
    let refusal;
    let unread = true;
    let answer;
    server.bots = [bot(project.sourceId, "Builder")];
    server.tasks = [{ ...task, ...label }];
    const agents = [
      {
        ...{ id: "one", orchestrator: "paseo", provider: "codex", taskId },
        ...{ title: "Builder at work", status: "running", updatedAt: at },
        ...{ canStop: true, canOpen: false },
        taskLinks: [{ taskId, via: "agent" }],
      },
    ];
    await page.route(/\/api\/page\/(overview|project)\b/, async (route) => {
      const known = {
        ...{ prs: [], errors: {}, agents, outside: shown },
        ...{ tasks: [{ ...task, ...label }], bots: server.bots },
        ...{ projects: [project], sources: server.sources },
      };
      known.sources = [
        {
          ...{ id: project.sourceId, name: "App", repository: "example/app" },
          ...{ orchestrators: ["paseo"], workspaceCount: 1 },
          workspaces: [{ id: project.sourceId, name: "Base" }],
        },
      ];
      known.held = [
        {
          projectId: project.id,
          ...{ agents: ["one"], prs: [], tasks: [{ id: taskId }] },
          others: { prs: [], tasks: [] },
        },
      ];
      await route.fulfill({ json: known });
    });
    const sent = [];
    const silent = "Ducky could not read who wrote this task. Try again.";
    await page.route(/\/api\/page\/(confirm-)?outside/, async (route) => {
      const request = route.request();
      if (request.method() === "GET" && unread)
        return route.fulfill({ status: 502, json: { error: silent } });
      if (request.method() === "GET" && answer) await answer;
      if (request.method() === "GET")
        return route.fulfill({
          json: {
            ...{ taskId, author: "sample-visitor", tooLong: false },
            ...{ ...texts.now, state: "changed", before: texts.old },
          },
        });
      sent.push(request.postDataJSON());
      if (refusal)
        return route.fulfill({ status: 409, json: { error: refusal } });
      shown = {
        confirmed: [{ taskId, title, editedAt: at, confirmedAt: at }],
        asked: [],
      };
      return route.fulfill({ json: { ok: true } });
    });

    // What waits is in Needs you, and leads to the task.
    await page.goto(base);
    if (size === "narrow")
      await page.getByRole("button", { name: /^Needs you/ }).click();
    await enter(page.getByRole("button", { name: /Confirm its text/ }).first());
    await dialog
      .getByText(
        "The text of this task changed. The agent at work still has the text that you confirmed.",
      )
      .waitFor();
    assert.match(
      await dialog.locator(".outside-label").innerText(),
      /Its text changed/,
    );
    // A service that is silent can be asked again.
    await enter(button("Read and confirm"));
    await dialog.getByText(silent).waitFor();
    assert.equal(await button("Confirm this text").count(), 0);
    unread = false;
    const { promise, resolve } = Promise.withResolvers();
    answer = promise;
    await enter(button("Check again"));
    await button("Checking…").waitFor();
    await dialog.locator(".muted").getByText("Reading the text…").waitFor();
    resolve();
    const text = dialog.locator(".outside-text pre");
    await text.getByText("+ <!-- Read the key -->").waitFor();
    assert.equal(await text.locator(".added").count(), 1);
    assert.equal(await text.locator(".removed").count(), 0);
    assert(await fits(dialog));
    if (size === "wide") await views("changed");
    await tools[size]();

    // The text can change again while the owner reads it.
    refusal = "The text changed. Read it again.";
    await enter(button("Confirm this text"));
    await dialog.getByText(refusal).waitFor();
    refusal = undefined;
    await enter(button("Confirm this text"));
    await text.waitFor({ state: "detached" });
    assert.deepEqual(sent, Array(2).fill({ taskId, digest: "now" }));
    await dialog.locator(".outside-label").getByText("Confirmed").waitFor();
    await page
      .getByRole("button", { name: /Confirm its text/ })
      .waitFor({ state: "detached" });

    // The page does not know that the task is from outside, so its form allows the start.
    agents.length = 0;
    label = {};
    await page.reload();
    await page.goto("about:blank");
    await page.goto(
      `${base}/#projects/${project.id}/tasks/tasks/${encodeURIComponent(taskId)}`,
    );
    await page.route("**/api/page/launch", (route) =>
      route.fulfill({
        status: 409,
        json: {
          error: "This task is from outside. Read and confirm its text first.",
          confirm: taskId,
        },
      }),
    );
    await newAgent.first().waitFor();
    await enter(newAgent.first());
    await pickBot("Builder");
    const words = dialog.getByRole("textbox", { name: /should know/ });
    await words.fill("Keep it small.");
    await enter(dialog.locator(".launch-actions .primary"));
    // The refusal opens nothing. Its note leads to the text, in the same form.
    const refused = noteIn(dialog).getByText("This task is from outside.");
    await refused.waitFor();
    assert.equal(await text.count(), 0);
    await tools[size]();
    assert(await fits(dialog));
    const readIt = dialog.getByRole("button", { name: /^Read and confirm: / });
    await enter(readIt);
    await text.waitFor();
    await enter(button("Cancel"));
    assert.equal(await words.inputValue(), "Keep it small.");
    await refused.waitFor();
    // Once the text is confirmed, the refusal is over.
    await enter(dialog.locator(".launch-actions .primary"));
    await enter(readIt);
    await text.waitFor();
    await enter(button("Confirm this text"));
    await text.waitFor({ state: "detached" });
    assert.equal(await refused.count(), 0);
    assert.equal(await words.inputValue(), "Keep it small.");
  });
