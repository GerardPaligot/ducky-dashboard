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
        assert(await fits((await dialog.count()) ? dialog : map));
        await shot(name + suffix + "-" + theme);
      }
      await wide();
    }
  };
}

const closed = (dialog) => dialog.waitFor({ state: "hidden" });

await proveDemo(async (demo) => {
  const { page, base, map, dialog, nav, button, card, shot } = demo;
  const views = viewsOf(demo);
  const pull = (text) => map.locator(".pull").filter({ hasText: text });
  const mergeOf = (name) => button("Merge " + name);
  const confirm = button("Merge");
  const fact = (name) => dialog.locator(".line").filter({ hasText: name });
  const method = (name) => dialog.getByRole("radio", { name, exact: true });

  // The list has the button only where a merge is possible.
  await button("Pull requests").click();
  await mergeOf("android #8428").waitFor();
  assert.deepEqual(
    await map
      .getByRole("button", { name: /^Merge / })
      .evaluateAll((all) => all.map((el) => el.getAttribute("aria-label"))),
    ["Merge android #8428", "Merge android #8426", "Merge notes #17"],
  );
  const lefts = await map
    .locator(".pull .review")
    .evaluateAll((all) =>
      all.map((el) => Math.round(el.getBoundingClientRect().left)),
    );
  assert.equal(new Set(lefts).size, 1);
  await views("list");
  await views("list-end", pull("#8421"));

  // The panel says why there is no button.
  for (const [text, reason] of [
    ["#8431", "CI failed"],
    ["#8430", "Changes requested"],
    ["#8429", "CI is running"],
    ["#8427", "CI is running"],
    ["notes #15", "It has conflicts"],
    ["notes #16", "It has no CI"],
    ["#8424", "Merge #8423 first"],
    ["#8421", "It is a draft"],
  ]) {
    await pull(text).first().click();
    await dialog
      .getByText("Not ready to merge · " + reason, { exact: true })
      .waitFor();
    assert.equal(
      await dialog.getByRole("button", { name: /^Merge/ }).count(),
      0,
    );
    if (text === "#8424") await views("panel-stack");
    await page.keyboard.press("Escape");
    await closed(dialog);
  }

  // An agent works on it. Cancel goes back to the panel.
  await pull("#8428").click();
  await dialog.getByRole("button", { name: /Port privacy controls/ }).click();
  await button("Push to #8428").click();
  await button("Send").click();
  await dialog.getByText("Request sent", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await pull("#8428").click();
  await views("panel");
  await dialog.getByRole("button", { name: "Merge android #8428" }).click();
  await dialog.getByRole("heading", { name: "Merge android #8428" }).waitFor();
  await dialog.getByText("Migrate privacy settings to Compose").waitFor();
  await fact("Into").getByText("develop", { exact: true }).waitFor();
  await fact("Commits").getByText("2", { exact: true }).waitFor();
  await fact("Changed files").getByText("5", { exact: true }).waitFor();
  await dialog.getByText("Closes no issue").waitFor();
  await dialog.getByText("Its Asana task stays open.").waitFor();
  await fact("Port privacy controls").getByText("running").waitFor();
  await dialog.getByText("This agent is not done.").waitFor();
  assert(await method("Create a merge commit").isChecked());
  await method("Squash and merge").check();
  await views("confirm-several");
  await button("Cancel").click();
  await dialog
    .getByRole("heading", { name: "Migrate privacy settings to Compose" })
    .waitFor();
  await page.keyboard.press("Escape");
  await closed(dialog);
  assert.equal(await pull("#8428").count(), 1);

  // With the keyboard, from the list.
  await mergeOf("android #8428").focus();
  await page.keyboard.press("Enter");
  assert(await method("Create a merge commit").isChecked());
  await method("Squash and merge").check();
  await confirm.press("Enter");
  await page.getByText("Demo · Merged android #8428").waitFor();
  await closed(dialog);
  assert.equal(await pull("#8428").count(), 0);

  // The other one of the same repository starts with that method.
  await nav.getByRole("button", { name: "Attention" }).click();
  const waiting = card("Test tab restore on API 35");
  await waiting.getByRole("button", { name: "Merge android #8426" }).waitFor();
  assert.equal(await mergeOf("android #8428").count(), 0);
  assert.equal(
    await card("Write notes as Markdown files")
      .getByRole("button", { name: /^Merge/ })
      .count(),
    0,
  );
  await views("board", waiting);
  await waiting.getByRole("button", { name: /^Merge/ }).click();
  assert(await method("Squash and merge").isChecked());
  await button("Cancel").click();
  await closed(dialog);

  // In a task of a project, where the merge closes the issue.
  await page.goto(base + "/?demo#projects/notes/tasks/example%2Fnotes%2311");
  await dialog.getByRole("heading", { name: "Search inside a note" }).waitFor();
  await views("task", dialog.locator(".task-pr"));
  await dialog.getByRole("button", { name: "Merge notes #17" }).click();
  await fact("Closes").getByText("#11 Search inside a note").waitFor();
  await fact("2 unresolved comments").waitFor();
  await fact("Method").getByText("Squash and merge").waitFor();
  assert.equal(await dialog.getByRole("radio").count(), 0);
  await dialog.getByText("The branch and its worktree stay.").waitFor();
  await views("confirm-one");
  await confirm.click();
  await page.getByText("Demo · Merged notes #17").waitFor();
  // The task is on screen again, now completed.
  await dialog.getByRole("heading", { name: "Search inside a note" }).waitFor();
  await dialog.getByText("Completed", { exact: false }).first().waitFor();
  await dialog.getByText("No linked open pull requests.").waitFor();
  await shot("task-merged");

  // The panel of a task outside its project.
  await page.goto(base + "/?demo&again");
  await nav.getByRole("button", { name: "My tasks" }).click();
  await map.getByText("Migrate privacy settings to Compose").first().click();
  await dialog.getByRole("button", { name: "Merge android #8428" }).waitFor();
  await views("inspect-task", mergeOf("android #8428").last());
  await dialog.getByRole("button", { name: "Merge android #8428" }).click();
  await confirm.click();
  await page.getByText("Demo · Merged android #8428").waitFor();
  // It has no issue to close, so its task is on screen again.
  await dialog
    .getByRole("heading", { name: "Migrate privacy settings to Compose" })
    .waitFor();
  assert.equal(await dialog.getByRole("button", { name: /^Merge/ }).count(), 0);
});

// What the page sends, and what it does with each answer.
await prove(async (tools) => {
  const { page, base, map, dialog, button, shot } = tools;
  const { synthetic, scoped } = await answerProject(page);
  const pull = (number, more) => ({
    ...scoped.prs[0],
    taskIds: [],
    number,
    title: "Sample change " + number,
    url: "https://github.com/example/android/pull/" + number,
    branch: "topic-" + number,
    mine: true,
    ci: "passed",
    mergeState: "allowed",
    ...more,
  });
  synthetic.errors = {};
  synthetic.prs = [pull(42), pull(43, { mine: false }), pull(44)];
  const [first] = synthetic.prs;
  const changed =
    "This pull request changed. Nothing was merged. Check it again.";
  let head = "a".repeat(40);
  let reads = 0;
  const sent = [];
  const answers = [];
  await page.route("**/api/merge**", async (route) => {
    const request = route.request();
    if (request.method() === "POST") {
      sent.push(request.postDataJSON());
      return answers.shift()(route);
    }
    reads++;
    assert.equal(new URL(request.url()).searchParams.get("url"), first.url);
    return route.fulfill({
      json: {
        url: first.url,
        number: 42,
        title: first.title,
        head,
        base: "develop",
        commits: 1,
        files: 1,
        closes: [],
        methods: ["squash", "rebase"],
        preferred: "squash",
        deletesBranch: false,
      },
    });
  });
  await page.goto(base + "/#pull%20requests");
  await button("Pull requests").click();
  await button("Merge #42").waitFor();

  // A colleague merges their own.
  assert.equal(await button("Merge #43").count(), 0);
  await map.locator(".pull").filter({ hasText: "#43" }).click();
  await dialog.getByRole("heading", { name: "Sample change 43" }).waitFor();
  assert.equal(await dialog.getByText("Not ready to merge").count(), 0);
  assert.equal(await dialog.getByRole("button", { name: /^Merge/ }).count(), 0);
  await page.keyboard.press("Escape");

  // It got a commit after the form read it, so the new one needs a new click.
  await button("Merge #42").click();
  await dialog.getByText("Comments not read").waitFor();
  await button("Merge").waitFor();
  assert.equal(reads, 1);
  answers.push((route) => {
    head = "b".repeat(40);
    return route.fulfill({ status: 409, json: { error: changed } });
  });
  await dialog.getByLabel("Rebase and merge").check();
  const reread = page.waitForRequest("**/api/snapshot");
  await button("Merge").click();
  await dialog.getByText(changed).waitFor();
  await reread;
  await shot("changed");
  assert.equal(await button("Merge").count(), 0);
  await button("Check again").click();
  await button("Merge").waitFor();
  assert.equal(await dialog.getByText(changed).count(), 0);
  assert.equal(reads, 2);
  assert.equal(sent.length, 1);

  // Nobody answers, so the page cannot tell what became of it.
  answers.push((route) => route.abort());
  await button("Merge").click();
  await dialog.getByText("the merge is not confirmed").waitFor();
  await shot("unconfirmed");
  await button("Check again").click();
  await button("Merge").waitFor();

  // Two clicks before the answer.
  const held = Promise.withResolvers();
  answers.push(async (route) => {
    await held.promise;
    synthetic.prs = synthetic.prs.slice(1);
    return route.fulfill({ json: { ok: true } });
  });
  await button("Merge").evaluate((el) => {
    el.click();
    el.click();
  });
  await button("Merging…").waitFor();
  await page.keyboard.press("Escape");
  assert(await dialog.isVisible());
  held.resolve();
  await page.getByText("Merged #42").waitFor();
  await closed(dialog);
  await button("Merge #42").waitFor({ state: "hidden" });
  await button("Merge #44").waitFor();
  assert.deepEqual(
    sent,
    ["a", "b", "b"].map((commit) => ({
      url: first.url,
      head: commit.repeat(40),
      base: "develop",
      method: "rebase",
    })),
  );
});
