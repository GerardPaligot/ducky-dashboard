import assert from "node:assert/strict";
import { workId } from "../services/none/index.ts";
import { eventFor } from "../shared/completions.ts";
import { completionRequest } from "../shared/schema/completions.ts";
import { writtenRequest } from "../shared/schema/written.ts";
import { bot } from "./lib/bots.mjs";
import { sends } from "./lib/clicks.mjs";
import { prove, proveDemo } from "./lib/demo.mjs";
import { later } from "./lib/page.mjs";
import { answerProject, answerTask } from "./lib/server.mjs";
import { press } from "./lib/team.mjs";
import { contrast, viewsOf } from "./lib/views.mjs";

const idea = "Name an unknown plant with the camera";
const path = `projects/plants/tasks/${encodeURIComponent("example/plants#121")}`;

const answer = {
  reason: "Many people asked for it.",
  principles: { state: "none", note: "No file has any." },
  goal: { state: "none", note: "No file has any." },
  test: { state: "yes", note: "30 of 40 people." },
  proofs: [{ how: "measured", what: "30 of 40 people." }],
  details: "The commands.",
};

const pathOf = (dialog) =>
  dialog
    .getByRole("list", { name: "Path of the task" })
    .getByRole("listitem")
    .allTextContents();

// The answer about an idea, and the three clicks after it. Only with the keyboard, on a
// computer and on a phone.
const answered = proveDemo(async (demo) => {
  const { page, base, dialog, rows, now, button, shot } = demo;
  const { narrow, wide, fits, openLine, openTask } = demo;
  const views = viewsOf(demo);
  const visit = async (hash) => {
    await page.goto("about:blank");
    await page.goto(base + "/?demo#" + hash);
  };
  const says = (label) => now.getByText(label, { exact: true }).waitFor();
  const teammate = "Your teammate gets the answer of the evaluation";

  await visit("projects/plants/tasks");
  await rows
    .filter({ hasText: idea })
    .getByText("Do a smaller version", { exact: true })
    .waitFor();
  for (const [size, resize] of [
    ["computer", wide],
    ["phone", narrow],
  ]) {
    await resize();
    // Read it. The first words are the decision and its reason.
    await page.evaluate(() => sessionStorage.clear());
    await visit(path);
    await says("Do a smaller version");
    await now.getByText(/^It helps, but only a list on the phone/).waitFor();
    assert.deepEqual(await now.locator(".evaluation dt").allTextContents(), [
      ...["Principles", "Goal", "Test"],
    ]);
    for (const state of ["Goes against one", "Does not move it", "Yes"])
      await says(state);
    assert.deepEqual(await pathOf(dialog), [
      ...["Evaluation waits for you", "Completed later"],
    ]);
    const proofs = now.locator("summary", { hasText: "The proofs" });
    assert.equal(await now.getByText("Before the test").isVisible(), false);
    await press(proofs);
    for (const how of ["Measured", "Read", "Guessed"]) await says(how);
    await now.getByText("Before the test").waitFor();
    assert(await fits(dialog));
    await shot("proofs-" + size);
    await press(proofs);

    // Leave it. It needs nobody, and can still start or end.
    await press(button("Leave it open"));
    await button("Leave it open").waitFor({ state: "detached" });
    await says("Do a smaller version");
    assert.deepEqual(await pathOf(dialog), [
      ...["Evaluation done", "Completed later"],
    ]);
    await button("Complete the task").waitFor();
    const left = await openLine("Decisions");
    await left.getByText("You left the task open").waitFor();
    await shot("left-" + size);

    // Start the work. The form says that the answer goes along.
    await press(button("Start the work"));
    await dialog.getByRole("heading", { name: idea }).waitFor();
    assert.equal(await dialog.getByText(teammate).count(), 0);
    await press(dialog.getByRole("radio", { name: /^Gardener/ }), {
      use: "Space",
    });
    await dialog.getByText(teammate).waitFor();
    assert(await fits(dialog));
    await shot("start-" + size);
    const start = dialog.getByRole("button", { name: "Start Gardener" });
    await later(start.and(page.locator(":enabled")));
    await press(start);
    await now.waitFor();
    await button("Start the work").waitFor({ state: "detached" });
    const started = await openLine("Decisions");
    await started.getByText("You started the work").waitFor();
    await started.getByText("Do a smaller version").waitFor();

    // Close it. The owner reads the comment first.
    await visit(path);
    await press(button("Complete the task"));
    const comment = now.getByRole("textbox", { name: "Comment on the task" });
    assert.match(await comment.inputValue(), /^Do a smaller version: It helps/);
    assert.equal(await now.locator("button.primary").count(), 1);
    assert(await fits(dialog));
    await shot("close-" + size);
    await press(button("Complete the task"));
    await says("Completing");
    await later(now.getByText("Completed", { exact: true }), {
      within: 20_000,
    });
    assert.deepEqual(await pathOf(dialog), [
      ...["Evaluation done", "Completed done"],
    ]);
  }
  await wide();
  await visit(path);
  await now.waitFor();
  await views("answer");

  // Outside its project, the form is still the one of the project.
  await visit("overview");
  await openTask(idea);
  await button("Start the work").click();
  await dialog.getByRole("radio", { name: /^Gardener/ }).check();
  await dialog.getByText(teammate).waitFor();
  await button("Cancel").click();
  await says("Do a smaller version");

  // The Challenger of another task. Its form says what this use does.
  await visit(path.replace("121", "92"));
  await now.getByRole("button", { name: "Start", exact: true }).click();
  await dialog.getByRole("radio", { name: /^Doubter/ }).check();
  await dialog.getByRole("radio", { name: /^Evaluate the idea/ }).check();
  await dialog.getByText(/30 minutes at most/).waitFor();
  assert.equal(await dialog.getByText(teammate).count(), 0);
  await shot("use");
});

