import assert from "node:assert/strict";
import { prove } from "./lib/demo.mjs";
import { noteIn, tryAgain } from "./lib/clicks.mjs";
import { answerProject } from "./lib/server.mjs";
import { closed, offerOf } from "./lib/merge.mjs";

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
  await page.route("**/api/page/merge**", async (route) => {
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
  await page.route("**/api/page/worktree-check", (route) =>
    checked ? route.fulfill({ json: checked }) : route.abort(),
  );
  // Nothing asks by the clock. The page asks again when the owner comes back to it.
  const comeBack = () =>
    page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  const nextCheck = (event) =>
    page.waitForEvent(event, {
      predicate: (r) => r.url().endsWith("/api/page/worktree-check"),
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
  const reread = page.waitForRequest("**/api/page/overview");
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
