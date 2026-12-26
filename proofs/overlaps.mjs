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
const conflicts = "After this merge, these tasks will have conflicts";
const unsure = "Ducky could not compare everything with these tasks";

// The tasks after a sentence of the confirmation.
const listAfter = (dialog, text) =>
  dialog.locator(".overlaps p", { hasText: text }).locator("+ ul > li");

await proveDemo(async (demo) => {
  const { page, base, map, dialog, button, rows, card, tabs, openTask } = demo;
  const { narrow, wide } = demo;
  const views = viewsOf(demo);
  const label = (area) => area.locator(".overlap-label");
  const row = (text) => rows.filter({ hasText: text }).first();
  const other = (text) =>
    dialog.locator(".overlaps > ul > li").filter({ hasText: text });

  // The tasks of the project. The text says it, and the color of Conflicts is another.
  await page.goto(base + "/?demo#projects/notes");
  for (const size of [narrow, wide]) {
    await size();
    for (const [task, text] of [
      [search, "Overlaps 2 tasks"],
      [sync, "Overlaps 1 task"],
      [offline, "Overlaps 1 task"],
    ])
      assert.equal(await label(row(task)).innerText(), text);
    // Ducky could not compare this one, and says it only in the panel.
    assert.equal(await label(row(everywhere)).count(), 0);
  }
  const both = row(offline);
  assert.equal(
    await both.locator(".task-state").innerText(),
    "Blocked by 1 task · Conflicts",
  );
  const color = (el) => getComputedStyle(el).color;
  assert.notEqual(
    await label(both).evaluate(color),
    await both.locator(".task-state").evaluate(color),
  );
  await views("tasks", both);
  // So do the rows of what needs attention, above the tasks.
  const found = "Find text in the open note";
  const need = map.locator(".attention").filter({ hasText: found });
  assert.equal(await label(need).innerText(), "Overlaps 2 tasks");

  // The panel of the task in its project, then the one of another task from there.
  await row(search).getByRole("button", { name: search }).click();
  await dialog.getByRole("heading", { name: title }).waitFor();
  assert.equal(await label(dialog).innerText(), "Overlaps 2 tasks");
  await other(sync).getByText("src/editor/useOpenNote.ts").waitFor();
  await other(sync).getByText("package-lock.json").waitFor();
  await other(sync).getByText("Compared 4m ago.").waitFor();
  await other(everywhere)
    .getByText("Ducky could not compare them. Git did not answer in time.")
    .waitFor();
  await views("task", dialog.getByRole("heading", { name: title }));
  await views("task-end", other(everywhere));
  await dialog.getByRole("button", { name: sync }).click();
  await dialog.getByRole("heading", { name: sync }).waitFor();
  await other(search).getByText("src/editor/useOpenNote.ts").waitFor();
  assert.equal(await label(dialog).innerText(), "Overlaps 1 task");
  await page.keyboard.press("Escape");

  // Attention, in the project and outside it.
  await tabs.getByRole("button", { name: /^Attention/ }).click();
  assert.equal(await label(card(found)).innerText(), "Overlaps 2 tasks");
  await views("project-attention", card(found));
  await button("Attention").first().click();
  for (const [text, says] of [
    [found, "Overlaps 2 tasks"],
    ["Merge edits made offline", "Overlaps 1 task"],
  ])
    assert.equal(await label(card(text).first()).innerText(), says);
  // The agent on a branch without a pull request has the label of its task.
  assert.equal(await label(card(sync)).innerText(), "Overlaps 1 task");
  await views("attention", card(found));
  // Its panel says with which task.
  await card(sync).getByText("Not pushed", { exact: true }).click();
  await other(search).getByText("src/editor/useOpenNote.ts").waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });

  // The panel of the pull request, then the confirmation of its merge.
  await card(found).getByText(found).click();
  await dialog.getByRole("heading", { name: title }).waitFor();
  await other(offline)
    .getByText(/registerDefaultKeyboardShortcuts/)
    .waitFor();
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
  assert.equal(await label(map).count(), 0);
  await openTask(offline);
  await dialog.getByText("notes #15 conflicts with main").waitFor();
  assert.equal(await dialog.locator(".overlaps").count(), 0);
});

// What the demo does not have: newer work, an old comparison and tasks left out.
await prove(async (tools) => {
  const { page, base, map, dialog, button, rows } = tools;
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
  await page.route("**/api/merge?**", (route) =>
    route.fulfill({
      json: {
        ...{ url: prs[0].url, number: 42, title: prs[0].title },
        ...{ head: "a".repeat(40), base: "develop", commits: 1, files: 1 },
        ...{ closes: [], methods: ["squash"], preferred: "squash" },
        deletesBranch: false,
      },
    }),
  );
  await page.goto(base + "/#projects/" + projectId);
  await map
    .getByText(
      "Ducky compares the 20 most recent tasks in progress, and left out 3.",
    )
    .waitFor();
  const badge = rows.locator(".overlap-label");
  assert.deepEqual(await badge.allInnerTexts(), [
    "Overlaps 1 task",
    "Overlaps 1 task",
  ]);
  await views("left-out");

  await rows.getByRole("button", { name: "Example task" }).click();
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

  await dialog.getByRole("button", { name: "Merge #42" }).click();
  await dialog.getByText("The merge leaves out that newer work.").waitFor();
  assert.deepEqual(await listAfter(dialog, conflicts).allInnerTexts(), [
    "Second task",
  ]);
  assert.deepEqual(await listAfter(dialog, unsure).allInnerTexts(), [
    "Third task",
    "Sample change 44",
  ]);
  assert(await button("Merge").isEnabled());
  await views("confirm-newer");
  await button("Cancel").click();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });

  // Another check no longer finds them.
  synthetic.overlaps = { list: [], leftOut: {} };
  await button("Refresh").click();
  await badge.first().waitFor({ state: "detached" });
  assert.equal(await badge.count(), 0);
  assert.equal(await map.getByText("and left out").count(), 0);
});