// An idea that the owner writes, in a project with a task list.
const wrote = proveDemo(async (demo) => {
  const { page, base, map, dialog, rows, now, button, shot } = demo;
  const { narrow, wide, fits } = demo;
  for (const [size, resize, title] of [
    ["computer", wide, "Show the plants of a friend"],
    ["phone", narrow, "Share".padEnd(120, "-a-very-long-name")],
  ]) {
    await resize();
    await page.goto(base + "/?demo#projects/plants");
    const evaluate = map.getByRole("button", { name: "Evaluate an idea" });
    await evaluate.scrollIntoViewIfNeeded();
    assert(await fits(map));
    await shot("overview-" + size);
    await press(evaluate);
    await dialog.getByRole("heading", { name: "Evaluate an idea" }).waitFor();
    const start = dialog.getByRole("button", { name: "Start Doubter" });
    await dialog.getByText("Write a title.").waitFor();
    assert(await start.isDisabled());
    await dialog.getByRole("textbox", { name: /^Title/ }).fill(title);
    await dialog.getByText("Write the idea.").waitFor();
    await dialog
      .getByRole("textbox", { name: /^What is the idea/ })
      .fill("Two people care for the same plants, and one of them travels.");
    await dialog.getByText(/30 minutes at most/).waitFor();
    assert(await fits(dialog));
    await later(start.and(page.locator(":enabled")));
    await shot("write-" + size);
    await press(start);
    await dialog.getByRole("heading", { name: title }).waitFor();
    // Until Ducky has the agent, the path is the one of any task.
    await dialog.getByText("Evaluation", { exact: true }).waitFor();
    assert.deepEqual(await pathOf(dialog), [
      ...["Evaluation now", "Completed later"],
    ]);
    await later(now.getByText("Not yet", { exact: true }), { within: 20_000 });
    assert.deepEqual(await now.locator("button.primary").allTextContents(), [
      "Leave it open",
    ]);
    assert(await fits(dialog));
    await shot("written-" + size);
    // No service has this task, so there is no comment to write.
    assert.equal(await button("Complete the task").count(), 0);
    await button("Close").click();
    await map.getByRole("button", { name: /^Tasks/ }).click();
    await rows.filter({ hasText: title }).waitFor();
    assert(await fits(map));
    await rows.filter({ hasText: title }).getByText(title).click();
    await now.getByRole("button", { name: "Done", exact: true }).click();
    await now.getByText("Completed", { exact: true }).first().waitFor();
    await button("Close").click();
  }
});

