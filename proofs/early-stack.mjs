import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";
import { later } from "./lib/page.mjs";
import { workflowIn } from "./lib/workflow.mjs";

// The pull request of an early task that opens on top of the one before: the choice of the
// project, why it can be refused, and a task whose update waits. The demo asks nobody.
await proveDemo(async (demo) => {
  const { page, base, map, dialog, shot, narrow, wide, fits } = demo;
  const visit = async (hash) => {
    await page.goto("about:blank");
    await page.goto(base + "/?demo#projects/" + hash);
  };
  const { line } = workflowIn(page);
  const after = "After the merge of the task before";
  const onTop = "On top of the task before";

  for (const [size, resize] of [
    ["wide", wide],
    ["phone", narrow],
  ]) {
    await resize();
    // This project reviews on GitHub, so the choice is off, and it says why.
    await visit("plants/workflow");
    const refused = line("Pull request");
    await refused.open();
    const question = "When does the pull request of an early task open?";
    const off = refused.choice(question);
    await off.is(after);
    await refused.says("Only when the bots review in Ducky first.");
    assert(await off.value(onTop).isDisabled());
    await off.group.scrollIntoViewIfNeeded();
    assert(await fits(map));
    await shot("refused-" + size);

    // This one chose it. It can go back, and choose it again.
    await visit("songs/workflow");
    const pull = line("Pull request");
    await pull.open();
    const choice = pull.choice(question);
    await choice.is(onTop);
    await later(choice.value(onTop).and(page.locator(":enabled")));
    await choice.group.scrollIntoViewIfNeeded();
    assert(await fits(map));
    await shot("choice-" + size);
    await choice.value(after).click();
    await choice.is(after);
    await choice.value(onTop).click();
    await choice.is(onTop);

    // The upper one is approved, and misses the last commits of the lower one.
    await visit("songs/tasks/example%2Fsongs%2370");
    await dialog
      .getByText("Its pull request is on top of #74", { exact: false })
      .first()
      .waitFor();
    await dialog
      .getByText("It is behind #74. An update now would remove its approval")
      .first()
      .waitFor();
    const below = dialog.getByRole("link", { name: "#74", exact: true });
    assert.equal(
      await below.first().getAttribute("href"),
      "https://github.com/example/songs/pull/74",
    );
    assert.equal(
      await dialog.getByText("An update removed its approval.").count(),
      0,
    );
    await below.first().scrollIntoViewIfNeeded();
    assert(await fits(dialog));
    await shot("task-" + size);
  }
});
