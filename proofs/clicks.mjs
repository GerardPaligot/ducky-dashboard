import assert from "node:assert/strict";
import { workId } from "../services/none/index.ts";
import { bot } from "./lib/bots.mjs";
import { missed, noteIn, said, tryAgain, tryAgainIn } from "./lib/clicks.mjs";
import { prove, proveDemo } from "./lib/demo.mjs";
import { partsOf } from "./lib/project.mjs";
import { answerProject } from "./lib/server.mjs";

// An action shows at the click, everywhere and on each page. It stays until Ducky has it, and
// a failure says why and brings the form back.

// The keyboard never loses its place. Another part takes it just after the button leaves.
async function focused(page) {
  const place = () => page.evaluate(() => document.activeElement?.tagName);
  for (let left = 50; left && (await place()) === "BODY"; left--)
    await new Promise((resolve) => setTimeout(resolve, 20));
  assert.notEqual(await place(), "BODY");
}

const sizesOf = ({ wide, narrow }) => [
  ["wide", wide],
  ["phone", narrow],
];

// What waits for the owner, on the page of a project and beside every page. A phone has no
// room for the second one.
const waitsIn = (page) =>
  page
    .getByRole("region", { name: "Needs you", exact: true })
    .or(page.getByRole("complementary", { name: "Needs you" }));

// Another page, without a reload.
const goTo = (page, hash) =>
  page.evaluate((hash) => (location.hash = hash), hash);

// The slow merge of the demo, and the one that Ducky refuses once.
const merges = proveDemo(async (demo) => {
  const { page, base, map, dialog, button, shot, fits } = demo;
  const { enter } = partsOf(demo);
  const row = (text) => map.locator(".pull").filter({ hasText: text });
  const visit = async () => {
    await page.goto("about:blank");
    await page.goto(base + "/?demo#pull-requests");
  };
  const merge = async (name) => {
    await enter(button("Merge " + name));
    await dialog.getByRole("heading", { name: "Merge " + name }).waitFor();
    await enter(dialog.getByRole("button", { name: "Merge", exact: true }));
    await dialog.waitFor({ state: "detached" });
    await focused(page);
  };
  for (const [size, resize] of sizesOf(demo)) {
    await resize();
    await visit();
    const notes = row("#17");
    const title = await notes.locator("b").first().innerText();
    await merge("notes #17");
    await notes.getByText("Merging…").waitFor();
    // Nothing of the row lies over the words.
    const boxes = await notes
      .locator(".status")
      .evaluateAll((all) => all.map((el) => el.getBoundingClientRect().left));
    assert(boxes.length === 2 && Math.abs(boxes[0] - boxes[1]) > 60, size);
    // It keeps the focus, and does nothing more.
    const off = button("Merge notes #17").and(page.locator(":focus"));
    assert.equal(await off.getAttribute("aria-disabled"), "true");
    await shot("merging-" + size);

    // The page behind can change, and the home page does not ask for it any more.
    await goTo(page, "projects/notes");
    await waitsIn(page).first().waitFor();
    assert.equal(await waitsIn(page).getByText(title).count(), 0);
    await goTo(page, "pull-requests");
    await notes.getByText("Merging…").waitFor();
    await enter(notes);
    await dialog.getByText("Merging…").first().waitFor();
    await shot("merging-details-" + size);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await said(page, "Merged notes #17");
    await notes.waitFor({ state: "detached" });
    await focused(page);

    // Somebody pushed a commit to the other one.
    const songs = row("#71");
    await merge("songs #71");
    await noteIn(map).getByText("The merge failed").waitFor();
    await noteIn(map).getByText("This pull request changed.").waitFor();
    await button("Close: songs #71").waitFor();
    // Its row has the note, so nothing else says it.
    assert.equal(await missed(page).count(), 0);
    await button("Merge songs #71").waitFor();
    assert(await fits(map));
    await songs.scrollIntoViewIfNeeded();
    await shot("failed-" + size);
    await goTo(page, "devices");
    await missed(page).getByText("This pull request changed.").waitFor();
    await shot("failed-elsewhere-" + size);
    await enter(missed(page).getByRole("button", { name: /^Try again: / }));
    await noteIn(dialog).getByText("This pull request changed.").waitFor();
    assert(await fits(dialog));
    await shot("again-" + size);
    // The form has the new commit, so the same button works.
    await enter(dialog.getByRole("button", { name: "Merge", exact: true }));
    await dialog.waitFor({ state: "detached" });
    await said(page, "Merged songs #71");
    assert.equal(await missed(page).count(), 0);
    await goTo(page, "pull-requests");
    await map.locator(".pull").first().waitFor();
    assert.equal(await songs.count(), 0);
  }
});

