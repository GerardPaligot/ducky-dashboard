import assert from "node:assert/strict";
import { roadmapRequest } from "../shared/schema/roadmaps.ts";
import { bot } from "./lib/bots.mjs";
import { prove, proveDemo } from "./lib/demo.mjs";
import { noteIn, toast } from "./lib/clicks.mjs";
import { later, openLine, pairedDevice } from "./lib/page.mjs";
import { partsOf } from "./lib/project.mjs";
import { answerProject } from "./lib/server.mjs";
import { useTheme } from "./lib/views.mjs";

const planTools = (demo) => {
  const { page, map, dialog, tabs, narrow, wide, fits, shot } = demo;
  const { area: card, enter, focused } = partsOf(demo);
  return {
    card,
    toApprove: card("Plan to approve"),
    atWork: card("Plan at work"),
    // The numbered steps that are not over, not the lists in them.
    stepsOf: (plan) => plan.locator(".panel > ol > li"),
    foldOf: (plan) => plan.locator(".panel > details"),
    // The panel of the task of a step, at its line about the plan.
    async lineOf(step) {
      await enter(step.locator(".task-title"));
      return openLine(dialog, "Plan");
    },
    // The first tab, once it is there. It has the small card of a plan.
    async overview() {
      await enter(tabs.getByRole("button", { name: "Overview" }));
      await card("Ready to start").waitFor();
    },
    openPlan: map.getByRole("button", { name: "Open the plan" }),
    // The numbers that the owner sees, which are also those in the texts.
    numbersIn: async (place) =>
      (await place.getByText(/^Step \d+\./).allTextContents()).map((text) =>
        Number(/^Step (\d+)\./.exec(text)[1]),
      ),
    says: (text) => dialog.getByText(text).first().waitFor(),
    toast: (text) => toast(page, text),
    enter,
    focused,
    async views(title, area, top = area) {
      await top.scrollIntoViewIfNeeded();
      await shot(title + "-dark");
      await useTheme(page, "light");
      await shot(title + "-light");
      await useTheme(page, "dark");
      await narrow();
      await top.scrollIntoViewIfNeeded();
      assert(await fits(area), title);
      await shot(title + "-phone");
      await wide();
    },
  };
};

