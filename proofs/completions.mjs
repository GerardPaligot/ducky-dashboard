import assert from "node:assert/strict";
import { eventFor } from "../shared/completions.ts";
import { completionRequest } from "../shared/schema/completions.ts";
import { prove, proveDemo } from "./lib/demo.mjs";
import { later } from "./lib/page.mjs";
import { partsOf } from "./lib/project.mjs";
import { answerProject } from "./lib/server.mjs";
import { areaViewsOf, contrast, viewsOf } from "./lib/views.mjs";

const [ended, asks, kept, ready] = [
  ["Find why two plants share one reminder", 110],
  ["Compare the services for the weather", 112],
  ["Measure how fast the photos load", 113],
  ["Check who can read the notes", 114],
];

// How a task without a pull request ends: in the lists, with the keyboard, on a computer
// and on a phone. The demo writes nothing to GitHub.
await proveDemo(async (demo) => {
  const { page, base, map, dialog, rows, now, button, wide, narrow } = demo;
  const { openLine, openTask } = demo;
  const { enter } = partsOf(demo);
  const views = viewsOf(demo);
  const areaViews = areaViewsOf(demo);
  const list = async () => {
    await page.goto("about:blank");
    await page.goto(base + "/?demo#projects/plants/tasks");
    await rows.first().waitFor();
  };
  const close = async () => {
    await button("Close").click();
    await dialog.waitFor({ state: "detached" });
  };
  const rowOf = ([title]) =>
    rows.filter({ has: page.getByText(title, { exact: true }) });
  const says = (label) => now.getByText(label, { exact: true }).waitFor();

  // The list says what became of each task, and none of them is ready to start.
  await list();
  for (const [task, label] of [
    [asks, "Needs your answer"],
    [kept, "Kept open"],
    [ready, "Result ready"],
  ]) {
    await rowOf(task).getByText(label, { exact: true }).waitFor();
    assert.equal(
      await rowOf(task).getByText("Ready", { exact: true }).count(),
      0,
    );
  }
  await areaViews("list", map, rowOf(asks));
  await page.goto(base + "/?demo");
  const next = map.locator("section").filter({
    has: page.getByRole("heading", { name: /^(Up next|Ready to start)/ }),
  });
  await next.first().waitFor();
  for (const [title] of [ended, asks, kept, ready])
    assert.equal(await next.getByText(title).count(), 0, title);
  await page.goto(base + "/?demo#projects/plants/tasks");
  await rows.first().waitFor();
  await map.getByRole("button", { name: /^Board/ }).click();
  for (const [lane, [title]] of [
    ["Needs you", asks],
    ["Needs you", ready],
    ["Waiting", kept],
  ])
    await map
      .locator(".board > div")
      .filter({
        has: page.getByRole("heading", { name: new RegExp("^" + lane) }),
      })
      .getByRole("button")
      .filter({ hasText: title })
      .waitFor();

  // The same steps on both, only with the keyboard.
  for (const [size, resize] of [
    ["wide", wide],
    ["phone", narrow],
  ]) {
    // The demo starts again, and must not find what the owner wrote before.
    await page.evaluate(() => sessionStorage.clear());
    await list();
    await resize();
    // The answer goes to the same agent. Its next result is checked, and completes the task.
    await openTask(asks[0]);
    const answer = now.getByRole("textbox", {
      name: "Your answer to the agent",
    });
    assert.match(await answer.inputValue(), /^Yes, but put the free ones/);
    await answer.focus();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("Only the free ones.");
    await enter(button("Send to the agent"));
    for (const label of ["Working", "Checking the result", "Completed"])
      await later(now.getByText(label, { exact: true }), { within: 20_000 });
    await now.getByText(/^Ducky completed it/).waitFor();
    const decisions = await openLine("Decisions");
    await enter(
      decisions.locator("summary", { hasText: "You wrote to its agent" }),
    );
    await decisions.getByText("Only the free ones.").waitFor();
    await decisions.getByText("The new result has what was missing.").waitFor();
    if (size === "wide") await views("answered");
    await close();

    // The owner changes the comment, then completes it.
    await openTask(ready[0]);
    const comment = now.getByRole("textbox", { name: "Comment on the task" });
    assert.match(await comment.inputValue(), /^Only the owner of a plant/);
    await comment.fill("Only the owner reads them.");
    await enter(button("Complete the task"));
    await says("Completing");
    await later(now.getByText("Completed", { exact: true }), {
      within: 20_000,
    });
    await now.getByText(/^You completed it/).waitFor();
    assert.equal(await dialog.getByText("Text that was not sent").count(), 0);
    await close();

    // One that is kept open can go on, or end.
    await openTask(kept[0]);
    await enter(button("Ask for more"));
    const more = now.getByRole("textbox", { name: "What the agent must do" });
    await more.waitFor();
    assert(await button("Send to the agent").isDisabled());
    if (size === "wide") await views("more");
    await enter(button("Complete the task"));
    // Each field keeps its own text.
    await comment.fill("The photos load fast.");
    await enter(button("Ask for more"));
    assert.equal(await more.inputValue(), "");
    await more.fill("Measure the large ones too.");
    await enter(button("Complete the task"));
    assert.equal(await comment.inputValue(), "The photos load fast.");
    await close();
  }
  await wide();

  // What came back stays with the task that Ducky completed.
  await page.goto(
    `${base}/?demo#projects/plants/tasks/${encodeURIComponent("example/plants#" + ended[1])}`,
  );
  const history = await openLine("Decisions");
  await history.getByText("Both plants have the same").waitFor();
  await history.getByText(/^The result names the cause/).waitFor();
  await views("completed");
});