// The approval of a plan and the end of a written work in the demo, only with the keyboard.
const ends = proveDemo(async (demo) => {
  const { page, base, map, dialog, now } = demo;
  const { area, enter } = partsOf(demo);
  const open = async (hash) => {
    await page.goto("about:blank");
    await page.goto(base + "/?demo#projects/" + hash);
  };
  for (const [, resize] of sizesOf(demo)) {
    await resize();
    await open("browser/tasks");
    const plan = area("Plan to approve");
    await enter(plan.getByRole("button", { name: "Approve", exact: true }));
    await said(page, "Plan approved. Ducky starts its steps.");
    await area("Plan at work").waitFor();
    await focused(page);

    await open("clock");
    const title = "Show the time in two cities";
    const seen = map.getByRole("button", { name: /^Seen: / });
    await enter(seen);
    await seen.waitFor({ state: "detached" });
    await focused(page);
    const work = area("Work").getByRole("button", { name: title });
    await enter(work);
    await enter(now.getByRole("button", { name: "Done", exact: true }));
    await said(page, "Marked as done");
    await focused(page);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await map.getByText("Nothing needs you.").waitFor();
    await focused(page);
  }
});

// Answers with a project that has a plan to approve and a written work, whose answers wait for the proof.
async function serverOf(page) {
  const { synthetic, scoped, projectId } = await answerProject(page);
  const [builder] = synthetic.bots;
  const at = new Date().toISOString();
  const step = (key, title) => ({
    ...{ key, title, taskId: "123", url: "", botId: builder.id, after: [] },
    ...{ direction: "", reason: "It comes first.", changes: [] },
    ...{ state: { kind: "waiting" }, launchId: crypto.randomUUID() },
  });
  synthetic.bots.push(bot("p1", "Chief of Staff", { kind: "chief" }));
  const plan = {
    ...{ id: crypto.randomUUID(), projectId, version: "one", createdAt: at },
    ...{ state: { kind: "proposed" }, steps: [step("a", "Example task")] },
  };
  const work = {
    ...{ id: workId(crypto.randomUUID()), title: "Written work", url: "" },
    projects: [{ id: "345", name: "Example project" }],
  };
  for (const data of [synthetic, scoped])
    Object.assign(data, { errors: {}, roadmaps: [plan] });
  // It ends on this Mac, so only the owner says that it is done.
  const run = {
    ...{ id: crypto.randomUUID(), projectId, taskId: work.id, createdAt: at },
    ...{ title: work.title, botId: builder.id, checks: [], steps: [] },
    ...{ state: { kind: "ready", at, open: 0 }, result: { open: 0 } },
    local: {
      ...{ found: 0, fixed: 0, refused: 0, open: 0, secrets: 0, toRead: 0 },
      ...{ fixedBugs: 0, fixedTests: 0, fixedImprovements: 0, sends: [] },
      ...{ commit: "a".repeat(40), stays: true },
    },
  };
  // Whether the work is still in the lists.
  function lists(isThere) {
    synthetic.workflows = { saved: [], runs: isThere ? [run] : [] };
    for (const data of [synthetic, scoped])
      data.tasks = [
        ...data.tasks.filter((t) => t.id !== work.id),
        ...(isThere ? [work] : []),
      ];
  }
  lists(true);
  // What the overview says about the page of the project.
  synthetic.held = [
    {
      ...{ projectId, agents: [], prs: [], tasks: [{ id: work.id }] },
      others: { prs: [], tasks: [] },
    },
  ];
  await page.route("**/api/page/task?*task=work*", (route) =>
    route.fulfill({ json: { task: work, prs: [] } }),
  );
  const posts = [];
  // Each request waits for the next answer of the proof.
  const waiting = [];
  await page.route(/\/api\/page\/change-(roadmap|workflow)$/, async (route) => {
    const { promise, resolve } = Promise.withResolvers();
    posts.push(route.request().postDataJSON());
    waiting.push(resolve);
    return route.fulfill(await promise);
  });
  return {
    ...{ lists, posts, projectId, plan, work },
    // Once the page asked.
    async answer(answer) {
      for (let left = 200; left && !waiting.length; left--)
        await new Promise((resolve) => setTimeout(resolve, 20));
      assert.equal(waiting.length, 1);
      waiting.shift()(answer);
    },
  };
}

const ok = { json: { ok: true } };
const refuse = (error) => ({ status: 409, json: { error } });