// Outside the demo: a text that changed, a task that Ducky never closes, a refusal, and a
// step of a plan.
const changed = prove(async (proof) => {
  const { page, base, map, dialog, now, button, shot } = proof;
  const { narrow, wide, fits } = proof;
  const { synthetic, scoped, projectId } = await answerProject(page);
  const [builder] = synthetic.bots;
  const at = new Date().toISOString();
  const id = crypto.randomUUID();
  const completion = {
    ...{ id, projectId, taskId: "123", title: "Example task", createdAt: at },
    digest: "first",
    events: [
      {
        ...{ kind: "evaluated", at, decision: "dont" },
        reason: "Nobody has this problem.",
        principles: { state: "none", note: "No file has any." },
        goal: { state: "none", note: "No file has any." },
        test: { state: "no", note: "0 of 40 people." },
        proofs: [{ how: "measured", what: "0 of 40 people." }],
        details: "The commands.",
      },
    ],
  };
  Object.assign(scoped, { agents: [], completions: [completion], prs: [] });
  scoped.tasks[1].digest = "first";
  Object.assign(synthetic, {
    ...{ agents: [], completions: [completion], tasks: [scoped.tasks[1]] },
    roadmaps: [
      {
        ...{ id: crypto.randomUUID(), projectId, version: "one" },
        ...{ state: { kind: "running", at }, createdAt: at },
        steps: [
          {
            ...{ key: "a", taskId: "123", title: "Example task", url: "" },
            ...{ botId: builder.id, use: "idea-evaluator", launchId: id },
            ...{ direction: "", reason: "First.", after: [], changes: [] },
            state: {
              ...{ kind: "held", told: true },
              reason: "Don't: Nobody has this problem.",
            },
          },
        ],
      },
    ],
  });
  const sent = [];
  let refuse = true;
  await page.route("**/api/page/change-result", (route) => {
    const request = completionRequest.parse(route.request().postDataJSON());
    sent.push(request);
    if (refuse)
      return route.fulfill({
        ...{ status: 409, json: { error: "This result changed." } },
      });
    completion.events = [...completion.events, eventFor(request, at)];
    return route.fulfill({ json: {} });
  });
  const visit = async (hash = "") => {
    await page.goto("about:blank");
    await page.goto(`${base}/#projects/${projectId}/tasks${hash}`);
  };
  const older = now.getByText(
    "This answer is about the older text of the task.",
  );

  // The step of the plan leads to the card.
  await visit();
  const plan = map.locator(".roadmap").first();
  await plan.getByRole("button", { name: /^Answer/ }).click();
  await now.getByText("Don't", { exact: true }).waitFor();
  await now.getByText("0 of 40 people.").first().waitFor();
  assert.equal(await older.count(), 0);

  scoped.tasks[1].digest = "second";
  await visit("/123");
  await older.waitFor();
  assert((await contrast(older)) >= 4.5);
  // Ducky never writes to Asana, so the owner closes this one there.
  await now.getByRole("link", { name: "Complete it in Asana" }).waitFor();
  assert.equal(await button("Complete the task").count(), 0);
  await shot("older");
  await narrow();
  assert(await fits(dialog));
  await shot("older-phone");

  // Also on the overview, where the page of the project is not open.
  await page.goto("about:blank");
  await wide();
  await page.goto(base + "/");
  await page
    .getByRole("complementary", { name: "Needs you" })
    .getByRole("button")
    .filter({ hasText: "Don't" })
    .filter({ hasText: "Example task" })
    .click();
  await older.waitFor();

  await button("Leave it open").click();
  await now.getByText("This result changed.").waitFor();
  refuse = false;
  const leave = () => button("Leave it open").click();
  await sends(page, "/api/page/change-result", leave);
  await button("Leave it open").waitFor({ state: "detached" });
  assert.deepEqual(sent.at(-1), { type: "leave", id, at });

  // Without an agent tool, the reason is in text.
  synthetic.projects[0].services.agents.tools = [];
  await narrow();
  await visit("/123");
  assert(await button("Start the work").isDisabled());
  await now.getByText("This project has no agent tool").first().waitFor();
  await shot("off-phone");
});

