import assert from "node:assert/strict";
import { prove, proveDemo } from "./lib/demo.mjs";
import { answerProject } from "./lib/server.mjs";

// Takes the same view on a phone and in both themes.
function viewsOf({ page, map, dialog, shot, wide, narrow, fits }) {
  return async (name, target) => {
    for (const theme of ["light", "dark"]) {
      await page.evaluate((value) => {
        document.documentElement.dataset.theme = value;
      }, theme);
      for (const [size, suffix] of [
        [wide, ""],
        [narrow, "-mobile"],
      ]) {
        await size();
        await target?.scrollIntoViewIfNeeded();
        assert(await fits((await dialog.count()) ? dialog : map), name);
        await shot(name + suffix + "-" + theme);
      }
      await wide();
    }
  };
}

const [search, sync, offline, everywhere] = [
  "Search inside a note",
  "Sync notes between devices",
  "Resolve edits made offline",
  "Search in every note",
];
const title = "Compared with other tasks";
// The line of a task that has them.
const same = "Same files as another task";
const conflicts = "After this merge, these tasks will have conflicts";
const unsure = "Ducky could not compare everything with these tasks";

// The tasks after a sentence of the confirmation.
const listAfter = (dialog, text) =>
  dialog.locator(".overlaps p", { hasText: text }).locator("+ ul > li");

// An overlap is only in the panels and in the confirmation of a merge.
const label = (area) => area.locator(".overlap-label");
async function saysNoOverlap(area) {
  assert.equal(await label(area).count(), 0);
  assert.doesNotMatch(await area.innerText(), /Overlaps \d/);
}

await proveDemo(async (demo) => {
  const { page, base, map, dialog, button, rows, card, tabs, openTask } = demo;
  const { narrow, wide, openLine } = demo;
  const views = viewsOf(demo);
  const row = (text) => rows.filter({ hasText: text }).first();
  const other = (text) =>
    dialog.locator(".overlaps > ul > li").filter({ hasText: text });

  // The project: what needs the owner, then its tasks.
  await page.goto(base + "/?demo#projects/notes");
  const found = "Find text in the open note";
  for (const size of [narrow, wide]) {
    await size();
    await tabs.getByRole("button", { name: "Overview" }).click();
    // The board, further down, has the others.
    for (const text of [sync, "Merge edits made offline"])
      await map
        .locator(".attention")
        .filter({ hasText: text })
        .first()
        .waitFor();
    await saysNoOverlap(map);
    await tabs.getByRole("button", { name: /^Tasks/ }).click();
    for (const [task, state] of [
      [offline, "Blocked by 1 task · Conflicts"],
      [sync, "Ready"],
    ])
      assert.equal(
        await row(task).locator(".task-node .task-state").innerText(),
        state,
      );
    for (const task of [search, everywhere]) await row(task).waitFor();
    await saysNoOverlap(map);
  }
  await views("tasks", row(offline));

  // The panel of the task in its project, then the one of another task from there.
  await row(search).getByRole("button", { name: search }).click();
  await openLine(same);
  for (const size of [narrow, wide]) {
    await size();
    await dialog.getByRole("heading", { name: title }).waitFor();
    assert.equal(await label(dialog).innerText(), "Overlaps 2 tasks");
    await other(sync).getByText("src/editor/useOpenNote.ts").waitFor();
    await other(sync).getByText("package-lock.json").waitFor();
    await other(sync).getByText("Compared 4m ago.").waitFor();
    await other(everywhere)
      .getByText("Ducky could not compare them. Git did not answer in time.")
      .waitFor();
  }
  await views("task", dialog.getByRole("heading", { name: title }));
  await views("task-end", other(everywhere));
  await dialog.getByRole("button", { name: sync }).click();
  await dialog.getByRole("heading", { name: sync }).waitFor();
  await openLine(same);
  await other(search).getByText("src/editor/useOpenNote.ts").waitFor();
  assert.equal(await label(dialog).innerText(), "Overlaps 1 task");
  await page.keyboard.press("Escape");

  // The board of the project.
  await map.getByRole("button", { name: /^Board/ }).click();
  for (const size of [narrow, wide]) {
    await size();
    for (const text of [found, "Merge edits made offline", sync])
      await card(text).first().waitFor();
    await saysNoOverlap(map);
  }
  await views("project-board", card(found));
  // The panel of an agent on a branch without a pull request.
  await card(sync).getByText("Not pushed", { exact: true }).click();
  for (const size of [narrow, wide]) {
    await size();
    await other(search).getByText("src/editor/useOpenNote.ts").waitFor();
    assert.equal(await label(dialog).innerText(), "Overlaps 1 task");
  }
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });

  // The panel of the pull request, then the confirmation of its merge.
  await card(found).getByText(found).click();
  for (const size of [narrow, wide]) {
    await size();
    await dialog.getByRole("heading", { name: title }).waitFor();
    assert.equal(await label(dialog).innerText(), "Overlaps 2 tasks");
    await other(offline)
      .getByText(/registerDefaultKeyboardShortcuts/)
      .waitFor();
  }
  await views("pull", dialog.getByRole("heading", { name: title }));
  await dialog.getByRole("button", { name: "Merge notes #17" }).click();
  for (const size of [narrow, wide]) {
    await size();
    await dialog.getByText(conflicts).waitFor();
    assert.deepEqual(await listAfter(dialog, conflicts).allInnerTexts(), [
      sync,
      offline,
    ]);
    assert.deepEqual(await listAfter(dialog, unsure).allInnerTexts(), [
      everywhere,
    ]);
    assert(await button("Merge").isEnabled());
  }
  await views("confirm", dialog.getByText(conflicts));
  await button("Merge").click();
  await page.getByText("Demo · Merged notes #17").waitFor();

  // Nothing is left to compare after the merge.
  await dialog.waitFor({ state: "hidden" });
  await openTask(offline);
  await openLine("Pull requests");
  await dialog.getByText("notes #15 conflicts with main").waitFor();
  assert.equal(await dialog.getByRole("heading", { name: same }).count(), 0);
});