// The words of an action, while Ducky does not answer.
const words = prove(async (proof) => {
  const { page, base, map, dialog, shot, fits, now } = proof;
  const { enter } = partsOf(proof);
  const server = await serverOf(page);
  const { lists, plan, posts, projectId, work } = server;
  const card = map.locator(".roadmap");
  const project = "projects/" + projectId;
  const waits = async (text, count) => {
    await goTo(page, project);
    await waitsIn(page).first().waitFor();
    const items = waitsIn(page).getByRole("button").filter({ hasText: text });
    for (let left = 50; left && (await items.count()) !== count; left--)
      await page.waitForTimeout(20);
    assert.equal(await items.count(), count, text);
  };
  for (const [size, resize] of sizesOf(proof)) {
    await resize();
    const places = size === "wide" ? 2 : 1;
    plan.state = { kind: "proposed" };
    lists(true);
    await page.goto("about:blank");
    await page.goto(base + "/#" + project + "/tasks");
    await card.waitFor();
    await waits("Plan with 1 step", places);

    // The approval.
    await goTo(page, project + "/tasks");
    await enter(card.getByRole("button", { name: "Approve", exact: true }));
    await card.getByText("Approving…", { exact: true }).waitFor();
    await focused(page);
    assert(await fits(map));
    await shot("approving-" + size);
    await waits("Plan with 1 step", 0);
    await goTo(page, project + "/tasks");
    await card.getByText("Approving…", { exact: true }).waitFor();
    // An answer from before it does not bring the old state back.
    const reread = page.waitForResponse("**/api/page/overview");
    await page.clock.runFor(16_000);
    await reread;
    await card.getByText("Approving…", { exact: true }).waitFor();
    plan.state = { kind: "running", at: new Date().toISOString() };
    await server.answer(ok);
    await said(page, "Plan approved. Ducky starts its steps.");
    await map.getByRole("region", { name: "Plan at work" }).waitFor();
    await focused(page);

    // Done, in the panel of the work.
    await waits(work.title, places);
    await goTo(page, `${project}/tasks/${encodeURIComponent(work.id)}`);
    await enter(now.getByRole("button", { name: "Done", exact: true }));
    await now.getByText("Finishing…", { exact: true }).first().waitFor();
    await focused(page);
    assert(await fits(dialog));
    await shot("finishing-" + size);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await waits(work.title, 0);
    lists(false);
    await server.answer(ok);
    await said(page, "Marked as done");
    await focused(page);
  }
  assert.deepEqual(
    posts.map(({ type }) => type),
    ["approve", "done", "approve", "done"],
  );
});

// A second tab of the same browser shows the action of the first one, and sends nothing.
const tabs = prove(async ({ page, base }) => {
  const context = await page.context().browser().newContext();
  context.setDefaultTimeout(5000);
  await context.route("**/api/**", (route) => route.abort());
  const { answer, plan, posts, projectId } = await serverOf(context);
  const [first, second] = [await context.newPage(), await context.newPage()];
  const cardOf = (tab) => tab.locator(".roadmap");
  const approve = (tab) => cardOf(tab).getByRole("button", { name: "Approve" });
  for (const tab of [first, second]) {
    await tab.goto(`${base}/#projects/${projectId}/tasks`);
    await approve(tab).waitFor();
  }
  // Both at the same moment. Only one of them gets the work. The browser does not draw the tab
  // behind, so a usual click would wait for it.
  await Promise.all(
    [first, second].map((tab) => approve(tab).dispatchEvent("click")),
  );
  for (const tab of [first, second])
    await cardOf(tab).getByText("Approving…", { exact: true }).waitFor();
  assert.equal(posts.length, 1);
  plan.state = { kind: "running", at: new Date().toISOString() };
  await answer(ok);
  for (const tab of [first, second])
    await tab.getByRole("region", { name: "Plan at work" }).waitFor();
  assert.equal(posts.length, 1);
  await context.close();
});