// Outside the demo: a step of a plan that waits for an answer, an Asana task, and the requests.
await prove(async (proof) => {
  const { page, base, map, now, button, shot, narrow, wide, fits } = proof;
  const { dialog, openLine } = proof;
  const views = viewsOf(proof);
  const { synthetic, scoped, projectId } = await answerProject(page);
  const [builder] = synthetic.bots;
  const at = new Date().toISOString();
  const [id, second] = [crypto.randomUUID(), crypto.randomUUID()];
  const question = "May the test use a paid account?";
  const completion = {
    ...{ id, projectId, taskId: "123", title: "Example task", createdAt: at },
    events: [
      {
        ...{ kind: "question", at, because: "cost", question },
        recommend: "Use the free one.",
      },
    ],
  };
  const step = (key, taskId, title, more) => ({
    ...{ key, title, taskId, url: "", botId: builder.id, changes: [] },
    ...{ direction: "", reason: "It comes first.", after: [], ...more },
  });
  const steps = [
    step("a", "123", "Example task", {
      state: { kind: "held", reason: question, told: true },
      launchId: id,
    }),
    step("b", "456", "Second task", {
      ...{ state: { kind: "waiting" }, launchId: second },
      after: [{ step: "a", until: "finished" }],
    }),
  ];
  Object.assign(scoped, { agents: [], completions: [completion], prs: [] });
  Object.assign(synthetic, {
    ...{ agents: [], completions: [completion] },
    roadmaps: [
      {
        ...{ id: crypto.randomUUID(), projectId, steps, version: "one" },
        ...{ state: { kind: "running", at }, createdAt: at },
      },
    ],
  });
  const sent = [];
  let refuse = true;
  await page.route("**/api/completions", (route) => {
    const request = completionRequest.parse(route.request().postDataJSON());
    sent.push(request);
    if (refuse)
      return route.fulfill({
        ...{ status: 409, json: { error: "This result changed." } },
      });
    completion.events = [...completion.events, eventFor(request, at)];
    return route.fulfill({ json: {} });
  });
  const visit = async (hash) => {
    await page.goto("about:blank");
    await page.goto(`${base}/#projects/${projectId}/tasks${hash}`);
  };

  // The plan asks, and what waits for the end of this step does not start.
  await visit("");
  const plan = map.locator(".roadmap").first();
  await plan.getByText(question).first().waitFor();
  await plan.getByText("Starts when the agent of step 1 finishes").waitFor();
  await narrow();
  assert(await fits(map));
  await shot("plan-phone");
  await wide();
  await shot("plan");

  // Two clicks send one answer. A refusal keeps the text.
  await visit("/123");
  await now.getByText("It needs money, an account or a service.").waitFor();
  const answer = now.getByRole("textbox", { name: "Your answer to the agent" });
  await answer.fill("Use mine.");
  await button("Send to the agent").dblclick();
  await now.getByText("This result changed.").waitFor();
  assert.equal(sent.length, 1);
  assert.equal(await answer.inputValue(), "Use mine.");
  refuse = false;
  await button("Send to the agent").click();
  await now.getByText("Working", { exact: true }).waitFor();
  assert.deepEqual(sent.at(-1), { type: "send", id, at, text: "Use mine." });

  // Its agent asks something else while the owner writes. The card keeps the text, which
  // then stays once, also when a workflow has the same ID.
  const asked = completion.events[0];
  completion.events = [asked];
  const workflows = {
    saved: [],
    runs: [
      {
        ...{ id, projectId, taskId: "123", title: "Example task" },
        ...{
          createdAt: at,
          botId: builder.id,
          state: { kind: "stopped", step: "code", reason: "It ended." },
        },
        steps: [{ id: "code", by: builder.id, requestId: id }],
      },
    ],
  };
  Object.assign(synthetic, { workflows });
  Object.assign(scoped, { workflows });
  await visit("/123");
  await answer.fill("Use the old one.");
  completion.events = [asked, { ...asked, question: "Which account?" }];
  await later(now.getByText("This changed while you were writing."), {
    within: 20_000,
  });
  const notSent = dialog.getByText("Text that was not sent", { exact: true });
  assert.equal(await notSent.count(), 0);
  await button("Show what is new").click();
  await now.getByText("Which account?").waitFor();
  const decided = await openLine("Decisions");
  const texts = decided.getByRole("region", { name: "Text that was not sent" });
  await texts.first().waitFor();
  assert.deepEqual(await texts.locator(".words").allTextContents(), [
    "Use the old one.",
  ]);
  for (const list of [synthetic, scoped]) delete list.workflows;

  // Ducky never writes to Asana, so the owner completes this one there.
  completion.events = [
    { kind: "finished", at, result: "It is a cache." },
    { kind: "asked", at, reason: "Ducky never completes an Asana task." },
  ];
  await visit("/123");
  const there = now.getByRole("link", { name: "Complete it in Asana" });
  await there.waitFor();
  assert((await contrast(there)) >= 4.5);
  assert.equal(await button("Complete the task").count(), 0);
  await views("asana");

  // The agent of an older release said nothing, so the owner reads its answer.
  completion.events = [];
  completion.unread = true;
  await visit("/123");
  await now.getByText("Result to read", { exact: true }).waitFor();
  assert.equal(sent.length, 2);
  await views("to-read");

  // The list has the start of a long result that ended, and the page reads the whole one.
  const whole = "It is a cache, and here is all the evidence.";
  const ends = (result) => [
    { kind: "finished", at, result },
    { kind: "completed", at, by: "you" },
  ];
  delete completion.unread;
  Object.assign(completion, { cut: true, events: ends("It is a cac…") });
  let reads = 0;
  await page.route(/\/api\/completions\?id=/, (route) =>
    ++reads === 1
      ? route.fulfill({ status: 502, json: { error: "Ducky did not answer." } })
      : route.fulfill({
          json: { ...completion, cut: undefined, events: ends(whole) },
        }),
  );
  await visit("/123");
  const history = await openLine("Decisions");
  await history.getByText("It is a cac…").waitFor();
  await later(history.getByRole("button", { name: "Try again" }));
  await history.getByRole("button", { name: "Try again" }).click();
  await history.getByText(whole).waitFor();
});