// Reads, changes, approves, refuses and stops a plan, once on a computer and once on a
// phone. The demo starts no agent.
await proveDemo(async (demo) => {
  const { page, base, map, nav, dialog, button, narrow, wide, fits, shot } =
    demo;
  const { preview } = demo;
  const { card, toApprove, atWork, stepsOf, foldOf, numbersIn } =
    planTools(demo);
  const { focused, says, toast, enter, views, lineOf, overview, openPlan } =
    planTools(demo);
  const project = async (id) => {
    await page.goto("about:blank");
    await page.goto(base + "/?demo#projects/" + id + "/tasks");
    await map.locator(".roadmap").first().waitFor();
  };
  const inPlan = (plan, name) =>
    plan.getByRole("button", { name, exact: true });

  // The card says who, when and why, and what only the owner can do.
  await project("browser");
  for (const text of [
    "Chief of Staff proposes this plan. Nothing starts before you approve it.",
    "Step 2 waits until you merge the work of step 1. Only you can merge.",
    "Starts at once",
    "After step 1 is merged",
    "After step 1 finishes",
    "It reads the rules that the first step changes.",
    "The text of the task is different.",
    "Ducky sends it when you approve, and never later.",
  ])
    await toApprove.getByText(text).waitFor();
  await views("proposed", map, toApprove);

  // It is also in what needs the owner, which leads back to it.
  await map.getByRole("button", { name: /^Board/ }).click();
  const asked = map.locator(".board button").filter({ hasText: "Plan to app" });
  await asked.getByText("Plan with 3 steps").waitFor();
  await shot("board-dark");
  await asked.click();
  await focused(toApprove);
  await nav.getByRole("button", { name: "Overview", exact: true }).click();
  await page.keyboard.press("Control+k");
  await dialog.getByLabel("Search").fill("Plan with 3 steps");
  await page.keyboard.press("Enter");
  await toApprove.waitFor();

  for (const [size, resize] of [
    ["wide", wide],
    ["phone", narrow],
  ]) {
    await project("browser");
    await resize();

    // The whole prompt of each step.
    await enter(inPlan(toApprove, "Read the prompts"));
    await says("Step 1 · Update tracker blocking rules");
    assert.equal(await preview.count(), 4);
    assert.match(await preview.first().innerText(), /Keep the format of the/);
    assert(await fits(dialog));
    await shot("prompts-" + size);
    await page.keyboard.press("Escape");
    await focused(inPlan(toApprove, "Read the prompts"));

    // Another teammate, direction and wait, and a step less.
    await enter(inPlan(toApprove, "Change"));
    const third = dialog.getByRole("group", { name: /^Step 3 ·/ });
    assert(await button("Save changes").isDisabled());
    await third.getByLabel("Teammate").selectOption({
      label: "Second opinion · Implementer",
    });
    await third.getByLabel("Direction (optional)").fill("Reuse the dialog.");
    await third.getByLabel("Until").selectOption("merged");
    assert(await fits(dialog));
    await third.scrollIntoViewIfNeeded();
    await shot("change-" + size);
    // It would be a circle, so the first step can wait for nothing.
    const first = dialog.getByRole("group", { name: /^Step 1 ·/ });
    assert.equal(
      await first.getByRole("button", { name: /^Wait for a step/ }).count(),
      0,
    );
    await enter(button("Remove step 2"));
    await says("“Audit background sync retries” is removed.");
    await dialog.getByLabel(/^Send the message to/).uncheck();
    await enter(button("Save changes"));
    await dialog.waitFor({ state: "hidden" });
    await toast("Plan changed. It waits for your approval.");
    assert.equal(await stepsOf(toApprove).count(), 2);
    await stepsOf(toApprove).last().getByText("Second opinion").waitFor();
    await stepsOf(toApprove).last().getByText("Reuse the dialog.").waitFor();
    assert.equal(await toApprove.getByText("Message to").count(), 0);

    // One approval starts what can start.
    await enter(inPlan(toApprove, "Approve"));
    await toast("Plan approved. Ducky starts its steps.");
    await focused(atWork);
    await stepsOf(atWork).first().getByText("At work").waitFor();
    await stepsOf(atWork).last().getByText("After step 1 is merged").waitFor();
    assert(await fits(map));
    await shot("approved-" + size);

    // The owner merges, then the next step starts.
    await inPlan(atWork, "Simulate: work goes on").click();
    await stepsOf(atWork).first().getByText("Ready to merge").waitFor();
    await stepsOf(atWork).last().getByText("After step 1 is merged").waitFor();
    // It is the turn of the owner, so only its row has a button.
    await stepsOf(atWork).first().getByRole("button", { name: /^#/ }).waitFor();
    await stepsOf(atWork)
      .first()
      .getByRole("button", { name: /^Merge/ })
      .waitFor();
    assert.equal(await atWork.locator(".task-actions").count(), 1);
    await inPlan(atWork, "Simulate: work goes on").click();
    await atWork.getByText("1 step done", { exact: true }).waitFor();
    assert.equal(await stepsOf(atWork).count(), 1);
    await stepsOf(atWork).last().getByText("At work").waitFor();

    // A stop leaves the agent at work, with a link to it.
    await enter(inPlan(atWork, "Stop the plan"));
    await says("1 agent works now. It goes on");
    await shot("stop-" + size);
    await enter(button("Stop the plan").last());
    await toast("Plan stopped. Nothing new starts.");
    const ended = card("Stopped plan");
    await ended.getByText("1 agent still works").waitFor();
    assert(await fits(map));
    await shot("stopped-" + size);
    await stepsOf(ended).last().locator(".teammate").click();
    await button("Stop").waitFor();
    await page.keyboard.press("Escape");
    await enter(inPlan(ended, "Dismiss"));
    await toast("Plan removed from this page");
    assert.equal(await map.locator(".roadmap").count(), 0);

    // A refusal starts nothing, and keeps the reason.
    await project("browser");
    await enter(inPlan(toApprove, "Refuse"));
    await dialog.getByLabel("Reason (optional)").fill("The release is first.");
    assert(await fits(dialog));
    await shot("refuse-" + size);
    await enter(button("Refuse plan"));
    await toast("Plan refused. Nothing started.");
    await card("Refused plan").getByText("“The release is first.”").waitFor();
    // None of its bots starts, and it has no progress.
    const refused = stepsOf(card("Refused plan"));
    assert.equal(
      await refused.getByText("Not started", { exact: true }).count(),
      2 * (await refused.count()),
    );
    assert.equal(
      await card("Refused plan").locator(".plan-progress").count(),
      0,
    );
    await shot("refused-" + size);
    // It has no progress, so the first tab has no card of it.
    await overview();
    assert.equal(await card("Refused plan").count(), 0);
    assert.equal(await openPlan.count(), 0);
    await shot("refused-overview-" + size);

    // A plan that runs, until its last merge.
    await project("plants");
    await overview();
    await atWork.getByText("1 ready to merge", { exact: true }).waitFor();
    await atWork.getByText("5 wait", { exact: true }).waitFor();
    await enter(openPlan);
    await atWork.getByText("5 of 20 done").waitFor();
    // The bar has the numbers, so no sentence says them again.
    await atWork.getByText("2 need you", { exact: true }).waitFor();
    assert.equal(
      await atWork.getByText(/wait (until|for the merge)/).count(),
      0,
    );
    // One step in review, with the Chief of Staff and three of its agents.
    const reviewed = stepsOf(atWork).filter({ hasText: "on a map" });
    await reviewed.getByText("Final check", { exact: true }).waitFor();
    assert.deepEqual(await reviewed.locator(".teammate b").allInnerTexts(), [
      "Chief of Staff",
      "Gardener",
      "Botanist",
    ]);
    await reviewed.getByText("+1 more").waitFor();
    // Only the rows that need the owner have buttons.
    assert.deepEqual(
      await atWork
        .locator(".task-actions button")
        .evaluateAll((all) =>
          all.map((b) => b.getAttribute("aria-label") ?? b.innerText),
        ),
      [
        "Merge plants #66",
        "Answer: Save space for the photos",
        "Try again: Read the label of a packet of seeds",
        "Leave out: Read the label of a packet of seeds",
      ],
    );
    if (size === "wide") await views("at-work", map, atWork);
    await resize();
    assert(await fits(map));
    await shot("running-" + size);

    // What is over is one line. The keyboard opens it, and no number changes.
    const fold = foldOf(atWork);
    const line = fold.locator(":scope > summary");
    assert.equal(await line.innerText(), "5 steps done, 1 left out");
    assert.equal(await fold.getByRole("listitem").count(), 0);
    assert((await line.boundingBox()).height >= 40);
    const open = [6, 7, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
    assert.deepEqual(await numbersIn(stepsOf(atWork)), open);
    await atWork.focus();
    await page.keyboard.press("Tab");
    await focused(atWork.getByRole("button", { name: "Stop the plan" }));
    await page.keyboard.press("Tab");
    // A phone has no icon that explains the time.
    if (size === "wide") await page.keyboard.press("Tab");
    await focused(line);
    await shot("folded-focus-" + size);
    await page.keyboard.press("Enter");
    await fold.getByText("Left out", { exact: true }).waitFor();
    assert.deepEqual(await numbersIn(fold), [1, 2, 3, 4, 5, 8]);
    assert(await fits(map));
    await line.scrollIntoViewIfNeeded();
    await shot("unfolded-" + size);

    // It stays open when a step joins it.
    await stepsOf(atWork)
      .first()
      .getByRole("button", { name: /^Merge/ })
      .click();
    await enter(dialog.getByRole("button", { name: "Merge", exact: true }));
    await dialog.waitFor({ state: "hidden" });
    await line.getByText("6 steps done, 1 left out").waitFor();
    assert.deepEqual(await numbersIn(fold), [1, 2, 3, 4, 5, 6, 8]);
    const finished = card("Finished plan");
    for (let left = 40; left && !(await finished.isVisible()); left--)
      await inPlan(atWork, "Simulate: work goes on")
        .click({ timeout: 500 })
        .catch(() => {});
    await finished.getByText("19 steps done, 1 left out").waitFor();
    assert.equal(await stepsOf(finished).count(), 0);
    assert.equal(await finished.locator("ol").count(), 1);
    assert(await fits(map));
    await shot("finished-" + size);
    // The first tab has its card, which leads to all of its steps.
    await overview();
    await finished.getByText("19 of 20 done", { exact: true }).waitFor();
    for (const text of ["19 done", "1 left out"])
      await finished.getByText(text, { exact: true }).waitFor();
    assert(await fits(map));
    await shot("finished-overview-" + size);
    await enter(openPlan);
    await focused(finished);
    await enter(foldOf(finished).locator(":scope > summary"));
    assert.deepEqual(
      await numbersIn(foldOf(finished)),
      Array.from({ length: 20 }, (_, i) => i + 1),
    );

    // A step that needs the owner. Only what waits for it is held.
    await project("recipes");
    const stuck = stepsOf(atWork).nth(2);
    await stuck.getByText("Needs you").waitFor();
    await stuck.getByText("Choose a Claude account").waitFor();
    // Its pull request is open, and the owner cannot merge it yet.
    const unmerged = stepsOf(atWork).first();
    await unmerged
      .getByText("Not ready to merge · Needs an approval")
      .waitFor();
    assert.equal(await unmerged.locator(".task-actions").count(), 0);
    assert(await fits(map));
    await atWork.scrollIntoViewIfNeeded();
    await shot("stuck-" + size);
    // The task has the rest of its step: it did not start, and its reviewer has a condition.
    const last = stepsOf(atWork).last();
    const rest = await lineOf(last);
    for (const text of [
      "Step 4 of 4",
      "Stopwatch reviews only when more than documentation changed.",
      "No step waits for it.",
    ])
      await rest.getByText(text, { exact: true }).waitFor();
    await rest.getByText(/step 3 \(“List the amounts in a table”\)/).waitFor();
    assert(await fits(dialog));
    await shot("line-plan-" + size);
    await page.keyboard.press("Escape");
    await focused(last.locator(".task-title"));
    // The one that failed can be tried again there too.
    const failed = await lineOf(stuck);
    await failed
      .getByRole("heading", { name: "Waiting for this step" })
      .waitFor();
    await failed
      .getByRole("button", {
        name: "Step 4 · Show the steps in large letters Waiting",
      })
      .waitFor();
    for (const label of ["Try again", "Leave out"])
      await failed.getByRole("button", { name: label }).waitFor();
    assert(await fits(dialog));
    await shot("line-plan-stuck-" + size);
    await enter(failed.getByRole("button", { name: /^Open the plan/ }));
    await dialog.waitFor({ state: "hidden" });
    // The plan is already there, so the focus goes back to the row.
    await focused(stuck.locator(".task-title"));
    const name = "List the amounts in a table";
    await enter(inPlan(atWork, "Try again: " + name));
    await says("This starts a new agent with the prompt that you approved.");
    await shot("retry-" + size);
    await enter(dialog.getByRole("button", { name: "Try again" }));
    await toast("Ducky starts this step again");
    await stuck.getByText("At work").waitFor();
    await project("recipes");
    await enter(inPlan(atWork, "Leave out: " + name));
    await says(
      "These steps then start without its work, once the rest that they wait for is done:",
    );
    await dialog.getByText("Show the steps in large letters").waitFor();
    assert(await fits(dialog));
    await shot("leave-" + size);
    await enter(button("Leave it out"));
    await toast("Step left out");
    // Only that one is folded. The other still needs the owner.
    await atWork.getByText("1 step left out", { exact: true }).waitFor();
    assert.deepEqual(await numbersIn(stepsOf(atWork)), [1, 2, 4]);
    await stepsOf(atWork).nth(1).getByText("Needs you").waitFor();
    await stepsOf(atWork).last().getByText("At work").waitFor();
    await wide();
  }
});

// The teammate that leads the work. Only a conversation that Ducky starts can be its own.
await proveDemo(async (demo) => {
  const { page, base, map, tabs, dialog, button, field, shot, narrow, wide } =
    demo;
  const { fits } = demo;
  const { says, toast } = planTools(demo);
  await page.goto(base + "/?demo#projects/notes");
  await tabs.getByText("Team").click();
  await button("New bot").click();
  await field("Kind").selectOption("chief");
  assert.equal(await dialog.getByLabel("Name").inputValue(), "Chief of Staff");
  assert.match(
    await dialog.getByLabel(/^Instructions of this bot/).inputValue(),
    /^You help the owner to decide what to do next/,
  );
  assert.equal(await dialog.getByLabel("Can create issues").count(), 0);
  await shot("lead-form");
  await button("Create bot").click();
  await dialog.waitFor({ state: "hidden" });
  const talks = map.getByRole("group", { name: "Conversations" });
  await talks.getByRole("button", { name: /^Chief of Staff/ }).click();
  await says("so you cannot link an existing one to this teammate.");
  assert.equal(await button("Link an existing one").count(), 0);
  await narrow();
  assert(await fits(dialog));
  await shot("lead-choice-phone");
  await wide();
  await button("Start a conversation").click();
  await says("only to read the state of this project and to propose a plan");
  assert.match(
    await dialog.locator("pre").last().textContent(),
    /<key of this conversation>/,
  );
  await shot("lead-start");
  await button("Start conversation").click();
  await toast("Conversation started");
  await button("Change the conversation with Chief of Staff").click();
  assert.deepEqual(await talks.locator(".menu button").allInnerTexts(), [
    "Start a new one",
    "Unlink",
  ]);
});

// What the demo does not have: another device was faster, a version that changed, a new
// version of a plan that runs, and an answer that never came.
await prove(async (proof) => {
  const { page, base, map, dialog, button, shot, narrow, wide, fits } = proof;
  const { card, toApprove, atWork, stepsOf, foldOf, numbersIn, says, views } =
    planTools(proof);
  const { synthetic, projectId } = await answerProject(page);
  const lead = bot("p1", "Chief of Staff", { kind: "chief" });
  synthetic.bots.push(lead);
  const [builder] = synthetic.bots;
  const step = (key, title, more) => ({
    ...{ key, title, taskId: "123", url: "", botId: builder.id },
    ...{ direction: "", reason: "It comes first.", after: [], changes: [] },
    ...{ state: { kind: "waiting" }, launchId: crypto.randomUUID() },
    ...more,
  });
  const plan = (state, steps, more) => ({
    ...{ id: crypto.randomUUID(), projectId, state, steps, version: "one" },
    createdAt: new Date().toISOString(),
    ...more,
  });
  const at = new Date().toISOString();
  const requests = [];
  const answers = [];
  await page.route("**/api/roadmaps", async (route) => {
    requests.push(roadmapRequest.parse(route.request().postDataJSON()));
    const answer = answers.shift();
    return answer ? route.fulfill(await answer()) : route.abort();
  });
  const tasks = `#projects/${projectId}/tasks`;
  const visit = async (hash = tasks, origin = base) => {
    await page.goto("about:blank");
    await page.goto(origin + "/" + hash);
    await map.locator(".roadmap").first().waitFor();
  };

  // A notification leads to the card.
  const first = plan({ kind: "proposed" }, [
    step("a", "Example task"),
    step("b", "Second task", { after: [{ step: "a", until: "merged" }] }),
  ]);
  synthetic.roadmaps = [first];
  await visit("#open/Roadmap:" + first.id);
  await toApprove.and(page.locator(":focus")).waitFor();
  assert.equal(new URL(page.url()).hash, tasks);

  // Two clicks send one request. Nobody answers, so the owner looks first.
  const approve = toApprove.getByRole("button", { name: "Approve" });
  await approve.dblclick();
  await noteIn(map).getByText("Not confirmed", { exact: true }).waitFor();
  assert.deepEqual(requests, [
    { type: "approve", id: first.id, version: "one" },
  ]);

  // The task changed meanwhile. The old version is refused, and the card shows the new one.
  const { steps } = first;
  answers.push(() => {
    synthetic.roadmaps = [
      {
        ...first,
        version: "two",
        steps: [
          { ...steps[0], changes: ["The title of the task is different."] },
          { ...steps[1], problem: "This task is already completed." },
        ],
        message: {
          ...{ agentId: "gone", title: "Old agent", text: "Go on." },
          ...{ reason: "It waits.", problem: "This agent works again." },
          state: { kind: "waiting" },
        },
      },
    ];
    return {
      status: 409,
      json: { error: "This plan changed. Look at the new version." },
    };
  });
  await approve.click();
  await noteIn(map)
    .getByText("This plan changed. Look at the new version.")
    .waitFor();
  await toApprove.getByText("The title of the task is different.").waitFor();
  await toApprove.getByText("This task is already completed.").waitFor();
  await toApprove
    .getByText("Change or remove step 2 and the message first.")
    .waitFor();
  assert(await approve.isDisabled());
  await views("changed", map, toApprove);

  // The prompts are prepared again, so they can be newer than the card.
  await page.route("**/api/roadmaps/*/prompts", (route) =>
    route.fulfill({
      json: {
        version: "three",
        steps: [{ key: "a", prompts: [{ title: "Start", prompt: "Do it." }] }],
      },
    }),
  );
  await toApprove.getByRole("button", { name: "Read the prompts" }).click();
  await says("The plan changed since its card showed it.");
  await says("This step is not in the new version.");
  await shot("prompts-newer");
  await page.keyboard.press("Escape");

  // A form that is older than the plan cannot be saved.
  await toApprove.getByRole("button", { name: "Change" }).click();
  await button("Remove step 2").click();
  assert(await button("Save changes").isEnabled());
  synthetic.roadmaps = [{ ...first, version: "four" }];
  await later(dialog.getByText("This plan changed while this form was open."), {
    within: 20000,
  });
  assert(await button("Save changes").isDisabled());
  await page.keyboard.press("Escape");

  // A new version of a plan that runs, on a paired phone.
  const working = step("a", "Example task", { state: { kind: "working" } });
  const running = plan({ kind: "running", at }, [
    working,
    step("b", "Second task", { after: [{ step: "a", until: "merged" }] }),
    step("d", "Merged task", { state: { kind: "done" } }),
  ]);
  const revised = plan({ kind: "proposed", revises: running.id }, [
    step("c", "Third task", {
      after: [
        { step: "a", until: "finished" },
        { step: "d", until: "merged" },
      ],
    }),
  ]);
  synthetic.roadmaps = [running, revised];
  synthetic.plans = { paused: true, list: [] };
  synthetic.agents[1].launchId = working.launchId;
  await narrow();
  await visit(undefined, await pairedDevice(page, base));
  const next = card("New version of the plan");
  await next.getByText("The plan goes on as it is until you").waitFor();
  await next.getByText(/“Example task”/).waitFor();
  await next.getByText("Planned starts are paused").waitFor();
  assert.equal(await map.locator(".roadmap").count(), 2);
  assert(await fits(map));
  await shot("revised-phone");
  // The form also names the step that is done.
  await next.getByRole("button", { name: "Change" }).click();
  assert.deepEqual(
    await dialog
      .getByLabel("Step to wait for")
      .locator("option:checked")
      .allInnerTexts(),
    ["Example task", "Merged task"],
  );
  assert(await fits(dialog));
  await shot("revised-form-phone");
  await page.keyboard.press("Escape");
  await stepsOf(atWork)
    .first()
    .getByRole("button", { name: /^Unlinked session/ })
    .waitFor();
  answers.push(() => {
    synthetic.roadmaps = [
      { ...running, steps: [working, { ...revised.steps[0] }] },
    ];
    return { json: { ok: true } };
  });
  await next.getByRole("button", { name: "Approve" }).click();
  await page
    .locator(".toast")
    .getByText("Plan approved. Planned starts are paused now.")
    .waitFor();
  await stepsOf(atWork).last().getByText("Third task").waitFor();
  assert.equal(await map.locator(".roadmap").count(), 1);

  // A start that nobody confirmed can be double, so the dialog says where to look.
  const unsure = step("a", "Example task", {
    state: { kind: "unconfirmed", reason: "Paseo gave no answer." },
  });
  synthetic.roadmaps = [{ ...running, steps: [unsure] }];
  await wide();
  await visit();
  await atWork.getByRole("button", { name: "Try again: Example task" }).click();
  await says("An agent may be running already.");
  await shot("unconfirmed");
  answers.push(() => ({
    status: 409,
    json: { error: "This step does not need you any more." },
  }));
  await dialog.getByRole("button", { name: "Try again" }).click();
  await dialog.waitFor({ state: "detached" });
  await noteIn(atWork)
    .getByText("This step does not need you any more.")
    .waitFor();
  assert.deepEqual(requests.at(-1), {
    ...{ type: "retry", id: running.id, launchId: unsure.launchId },
  });

  // A long plan: 12 steps that are over, then 30 that are not.
  const pull = (number) => ({
    ...{ number, url: "https://github.com/example/android/pull/" + number },
  });
  const after = (...keys) =>
    keys.map((key) => ({ step: "s" + key, until: "merged" }));
  const long = (number, more) =>
    step("s" + number, `Example task ${number}, with the title of a real one`, {
      reason: "The steps after it need what it adds to the settings.",
      ...more,
    });
  const past = Array.from({ length: 12 }, (_, i) =>
    long(i + 1, {
      state: { kind: i === 6 ? "left" : "done" },
      ...(i !== 6 && { pull: pull(i + 1) }),
    }),
  );
  const [merging, ...rest] = [
    long(13, { state: { kind: "ready" }, pull: pull(13) }),
    long(14, { state: { kind: "held", reason: "Its agent failed." } }),
    long(15, { state: { kind: "working" } }),
    long(16, { state: { kind: "review" }, pull: pull(16) }),
    ...Array.from({ length: 25 }, (_, i) =>
      long(17 + i, { after: after(13 + i, 14 + i) }),
    ),
    long(42, { after: after(...Array.from({ length: 12 }, (_, i) => 30 + i)) }),
  ];
  const backlog = plan({ kind: "running", at }, [...past, merging, ...rest]);
  synthetic.plans = undefined;
  synthetic.roadmaps = [backlog];
  await visit();
  await atWork.getByText("11 of 42 done").waitFor();
  await atWork.getByText("1 needs you", { exact: true }).waitFor();
  const fold = foldOf(atWork);
  const line = fold.locator(":scope > summary");
  assert.equal(await line.innerText(), "11 steps done, 1 left out");
  const numbers = Array.from({ length: 42 }, (_, i) => i + 1);
  assert.deepEqual(await numbersIn(stepsOf(atWork)), numbers.slice(12));
  await views("long", map, atWork);
  await views("long-end", map, stepsOf(atWork).last());

  // The keyboard reaches everything, from the folded line, after the stop and an icon, to
  // the last button.
  await atWork.focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press("Tab");
  await line.and(page.locator(":focus")).waitFor();
  await page.keyboard.press("Space");
  await fold.getByText("Left out", { exact: true }).waitFor();
  const reached = [];
  const focus = page.locator(":focus");
  const last = backlog.steps.at(-1).title;
  while (!reached.at(-1)?.includes(last) && reached.length < 200) {
    await page.keyboard.press("Tab");
    reached.push(
      (await focus.getAttribute("aria-label")) ?? (await focus.innerText()),
    );
  }
  // One stop for each step, which says its number, its title and its state.
  const words = [
    /Done/,
    /Left out/,
    /At work/,
    /In review/,
    /Needs you/,
    /After/,
  ];
  for (const [i, { title }] of backlog.steps.entries()) {
    const own = reached.filter((text) => text.includes(`Step ${i + 1}.`));
    assert.equal(own.length, 1, title);
    assert(own[0].includes(title), title);
    if (i !== 12)
      assert(
        words.some((word) => word.test(own[0])),
        own[0],
      );
  }
  assert(reached.includes("Leave out: " + rest[0].title));
  await views("long-open", map, line);

  // A refresh keeps the line open. The focus of a step that is over goes to the card.
  await stepsOf(atWork).first().locator(".task-title").focus();
  synthetic.roadmaps = [
    {
      ...backlog,
      steps: [...past, { ...merging, state: { kind: "done" } }, ...rest],
    },
  ];
  await later(line.getByText("12 steps done, 1 left out"), { within: 20000 });
  assert.deepEqual(await numbersIn(fold), numbers.slice(0, 13));
  await atWork.and(page.locator(":focus")).waitFor();

  // The same length in what the owner approves.
  synthetic.roadmaps = [
    plan(
      { kind: "proposed" },
      [merging, ...rest].map((s) => ({ ...s, state: { kind: "waiting" } })),
    ),
  ];
  await visit();
  await views("long-proposed", map, toApprove);
  await toApprove.getByRole("button", { name: "Change" }).click();
  await narrow();
  assert(await fits(dialog));
  await shot("long-form-phone");
  await wide();
  await page.keyboard.press("Escape");
  await map.getByRole("button", { name: /^Board/ }).click();
  await map.getByText(/ and 25 more$/).waitFor();
  await shot("long-board");
});

// The list under the plan has only what the plan leaves out.
await prove(async (proof) => {
  const { page, base, map, rows, shot, narrow, wide, fits } = proof;
  const { atWork, stepsOf } = planTools(proof);
  const { synthetic, scoped, projectId } = await answerProject(page);
  const [builder] = synthetic.bots;
  const part = { id: "900", title: "Part of the example", parentId: "123" };
  const [linked, first, ...others] = scoped.tasks;
  scoped.tasks = [linked, first, { ...part, url: "" }, ...others];
  const at = new Date().toISOString();
  const planOf = (taskIds, state = { kind: "waiting" }) => ({
    ...{ id: crypto.randomUUID(), projectId, version: "one", createdAt: at },
    state: { kind: "running", at },
    steps: taskIds.map((taskId) => ({
      ...{ key: "s" + taskId, taskId, url: "", botId: builder.id, state },
      title: scoped.tasks.find((t) => t.id === taskId).title,
      ...{ direction: "", reason: "It is first.", after: [], changes: [] },
      launchId: crypto.randomUUID(),
    })),
  });
  const visit = async (plan) => {
    synthetic.roadmaps = [plan];
    await page.goto("about:blank");
    await page.goto(`${base}/#projects/${projectId}/tasks`);
    await atWork.waitFor();
  };
  const heading = map.getByRole("heading", { name: /^Not in the plan/ });
  const count = () => heading.locator("code").innerText();
  const row = rows.filter({ hasText: part.title });
  const under = row.getByText("Under Example task", { exact: true });
  const indent = () =>
    row.locator(".task-node").evaluate((el) => el.style.paddingInlineStart);

  for (const [size, resize] of [
    ["wide", wide],
    ["phone", narrow],
  ]) {
    await resize();
    // Its parent has no row above it, so the subtask names it.
    await visit(planOf(["123"]));
    await under.waitFor();
    assert.equal(await indent(), "0px");
    assert.equal(await count(), "3");
    const others = rows.filter({ hasNotText: part.title });
    assert.equal(await others.getByText("Example task").count(), 0);
    assert(await fits(map));
    await shot("under-" + size);

    const everything = ["123", "900", "456", "789"];
    await visit(planOf(everything));
    await map
      .getByText("Every task is in the plan.", { exact: true })
      .waitFor();
    assert.equal(await stepsOf(atWork).count(), 4);
    assert.equal(await count(), "0");
    assert(await fits(map));
    await shot("all-planned-" + size);
  }

  // A parent whose step is over is a row again, with its subtask below it.
  const done = planOf(["123"], { kind: "done" });
  await visit({ ...done, steps: [...done.steps, ...planOf(["456"]).steps] });
  await row.waitFor();
  assert.equal(await under.count(), 0);
  assert.equal(await indent(), "14px");
});