// What the demo does not have: newer work, an old comparison and tasks left out.
await prove(async (tools) => {
  const { page, base, map, dialog, button, rows, narrow, wide } = tools;
  const { openLine } = tools;
  const views = viewsOf(tools);
  const { synthetic, scoped, projectId } = await answerProject(page);
  const pull = (number, taskIds) => ({
    ...scoped.prs[0],
    number,
    taskIds,
    title: "Sample change " + number,
    url: "https://github.com/example/android/pull/" + number,
    branch: "topic-" + number,
    ci: "passed",
    mine: true,
    mergeState: "allowed",
  });
  const prs = [pull(42, ["123"]), pull(43, ["456"]), pull(44, [])];
  synthetic.prs = scoped.prs = prs;
  synthetic.errors = {};
  synthetic.tasks[0].projects = [{ id: "345", name: "Example project" }];
  const side = (i, more) => ({
    item: prs[i].url,
    taskIds: prs[i].taskIds,
    ...more,
  });
  const path = "sample/" + "deeply-nested-folder/".repeat(12) + "File.kt";
  const pair = (other, result, outdated = false) => ({
    projectId,
    sides: [side(0, { local: true }), other],
    at: new Date().toISOString(),
    outdated,
    result,
  });
  synthetic.overlaps = {
    list: [
      pair(
        side(1, { local: true }),
        { kind: "compared", files: [path], skipped: [] },
        true,
      ),
      pair(
        { item: "done", taskIds: ["789"] },
        { kind: "failed", reason: "Sample reason." },
      ),
      pair(side(2), { kind: "compared", files: [], skipped: ["image.bin"] }),
    ],
    leftOut: { [projectId]: 3 },
  };
  await page.route("**/api/page/merge-offer?**", (route) =>
    route.fulfill({
      json: {
        ...{ url: prs[0].url, number: 42, title: prs[0].title },
        ...{ head: "a".repeat(40), base: "develop", commits: 1, files: 1 },
        ...{ closes: [], methods: ["squash"], preferred: "squash" },
        deletesBranch: false,
      },
    }),
  );
  await page.goto(base + "/#projects/" + projectId + "/tasks");
  const task = rows.getByRole("button", { name: "Example task" });
  await task.waitFor();
  await saysNoOverlap(map);
  assert.equal(await map.getByText("left out").count(), 0);

  await task.click();
  await openLine(same);
  const list = dialog.locator(".overlaps");
  const newer =
    "Ducky compared its worktree, which is newer than the commit on GitHub.";
  await list.getByText(path).waitFor();
  await list.getByText("For the other work, " + newer).waitFor();
  assert.equal(await list.getByText("For this work, " + newer).count(), 2);
  assert.equal(
    await list.getByText("A new comparison is on its way.").count(),
    1,
  );
  await list.getByText("Sample reason.").waitFor();
  await list.getByRole("button", { name: "Third task" }).waitFor();
  // A pull request without a task has its own name.
  await list.getByRole("button", { name: "Sample change 44" }).waitFor();
  await list.getByText(/^Not compared, because/).waitFor();
  await views("long-path", list);

  // The card is about something else that needs the owner.
  const openMerge = async () => {
    const pulls = await openLine("Pull requests");
    await pulls.getByRole("button", { name: "Merge #42" }).click();
  };
  await openMerge();
  await dialog.getByText("The merge leaves out that newer work.").waitFor();
  assert.deepEqual(await listAfter(dialog, conflicts).allInnerTexts(), [
    "Second task",
  ]);
  assert.deepEqual(await listAfter(dialog, unsure).allInnerTexts(), [
    "Third task",
    "Sample change 44",
  ]);
  assert(await button("Merge").isEnabled());
  // What it left out comes after the lists.
  const leftOut = (tasks) =>
    `Ducky compares the 20 most recent tasks in progress of a project. It left out ${tasks} of Example project.`;
  for (const size of [narrow, wide]) {
    await size();
    assert.equal(
      await list.locator("> :last-child").innerText(),
      leftOut("3 tasks"),
    );
  }
  await views("confirm-newer");

  // Opens the confirmation again, after another check.
  async function confirmWith(overlaps) {
    await button("Cancel").click();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    synthetic.overlaps = overlaps;
    const answer = page.waitForResponse("**/api/page/overview*");
    await button("Refresh").click();
    await answer;
    await task.click();
    await openMerge();
    await button("Merge").waitFor();
  }
  // It also says it when it has no overlap to report.
  for (const [count, tasks] of [
    [3, "3 tasks"],
    [1, "1 task"],
  ]) {
    await confirmWith({ list: [], leftOut: { [projectId]: count } });
    await list.getByText(leftOut(tasks), { exact: true }).waitFor();
    assert.equal(await list.locator("ul").count(), 0);
  }
  await views("confirm-left-out", list);
  await confirmWith({ list: [], leftOut: {} });
  assert.equal(await list.count(), 0);
});
