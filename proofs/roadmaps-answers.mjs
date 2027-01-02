import assert from "node:assert/strict";
import { roadmapRequest } from "../shared/schema/roadmaps.ts";
import { bot } from "./lib/bots.mjs";
import { prove } from "./lib/demo.mjs";
import { noteIn } from "./lib/clicks.mjs";
import { later, pairedDevice } from "./lib/page.mjs";
import { planTools } from "./lib/plans.mjs";
import { answerProject } from "./lib/server.mjs";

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
  await page.route("**/api/page/change-roadmap", async (route) => {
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
  await page.route("**/api/page/roadmap-prompts?*", (route) =>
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

  // The keyboard reaches everything, from the folded line, after the name, the stop and an icon,
  // to the last button.
  await atWork.focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press("Tab");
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
  const heading = map.getByRole("heading", { name: /^Not in a plan/ });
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
    await map.getByText("Every task is in a plan.", { exact: true }).waitFor();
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
