import assert from "node:assert/strict";
import { prove, proveDemo } from "./lib/demo.mjs";
import { noteIn, tryAgain } from "./lib/clicks.mjs";
import { later } from "./lib/page.mjs";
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

// The card that offers to remove what a merge left.
const offerOf = (page, name) =>
  page.getByRole("status").filter({ hasText: name + " is merged" });

// The card, the toast and the bar of the selection are all readable.
async function apart(...parts) {
  const boxes = await Promise.all(parts.map((part) => part.boundingBox()));
  for (const [i, a] of boxes.entries())
    for (const b of boxes.slice(i + 1))
      assert(a.y + a.height <= b.y || b.y + b.height <= a.y);
}

const closed = (dialog) => dialog.waitFor({ state: "hidden" });

await proveDemo(async (demo) => {
  const { page, base, map, dialog, button, card, openTask, shot } = demo;
  const { attention, wide, narrow, fits, nav, tabs, now, openLine } = demo;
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
    [
      "Merge android #8428",
      "Merge android #8426",
      "Merge notes #17",
      "Merge recipes #61",
      "Merge plants #66",
      "Merge plants #120",
      "Merge plants #136",
      "Merge plants #138",
      "Merge plants #97",
      "Merge plants #99",
      "Merge plants #101",
      "Merge plants #105",
      "Merge songs #72",
      "Merge songs #71",
    ],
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
  await dialog.locator(".publish").getByText("Request sent").waitFor();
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

  // The merge does not wait for the check that finds what it left.
  const offer = offerOf(page, "android #8428");
  const cleanUp = offer.getByRole("button", { name: "Remove its worktrees" });
  assert.equal(await offer.count(), 0);
  await later(offer.getByText("1 worktree to remove"));
  await views("offer", pull("#8421"));
  // It follows the owner to the other pages, away from the bar of a selection.
  await button("Worktrees").click();
  await map
    .getByLabel("Compare two ways to search in notes", { exact: true })
    .check();
  const bar = map.locator(".confirm");
  await bar.getByText("1 selected").waitFor();
  await apart(offer, bar);
  await narrow();
  await apart(offer, bar);
  await shot("offer-selection-mobile");
  await wide();
  // It opens the page with only the ones of the pull request, and the ready ones
  // selected. The others say why they stay.
  await cleanUp.click();
  const only = map.getByText("Only the worktrees of the pull request #8428");
  await only.waitFor();
  assert.equal(await offer.count(), 0);
  assert.equal(await map.locator(".worktree b").count(), 2);
  assert(
    await map
      .getByLabel("Review privacy controls", { exact: true })
      .isChecked(),
  );
  await bar.getByText("1 selected · 1.2 GB").waitFor();
  const others = map.locator(".section").filter({ hasText: "Needs a look" });
  await others.getByText("Migrate privacy settings to Compose").waitFor();
  await others.getByText("3 files are not committed.").waitFor();
  await views("offer-list");
  assert(page.url().endsWith("#worktrees/pull/example/android/8428"));
  // Nothing was removed. An address without a number gives the full list.
  await page.evaluate(() => (location.hash = "#worktrees/pull/example"));
  await map.getByText("Select all 6").waitFor();
  assert.equal(await only.count(), 0);

  // The other one of the same repository starts with that method.
  await button("Pull requests").click();
  await mergeOf("android #8426").waitFor();
  assert.equal(await mergeOf("android #8428").count(), 0);
  await attention("notes");
  await mergeOf("notes #17").waitFor();
  assert.equal(
    await card("Write notes as Markdown files")
      .getByRole("button", { name: /^Merge/ })
      .count(),
    0,
  );
  await attention("Browser");
  const waiting = card("Test tab restore on API 35");
  await waiting.getByRole("button", { name: "Merge android #8426" }).waitFor();
  await views("board", waiting);
  await waiting.getByRole("button", { name: /^Merge/ }).click();
  assert(await method("Squash and merge").isChecked());
  await button("Cancel").click();
  await closed(dialog);

  // In a task of a project, where the merge closes the issue.
  await page.goto(base + "/?demo#projects/notes/tasks/example%2Fnotes%2311");
  await dialog.getByRole("heading", { name: "Search inside a note" }).waitFor();
  await openLine("Pull requests");
  const row = dialog.locator(".task-pr");
  await row.getByRole("button", { name: "Merge notes #17" }).waitFor();
  await views("task", row);
  await now.getByRole("button", { name: "Merge notes #17" }).click();
  await fact("Closes").getByText("#11 Search inside a note").waitFor();
  await fact("2 unresolved comments").waitFor();
  await fact("Method").getByText("Squash and merge").waitFor();
  assert.equal(await dialog.getByRole("radio").count(), 0);
  await dialog
    .getByText("The branch stays. Its worktrees stay until you")
    .waitFor();
  await views("confirm-one");
  await confirm.click();
  await page.getByText("Demo · Merged notes #17").waitFor();
  // The task is on screen again, now completed.
  await dialog.getByRole("heading", { name: "Search inside a note" }).waitFor();
  await now.getByText("Completed", { exact: true }).waitFor();
  // The line that was open stays, without the pull request.
  await dialog
    .locator("[data-line=pulls] > summary")
    .getByText("Nothing to show now", { exact: true })
    .waitFor();
  assert.equal(await row.count(), 0);
  await shot("task-merged");
  // Both worktrees of the pull request. The task knows only the one of its author.
  await later(button("Remove its worktrees"));
  await page.keyboard.press("Escape");
  await closed(dialog);
  const found = offerOf(page, "notes #17");
  await found.getByText("2 worktrees to remove").waitFor();
  await found.getByRole("button", { name: "Remove its worktrees" }).click();
  await closed(dialog);
  await map.getByText("Only the worktrees of the pull request #17").waitFor();
  const [own, review] = ["Search inside a note", "Review the search in a note"];
  for (const name of [own, review])
    assert(await map.getByLabel(name, { exact: true }).isChecked());
  // They are in the project of the merge, and Back returns to it.
  const inNotes = () => {
    const address = "#projects/notes/code/worktrees/pull/example/notes/17";
    assert(page.url().endsWith(address), page.url());
  };
  inNotes();
  await map.getByRole("heading", { name: "notes", level: 1 }).waitFor();
  assert.equal(await map.locator(".worktree b").count(), 2);
  await views("offer-project");
  // Back returns to the tab of the button, through the other tabs that the owner saw.
  const tab = (name) =>
    tabs.getByRole("button", { name: new RegExp("^" + name) });
  const backTo = async (name, ...visited) => {
    const chosen = (text) =>
      tabs
        .locator("[aria-pressed=true]")
        .filter({ hasText: new RegExp("^" + text) })
        .waitFor();
    const list = map.getByText("worktrees of the pull request #17");
    for (const other of visited) {
      await tab(other).click();
      await chosen(other);
      assert.equal(await list.count(), 0);
    }
    for (const other of visited.slice(0, -1).reverse()) {
      await page.goBack();
      await chosen(other);
    }
    if (visited.length) {
      await page.goBack();
      await list.waitFor();
      inNotes();
    }
    await page.goBack();
    await chosen(name);
    const at = name === "Overview" ? "" : "/" + name.toLowerCase();
    assert(page.url().endsWith("#projects/notes" + at), page.url());
  };
  const again = async () => {
    await page.evaluate(
      () =>
        (location.hash =
          "#projects/notes/code/worktrees/pull/example/notes/17"),
    );
    await map.getByText("worktrees of the pull request #17").waitFor();
  };
  await backTo("Overview", "Tasks");
  await again();
  await backTo("Overview", "Tasks", "Code");
  // The menu leads to the project that is already on screen.
  await nav.getByRole("button", { name: "notes", exact: true }).click();
  await again();
  await backTo("Overview", "Tasks", "Code");
  await again();
  await backTo("Overview");
  await page.goForward();
  for (const name of [own, review])
    await map.getByLabel(name, { exact: true }).waitFor();
  // The offer was used, so what the owner kept does not bring it back.
  await map.getByLabel(review, { exact: true }).uncheck();
  await button("Clean up 1 worktree").click();
  await later(page.getByText("Demo · 1 of 1 worktree removed"));
  await map.getByText("1 worktree removed, 0 stayed.").waitFor();
  await map.getByLabel(review, { exact: true }).waitFor();
  inNotes();
  assert.equal(await map.locator(".worktree").getByText(own).count(), 0);
  assert.equal(await found.count(), 0);

  // The panel of a task outside its project.
  await page.goto(base + "/?demo&again");
  await openTask("Migrate privacy settings to Compose");
  await openLine("Pull requests");
  await dialog
    .locator(".task-pr")
    .getByRole("button", { name: "Merge android #8428" })
    .waitFor();
  await views("inspect-task", mergeOf("android #8428").last());
  await dialog.getByRole("button", { name: "Merge android #8428" }).click();
  await confirm.click();
  await page.getByText("Demo · Merged android #8428").waitFor();
  // It has no issue to close, so its task is on screen again.
  await dialog
    .getByRole("heading", { name: "Migrate privacy settings to Compose" })
    .waitFor();
  assert.equal(await dialog.getByRole("button", { name: /^Merge/ }).count(), 0);
  await page.keyboard.press("Escape");
  await closed(dialog);
  await later(offer.getByText("1 worktree to remove"));
  // This page has no address of its own, and Back still returns to it.
  await button("Pull requests").click();
  await cleanUp.click();
  await only.waitFor();
  await page.goBack();
  await map.getByRole("heading", { name: "Pull requests", level: 1 }).waitFor();

  // The owner went to another project before the clean up.
  await attention("Browser");
  await tabs.getByRole("button", { name: /^Code/ }).click();
  await mergeOf("android #8426").click();
  await confirm.click();
  await closed(dialog);
  await attention("notes");
  const chosen = tabs.getByRole("button", { name: /^Tasks/ });
  await chosen.click();
  await map.getByText("Sync notes between devices").first().click();
  await dialog.getByRole("heading", { name: /^Sync notes/ }).waitFor();
  await page.keyboard.press("Escape");
  await closed(dialog);
  await narrow();
  const second = offerOf(page, "android #8426");
  await later(second.getByText("2 worktrees to remove"));
  await second.getByRole("button", { name: "Remove its worktrees" }).click();
  const both = map.getByText("Only the worktrees of the pull request #8426");
  await both.waitFor();
  await map.getByRole("heading", { name: "Browser", level: 1 }).waitFor();
  await bar.getByText("2 selected").waitFor();
  assert(await fits(map));
  // What the page of the project has above the tabs does not hide the list.
  const inSight = async () => {
    const [list, end] = [await both.boundingBox(), await bar.boundingBox()];
    assert(list.y > 0 && list.y + list.height < end.y, "The list is hidden.");
  };
  await inSight();
  await shot("offer-other-project-mobile");
  // After a reload, the list comes later than the page, which then scrolls again.
  await page.reload();
  await map.locator(".worktree b").first().waitFor();
  await page.waitForFunction(() => {
    const list = document.querySelector("main [aria-label=Worktrees]");
    return list.getBoundingClientRect().top < innerHeight / 2;
  });
  await wide();
  // Back returns to the tab, also after a reload in the same project.
  const inTasks = async () => {
    await map.getByRole("heading", { name: "notes", level: 1 }).waitFor();
    await map
      .getByRole("heading", { name: /^(Not in a plan|Tasks and)/ })
      .waitFor();
    assert.equal(await chosen.getAttribute("aria-pressed"), "true");
  };
  await page.goBack();
  await inTasks();
  await page.goForward();
  await both.waitFor();
  await page.reload();
  await both.waitFor();
  assert.equal(await map.locator(".worktree b").count(), 2);
  await page.goBack();
  await inTasks();
  await again();
  await page.reload();
  await map.getByText("worktrees of the pull request #17").waitFor();
  await page.goBack();
  await inTasks();
  await again();
  await backTo("Tasks", "Team");
  await again();
  await backTo("Tasks", "Team", "Code");

  // On a phone, a merge from the home page opens the page Worktrees.
  await narrow();
  await page.goto(base + "/?demo&phone");
  await openTask("Migrate privacy settings to Compose");
  // The work that is not pushed comes first in the card.
  await now.getByRole("button", { name: /^Ready to merge #8428/ }).click();
  await dialog.getByRole("button", { name: "Merge android #8428" }).click();
  await confirm.click();
  await page.getByText("Demo · Merged android #8428").waitFor();
  await page.keyboard.press("Escape");
  await closed(dialog);
  await later(offer.getByText("1 worktree to remove"));
  await cleanUp.click();
  const onPage = async () => {
    await only.waitFor();
    const address = "#worktrees/pull/example/android/8428";
    assert(page.url().endsWith(address), page.url());
    await map.getByRole("heading", { name: "Worktrees", level: 1 }).waitFor();
    assert.equal(await map.locator(".worktree b").count(), 2);
  };
  const isSelected = async () => {
    await bar.getByText("1 selected").waitFor();
    const ready = map.getByLabel("Review privacy controls", { exact: true });
    assert(await ready.isChecked());
  };
  const isHome = () =>
    map.getByRole("heading", { name: "Overview", level: 1 }).waitFor();
  await onPage();
  await isSelected();
  assert(await fits(map));
  await shot("offer-home-mobile");
  await page.goBack();
  await isHome();
  await page.goForward();
  await onPage();
  await isSelected();
  // The demo forgets the merge with a reload, but not the list on screen.
  await page.reload();
  await onPage();
  await button("Show all").click();
  await map
    .getByLabel("Compare two ways to search in notes", { exact: true })
    .waitFor();
  assert(page.url().endsWith("#worktrees"), page.url());
  assert.equal(await only.count(), 0);
  assert.equal(await map.getByRole("checkbox", { checked: true }).count(), 0);
  assert(await fits(map));
  await page.goBack();
  await isHome();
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
  const [first, , last] = synthetic.prs;
  const changed =
    "This pull request changed. Nothing was merged. Check it again.";
  let opened = first;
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
    const { url, number, title } = opened;
    assert.equal(new URL(request.url()).searchParams.get("url"), url);
    return route.fulfill({
      json: {
        url,
        number,
        title,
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
  // The worktrees of the pull requests, as the last check found them.
  const worktree = (name, pr, more) => ({
    id: "/work/" + name,
    title: "Task " + name,
    project: "Android",
    sourceIds: ["/work/android"],
    main: false,
    branch: "topic/" + name,
    head: "c".repeat(40),
    group: "safe",
    reason: "pr-merged",
    removable: true,
    kept: false,
    agents: [],
    pulls: [pr.url.toLowerCase()],
    ...more,
  });
  const check = (checking, ...worktrees) => ({
    list: { worktrees, errors: [] },
    checking,
    sizes: { sizes: {}, measuring: false },
  });
  // Ducky does not answer without one.
  let checked;
  await page.route("**/api/worktrees/check", (route) =>
    checked ? route.fulfill({ json: checked }) : route.abort(),
  );
  // Nothing asks by the clock. The page asks again when the owner comes back to it.
  const comeBack = () =>
    page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  const nextCheck = (event) =>
    page.waitForEvent(event, {
      predicate: (r) => r.url().endsWith("/api/worktrees/check"),
    });
  const offers = page.getByRole("status").filter({ hasText: "is merged" });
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
  await closed(dialog);
  // Its row says why, and the form that comes back has read the new commit.
  const row = map.locator(".pull").filter({ hasText: "#42" });
  await map.getByText("The merge failed").waitFor();
  await reread;
  await shot("changed");
  await tryAgain(page);
  await noteIn(dialog).getByText(changed).waitFor();
  await button("Merge").waitFor();
  assert(await dialog.getByLabel("Rebase and merge").isChecked());
  assert.equal(reads, 2);
  assert.equal(sent.length, 1);

  // Nobody answers, so only the next state tells what became of it. It is still open.
  answers.push((route) => route.abort());
  await button("Merge").click();
  await closed(dialog);
  await map.getByText("Not confirmed", { exact: true }).waitFor();
  await shot("unconfirmed");
  await tryAgain(page);
  await noteIn(dialog).getByText("Ducky gave no answer about").waitFor();
  await button("Merge").waitFor();

  // Ducky answers that the code service did not confirm it. This is not a failure.
  const unsure =
    "GitHub gave no confirmation. Look there before you try again.";
  const told = [];
  const listen = async () => {
    const text = await map.innerText();
    told.push(
      ...["The merge failed", "Merging…"].filter((t) => text.includes(t)),
    );
  };
  answers.push((route) =>
    route.fulfill({ status: 502, json: { error: unsure } }),
  );
  await button("Merge").click();
  await closed(dialog);
  await map.getByText("Not confirmed", { exact: true }).waitFor();
  await listen();
  assert.deepEqual(told, []);
  await tryAgain(page);
  await noteIn(dialog).getByText(unsure).waitFor();
  assert.equal(sent.length, 3);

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
  // The row says it at once, and the button stays there without doing anything.
  await closed(dialog);
  await row.getByText("Merging…").first().waitFor();
  held.resolve();
  // The check fails, and the merge is still done.
  const failed = nextCheck("requestfailed");
  await page.locator(".toast").getByText("Merged #42").waitFor();
  await failed;
  await closed(dialog);
  await button("Merge #42").waitFor({ state: "hidden" });
  await button("Merge #44").waitFor();
  assert.deepEqual(
    sent,
    ["a", "b", "b", "b"].map((commit) => ({
      url: first.url,
      head: commit.repeat(40),
      base: "develop",
      method: "rebase",
    })),
  );
  assert.equal(await offers.count(), 0);
  // An agent still works there, so there is nothing to offer yet.
  const works = { group: "active", removable: false, reason: undefined };
  checked = check(false, worktree("one", first, works));
  const reading = nextCheck("requestfinished");
  await comeBack();
  await reading;
  assert.equal(await offers.count(), 0);
  // It is done when a later check runs. The other one never offers what is not safe.
  checked = check(
    false,
    worktree("one", first),
    worktree("two", first, works),
    // Nor what the owner keeps, nor what was used lately.
    worktree("three", first, { kept: true }),
    worktree("five", first, { group: "recent", reason: undefined }),
    worktree("four", last),
  );
  await comeBack();
  await offerOf(page, "#42").getByText("1 worktree to remove").waitFor();

  // What Ducky knew before this merge is not shown, not even while it checks again.
  // The dialog of this merge is gone when Ducky answers.
  await button("Merge #44").waitFor();
  opened = last;
  await button("Merge #44").click();
  const merged = Promise.withResolvers();
  answers.push(async (route) => {
    await merged.promise;
    checked = { ...checked, checking: true };
    synthetic.prs = synthetic.prs.slice(0, 1);
    return route.fulfill({ json: { ok: true } });
  });
  await button("Merge").click();
  await closed(dialog);
  await page.evaluate(() => {
    location.hash = "#worktrees";
  });
  await closed(dialog);
  const during = nextCheck("requestfinished");
  merged.resolve();
  await page.locator(".toast").getByText("Merged #44").waitFor();
  await during;
  // The first offer waits for its owner, one at a time.
  await offerOf(page, "#42").waitFor();
  assert.equal(await offers.count(), 1);
  await offers.getByRole("button", { name: /^Dismiss/ }).click();
  await offers.waitFor({ state: "detached" });
  const still = nextCheck("requestfinished");
  await page.clock.runFor(3000);
  await still;
  assert.equal(await offers.count(), 0);
  checked = { ...checked, checking: false };
  await page.clock.runFor(3000);
  await offerOf(page, "#44").getByText("1 worktree to remove").waitFor();
  await shot("offer-later");
});