// What goes wrong: a refusal after a reload, and no answer.
const failures = prove(async (proof) => {
  const { page, base, map, dialog, button, shot, now } = proof;
  const server = await serverOf(page);
  const { posts, projectId } = server;
  await page.goto(`${base}/#projects/${projectId}/tasks`);
  const card = map.locator(".roadmap");
  const reason = "The release is first.";
  const field = dialog.getByLabel("Reason (optional)");

  // The words that the owner wrote are there after a reload in the middle of the request.
  await card.getByRole("button", { name: "Refuse", exact: true }).click();
  await field.fill(reason);
  await button("Refuse plan").click();
  await card.getByText("Refusing…", { exact: true }).waitFor();
  await page.reload();
  await card.getByRole("button", { name: "Refuse", exact: true }).click();
  assert.equal(await field.inputValue(), reason);
  await server.answer(refuse("Nobody hears this."));

  // The same when Ducky refuses it.
  await button("Refuse plan").click();
  await server.answer(refuse("This plan changed."));
  await noteIn(card).getByText("This plan changed.").waitFor();
  await shot("refused");
  await tryAgain(card);
  assert.equal(await field.inputValue(), reason);
  await button("Cancel").click();
  await button("Close: Plan with 1 step").click();

  // Done has no form, so a notice on another page leads back to its button.
  const { title } = server.work;
  const back = `projects/${projectId}/tasks`;
  await goTo(page, `${back}/${encodeURIComponent(server.work.id)}`);
  await now.getByRole("button", { name: "Done", exact: true }).click();
  await server.answer(refuse("This work changed."));
  await noteIn(now).getByText("This work changed.").waitFor();
  assert.equal(await tryAgainIn(now).count(), 0);
  await goTo(page, "devices");
  await missed(page).getByText("This work changed.").waitFor();
  await tryAgain(page);
  await now.getByRole("button", { name: "Done", exact: true }).waitFor();
  await button("Close: " + title).click();
  await goTo(page, back);
  await card.waitFor();

  // Nobody answers. Only the state that Ducky knows then can say what happened.
  await card.getByRole("button", { name: "Approve", exact: true }).click();
  await card.getByText("Approving…", { exact: true }).waitFor();
  const held = Promise.withResolvers();
  let holds = true;
  await page.route("**/api/page/overview*", async (route) => {
    if (holds) await held.promise;
    return route.fallback();
  });
  await page.clock.runFor(121_000);
  await card.getByText("Checking…", { exact: true }).waitFor();
  await shot("checking");
  holds = false;
  held.resolve();
  await noteIn(card).getByText("Not confirmed", { exact: true }).waitFor();
  await card.getByRole("button", { name: "Approve", exact: true }).waitFor();
  await shot("unsure");
  assert.equal(posts.length, 4);
});

// What a page hears from another tab of its browser, whose action does not end. As a real
// tab, it has the lock before it says so. Else the page can find it free, and drop the click.
const tell = (page, ...clicks) =>
  page.evaluate(async (clicks) => {
    const line = new BroadcastChannel("ducky.live.clicks");
    for (const click of clicks) {
      await new Promise((held) => {
        navigator.locks.request("ducky." + click.on[0], () => {
          held();
          return new Promise(() => {});
        });
      });
      line.postMessage({ type: "click", click });
    }
  }, clicks);

// A start in each list, and a removal and new checks on their card.
const places = prove(async (proof) => {
  const { page, base, map, shot, fits } = proof;
  const { synthetic, scoped, projectId } = await answerProject(page);
  const nothing = { tasks: [], unchecked: 0 };
  const task = {
    ...{ id: "777", title: "Free task", url: "", openSubtasks: 0 },
    relations: { blockedBy: nothing, blocking: nothing },
  };
  const commit = "a".repeat(40);
  const url = "https://github.com/example/android/commit/" + commit;
  const health = {
    ...{ repository: "example/android", branch: "trunk", commit, url },
    readAt: new Date().toISOString(),
    state: {
      ...{ kind: "untested", rerun: true },
      since: { commit, at: new Date().toISOString(), title: "Sample", url },
    },
  };
  for (const data of [synthetic, scoped]) {
    Object.assign(data, { errors: {}, health: [health] });
    data.tasks = [...data.tasks, { ...task, projectId }];
  }
  await page.goto(base + "/#projects/" + projectId);
  const free = map.getByRole("region", { name: "Ready to start" });
  await free.getByText(task.title).waitFor();
  const click = (kind, on, title, more) => ({
    ...{ id: crypto.randomUUID(), kind, on, title, off: [], phase: "doing" },
    ...{ request: {}, ...more },
  });
  await tell(
    page,
    click("launch", ["Task:777"], task.title, {
      start: {
        ...{ title: task.title, projectId, taskId: "777" },
        ...{ orchestrator: "paseo", provider: "codex" },
      },
    }),
    click("rerun", ["Main:example/android"], "Checks"),
    click("removeProject", ["Project:p1"], "Android"),
  );
  await map.locator(".health").getByText("Asking…", { exact: true }).waitFor();
  const again = map.getByRole("button", { name: "Run the checks again" });
  assert.equal(await again.getAttribute("aria-disabled"), "true");
  await free.getByText(task.title).waitFor({ state: "detached" });
  await shot("asking");
  for (const [size, resize] of sizesOf(proof)) {
    await resize();
    await goTo(page, `projects/${projectId}/team`);
    const row = map.locator(".row.agent").filter({ hasText: "Starting…" });
    await row
      .locator(".provider")
      .getByText("paseo", { exact: false })
      .waitFor({
        state: "attached",
      });
    await row.locator(".agent-tasks").getByText(task.title).waitFor();
    assert(await fits(map));
    await row.scrollIntoViewIfNeeded();
    await shot("starting-" + size);
    await goTo(page, "projects");
    await map
      .locator(".project-card")
      .getByText("Removing…", { exact: true })
      .waitFor();
    await shot("removing-" + size);
    await goTo(page, "overview");
    const next = map.locator("section").filter({
      has: page.getByRole("heading", { name: /^Up next/ }),
    });
    await next.getByText("No task is ready to start.").waitFor();
  }
});