// What the page sends for a text: the idea, then its agent.
const writes = prove(async (proof) => {
  const { page, base, map, dialog } = proof;
  const { server, project } = await answerTask(page);
  server.bots = [bot(project.sourceId, "Doubter", { kind: "challenger" })];
  await page.goto(`${base}/#projects/${project.id}`);
  await map.getByRole("button", { name: "Evaluate an idea" }).click();
  await dialog.getByRole("textbox", { name: /^Title/ }).fill("Read it aloud");
  await dialog
    .getByRole("textbox", { name: /^What is the idea/ })
    .fill("Some people cannot look at the page.");
  const start = dialog.getByRole("button", { name: "Start Doubter" });
  await later(start.and(page.locator(":enabled")));
  await sends(page, "/api/page/launch", () => start.click());
  await dialog
    .getByRole("heading", { name: "Evaluate an idea" })
    .waitFor({ state: "detached" });
  const [[first, text], [second, launch]] = server.posts;
  assert.deepEqual(
    [first, second],
    ["/api/page/save-text", "/api/page/launch"],
  );
  assert.equal(writtenRequest.parse(text).idea, true);
  assert.equal(launch.profile, "idea-evaluator");
  assert.equal(launch.taskId, text.id);
  assert.equal(launch.workflow, undefined);
  assert.match(launch.prompt, /Some people cannot look at the page/);
});

// The lists of a project with a task list do not have the text of the owner, but the
// teammate who starts the work and its final check read it.
const builds = prove(async (proof) => {
  const { page, base, now, dialog, button, shot } = proof;
  const { server, project } = await answerTask(page);
  const { id: projectId, sourceId } = project;
  const at = new Date().toISOString();
  const text = "Some people cannot look at the page.";
  const taskId = workId(crypto.randomUUID());
  const coder = bot(sourceId, "Builder");
  const chief = bot(sourceId, "Lead", { kind: "chief" });
  const events = [{ kind: "evaluated", at, decision: "do", ...answer }];
  events.push(
    ...[{ kind: "approved", at, comment: "" }],
    ...[{ kind: "asked", at, reason: "Somebody opened it again." }],
  );
  const reader = bot(sourceId, "Reader", { kind: "reviewer" });
  server.bots = [coder, chief, reader];
  server.workflows = {
    ...{ runs: [], answering: [] },
    saved: [
      {
        ...{ sourceId, on: true, openPR: true, fix: "author" },
        ...{ review: [reader.id], final: chief.id },
      },
    ],
    places: [{ sourceId, in: "ducky", summary: true }],
    merging: [{ sourceId, by: "you", since: at, guarded: [] }],
  };
  server.completions = [
    {
      ...{ id: crypto.randomUUID(), projectId, taskId, createdAt: at },
      ...{ title: "Read it aloud", digest: "first", events },
    },
  ];
  let fails = true;
  await page.route("**/api/page/task?*task=work*", (route) =>
    fails
      ? route.fulfill({ status: 502, json: { error: "Not now." } })
      : route.fulfill({
          json: {
            task: {
              ...{ id: taskId, title: "Read it aloud", url: "", text },
              ...{ digest: "first", projects: [{ id: projectId, name: "" }] },
            },
            prs: [],
          },
        }),
  );
  const visit = async () => {
    await page.goto("about:blank");
    await page.goto(base + "/");
    await page
      .getByRole("complementary", { name: "Needs you" })
      .getByRole("button")
      .filter({ hasText: "Read it aloud" })
      .click();
  };
  await visit();
  await now.getByText(/^Ducky cannot read the text of this idea/).waitFor();
  assert(await button("Start the work").isDisabled());
  fails = false;
  await visit();
  // The task was not completed, so the card says why and keeps the decision.
  await now.getByText("Do it", { exact: true }).waitFor();
  await now.getByText("Somebody opened it again.").waitFor();
  await now.getByText(answer.reason).waitFor();
  await shot("not-completed");
  await button("Start the work").click();
  await dialog.getByRole("radio", { name: /^Builder/ }).check();
  const start = dialog.getByRole("button", { name: "Start Builder" });
  await later(start.and(page.locator(":enabled")));
  await sends(page, "/api/page/launch", () => start.click());
  await start.waitFor({ state: "detached" });
  const launch = server.posts.find(([to]) => to === "/api/page/launch")[1];
  assert.equal(launch.taskId, taskId);
  assert.ok(launch.prompt.includes(text));
  assert.ok(JSON.stringify(launch.workflow).includes(text));
});

await Promise.all([answered, wrote, changed, writes, builds]);