// The note of a small action in a row. Its button is in the panel, so Try again leads there.
const rows = prove(async (proof) => {
  const { page, base, map, dialog, shot, fits } = proof;
  const { synthetic, scoped, projectId } = await answerProject(page);
  const plan = {
    ...{ id: crypto.randomUUID(), title: "Sample plan" },
    awaited: "Test session",
    createdAt: new Date().toISOString(),
    ...{
      condition: { type: "agent", id: "sample1" },
      state: { kind: "waiting" },
    },
    request: {
      ...{ requestId: crypto.randomUUID(), projectId, taskId: "456" },
      ...{ profile: "auto", orchestrator: "paseo", provider: "codex" },
      ...{ prompt: "Do it.", instructions: "" },
    },
  };
  for (const data of [synthetic, scoped])
    Object.assign(data, { errors: {}, plans: { paused: false, list: [plan] } });
  const reason = "This agent already started.";
  let confirm;
  await page.route("**/api/page/change-plan", (route) =>
    route.fulfill({ status: 409, json: { error: reason, confirm } }),
  );
  // Its tool did not confirm the start, so nothing says that it started.
  await page.route(
    "**/api/page/change-plan",
    (route) =>
      route.fulfill({
        json: { assignment: { status: "uncertain", orchestrator: "paseo" } },
      }),
    { times: 1 },
  );
  await page.goto(base + "/#overview");
  await map.getByRole("button", { name: "Start now" }).click();
  await noteIn(map).getByText("Not confirmed", { exact: true }).waitFor();
  await noteIn(map).getByText("Launch uncertain. Check Paseo.").waitFor();
  assert.equal(await page.locator(".toast").count(), 0);
  await page.goto("about:blank");
  await page.goto(base + "/#overview");
  await map.getByRole("button", { name: "Start now" }).click();
  await noteIn(map).getByText(reason).waitFor();
  for (const [size, resize] of sizesOf(proof)) {
    await resize();
    await goTo(page, "overview");
    const note = noteIn(map);
    await note.scrollIntoViewIfNeeded();
    const [box, row] = await Promise.all(
      [note, map.locator(".session.plan")].map((at) => at.boundingBox()),
    );
    assert(box.y >= row.y + row.height - 1, size);
    assert(await fits(map));
    await shot("plan-note-" + size);
    await goTo(page, `projects/${projectId}/tasks`);
    await noteIn(map).getByText(reason).waitFor();
    const { width } = await tryAgainIn(map).boundingBox();
    assert(width < 120, `${width}`);
    await noteIn(map).scrollIntoViewIfNeeded();
    await shot("task-note-" + size);
  }
  await tryAgain(map);
  await dialog.getByRole("button", { name: "Start now" }).waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await map.getByRole("button", { name: /^Close: / }).click();
  await noteIn(map).waitFor({ state: "detached" });

  // A task from outside waits for the owner, so its text opens in place of the panel. The
  // confirmation ends the refusal.
  confirm = "456";
  const text = { taskId: "456", title: "Second task", body: "Show the map." };
  await page.route("**/api/page/outside?*", (route) =>
    route.fulfill({
      json: {
        ...{ ...text, author: "sample-visitor", digest: "now" },
        ...{ tooLong: false, state: "unread" },
      },
    }),
  );
  await goTo(page, "overview");
  await map.getByRole("button", { name: "Start now" }).click();
  await map.getByRole("button", { name: /^Read and confirm: / }).click();
  await dialog.getByRole("heading", { name: /^Read a text from/ }).waitFor();
  await dialog.getByText(text.body).waitFor();
  await dialog.getByRole("button", { name: "Confirm this text" }).click();
  await noteIn(map).waitFor({ state: "detached" });
});

await Promise.all([merges, ends, words, tabs, failures, places, rows]);
