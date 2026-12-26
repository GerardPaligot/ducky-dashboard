import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { serveApp, showFailure } from "./lib/app.mjs";
import { proveDemo } from "./lib/demo.mjs";

// A removal asks first, goes one by one, and says what happened to each worktree.
const output = fileURLToPath(new URL("output", import.meta.url));
await mkdir(output, { recursive: true });
const { base, close } = await serveApp();
const browser = await chromium.launch({ channel: "chrome" });
const worktree = (name, digit, more = {}) => ({
  id: "/work/" + name,
  project: "App",
  sourceIds: ["/work/app"],
  main: false,
  branch: "topic/" + name,
  head: digit.repeat(40),
  group: "safe",
  removable: true,
  activeAt: "2026-01-31T10:00:00Z",
  files: 0,
  commits: 0,
  agents: [],
  ...more,
});
const snapshot = {
  ...{ agents: [], prs: [], issues: [], tasks: [], projects: [] },
  ...{ sources: [], errors: {}, csrf: "proof" },
};
try {
  const context = await browser.newContext({
    viewport: { width: 1500, height: 1000 },
    serviceWorkers: "block",
  });
  let list = {
    worktrees: [
      worktree("one", "a"),
      worktree("two", "b"),
      worktree("three", "c"),
      worktree("gone", "d", { group: "missing", files: undefined }),
    ],
    errors: [],
  };
  let sizes = { sizes: {}, measuring: true };
  let online = true;
  let reads = 0;
  const sent = [];
  // Each removal waits here until the proof answers it.
  const waiting = [];
  await context.route("**/*", async (route) => {
    const request = route.request();
    const { origin, hostname, pathname } = new URL(request.url());
    // The same page under another host name, like on a paired device.
    if (origin !== base && hostname !== "phone.test") return route.abort();
    if (!pathname.startsWith("/api/"))
      return route.fulfill({
        response: await route.fetch({
          url: base + pathname,
          headers: { host: new URL(base).host },
        }),
      });
    if (request.method() === "POST") {
      sent.push([pathname, request.postDataJSON()]);
      return waiting.push((status, json) => route.fulfill({ status, json }));
    }
    if (pathname === "/api/worktrees") {
      reads++;
      return online
        ? route.fulfill({ json: list })
        : route.fulfill({ status: 502, json: { error: "Proof." } });
    }
    if (pathname === "/api/worktrees/sizes")
      return route.fulfill({ json: sizes });
    if (pathname === "/api/update")
      return route.fulfill({ status: 404, json: {} });
    return route.fulfill({ json: snapshot });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  const main = page.getByRole("main");
  const dialog = page.getByRole("dialog");
  const button = (name) => page.getByRole("button", { name, exact: true });
  const shot = (name) =>
    page.screenshot({ path: output + "/worktrees-" + name + ".png" });
  const until = async (check) => {
    for (let i = 0; !check(); i++) {
      assert(i < 100, "The page did not send its request.");
      await page.waitForTimeout(50);
    }
  };
  const answer = async (count, status, json) => {
    await until(() => sent.length === count);
    // Another request would show here if they were not sent one at a time.
    await page.waitForTimeout(200);
    assert.equal(sent.length, count);
    waiting.shift()(status, json);
  };
  const result = (name) =>
    main
      .locator("section")
      .filter({ has: page.getByRole("button", { name: "Dismiss" }) })
      .locator(".row")
      .filter({ hasText: "/work/" + name });

  // Other pages do not ask for the list.
  await page.goto(base);
  await main.getByRole("heading", { name: "Overview" }).waitFor();
  assert.equal(reads, 0);
  online = false;
  await button("Worktrees").click();
  await main.getByRole("alert").getByText("Cannot check").waitFor();
  assert.equal(await main.getByText("No worktrees to display.").count(), 0);
  await shot("failed-first");
  online = true;
  await button("Retry").click();
  await main.getByText("topic/one").waitFor();
  assert.equal(await main.getByRole("alert").count(), 0);

  online = false;
  await button("Refresh").click();
  await main.getByText("Showing the last check.").waitFor();
  await main.getByText("topic/one").waitFor();
  await shot("failed");
  online = true;
  list = {
    ...list,
    errors: [{ project: "Notes", reason: "Its folder cannot be read." }],
  };
  await button("Retry").click();
  await main.getByText("Notes · Its folder cannot be read.").waitFor();
  assert.equal(await main.getByRole("alert").count(), 0);
  await main.getByText("topic/one").waitFor();
  await shot("errors");

  for (const label of ["topic/one", "topic/two", "topic/three", "topic/gone"])
    await main.getByLabel(label).check();
  await button("Remove 4 worktrees").click();
  await dialog.getByText("Remove 4 worktrees?").waitFor();
  await page.keyboard.press("Escape");
  assert.deepEqual(sent, []);
  await button("Remove 4 worktrees").click();
  await button("Confirm removal").click();
  await main.getByText("Removing…").waitFor();
  assert.equal(await main.getByText("Waiting", { exact: true }).count(), 3);
  assert(await main.getByLabel("topic/one").isDisabled());
  await shot("removing");

  // The removal continues on another page.
  await button("Reviews").click();
  await answer(1, 200, { removed: true, freed: 1_500_000_000 });
  const reason = "It has 1 file that is not committed.";
  await answer(2, 409, { error: reason });
  const unknown = "Ducky cannot tell if the folder is gone.";
  await answer(3, 502, { error: unknown });
  const before = reads;
  list = { worktrees: list.worktrees.slice(1, 3), errors: [] };
  await answer(4, 200, { removed: true });
  await page.getByText("2 of 4 worktrees removed").waitFor();
  assert.equal(reads, before);
  await button("Worktrees").click();
  for (const [name, state] of [
    ["one", "Removed"],
    ["two", "Kept"],
    ["three", "Not confirmed"],
    ["gone", "Removed"],
  ])
    await result(name).getByText(state, { exact: true }).waitFor();
  await result("two").getByText(reason).waitFor();
  // The entry of a missing folder had no size.
  await main.getByText("About 1.5 GB freed.").waitFor();
  await result("three").getByText(unknown).waitFor();
  await main.getByLabel("topic/one").waitFor({ state: "detached" });
  await shot("result");
  assert.deepEqual(
    sent,
    [
      { id: "/work/one", head: "a".repeat(40), missing: false },
      { id: "/work/two", head: "b".repeat(40), missing: false },
      { id: "/work/three", head: "c".repeat(40), missing: false },
      { id: "/work/gone", head: "d".repeat(40), missing: true },
    ].map((body) => ["/api/worktrees/remove", body]),
  );

  list = { worktrees: [], errors: [] };
  await page.reload();
  await main.getByText("No worktrees to display.").waitFor();
  await main.getByText("No worktree is safe to remove.").waitFor();
  assert.equal(await main.getByRole("button", { name: /Clean up/ }).count(), 0);

  // The list opens at once. A size that is missing does not stop the removal.
  list = {
    worktrees: [
      worktree("one", "a", { reason: "task-complete" }),
      worktree("two", "b", { reason: "pr-merged" }),
      worktree("three", "c", { reason: "inactive" }),
      worktree("gone", "d", { group: "missing" }),
    ],
    errors: [],
  };
  await page.reload();
  await button("Clean up 3").click();
  const row = (name) =>
    dialog.locator(".row").filter({ hasText: "topic/" + name });
  assert.equal(await dialog.locator(".row").count(), 3);
  assert.equal(await dialog.getByText("Measuring…").count(), 3);
  sizes = { sizes: { "/work/one": 96e6, "/work/two": null }, measuring: true };
  await row("one").getByText("96 MB", { exact: true }).waitFor();
  await row("two").getByText("Size unknown").waitFor();
  await row("three").getByText("Measuring…").waitFor();
  for (const name of ["one", "two", "three"])
    await dialog.getByLabel("topic/" + name).uncheck();
  assert(await button("Remove 0 worktrees").isDisabled());
  await page.keyboard.press("Escape");
  assert.equal(sent.length, 4);
  await button("Clean up 3").click();
  await dialog.getByLabel("topic/one").uncheck();
  await dialog.getByLabel("topic/two").uncheck();
  await button("Remove 1 worktree").click();
  await answer(5, 200, { removed: true });
  await main.getByText(/did not measure the space/).waitFor();
  assert.equal(sent[4][1].id, "/work/three");
  await button("Dismiss").click();

  // A paired device reads the page and removes nothing.
  list = {
    worktrees: [
      worktree("one", "a"),
      worktree("gone", "d", { group: "missing" }),
    ],
    errors: [],
  };
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("https://phone.test/#worktrees");
  await main.getByText("topic/one").waitFor();
  await main.getByText("topic/gone").waitFor();
  assert.equal(await main.getByRole("checkbox").count(), 0);
  await button("Clean up 1").click();
  await dialog.getByText("topic/one").waitFor();
  await dialog.getByText("Remove worktrees on your Mac.").waitFor();
  assert.equal(await dialog.getByRole("checkbox").count(), 0);
  assert.equal(await dialog.getByRole("button", { name: /Remove/ }).count(), 0);
  await shot("phone-clean-up");
  await page.keyboard.press("Escape");
  assert(await main.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await shot("phone");
  assert.equal(sent.length, 5);
  console.log("worktrees are removed one by one, and a failure stops nothing");
} catch (error) {
  await showFailure(browser, "worktrees");
  throw error;
} finally {
  await browser.close();
  await close();
}

// Forgotten work, and the worktrees that nobody needs any more.
await proveDemo(async (demo) => {
  const { page, map, dialog, button, shot, wide, narrow, fits } = demo;
  await button("Worktrees").click();
  await page.reload();
  await map.getByRole("heading", { name: "Worktrees" }).waitFor();
  const group = (title) =>
    map.locator("section").filter({
      has: page.getByRole("heading", { name: new RegExp("^" + title) }),
    });
  assert.deepEqual(
    await map.getByRole("heading", { level: 2 }).allInnerTexts(),
    [
      "At risk\n3",
      "Unknown\n1",
      "Folder missing\n2",
      "Safe to remove\n4",
      "Waiting\n1",
      "In progress\n1",
      "Kept\n3",
    ],
  );
  const inGroup = async (title, ...texts) => {
    for (const text of texts) await group(title).getByText(text).waitFor();
  };
  await inGroup("At risk", "3 files not committed", "2 commits not on GitHub");
  await inGroup("Unknown", "Ducky could not read its files.");
  await inGroup("Folder missing", /^No branch/);
  await inGroup("Waiting", "#16 Write notes as Markdown files");
  assert.equal(
    await group("Kept").getByText("This is the main checkout.").count(),
    3,
  );
  // Only the removable rows and the two "Select all" have a checkbox.
  assert.equal(await map.getByRole("checkbox").count(), 7);
  await shot("worktrees-dark");
  await group("In progress").getByText("Restore focus on reopen").click();
  await dialog.getByText("Restore focus on reopen").first().waitFor();
  await page.keyboard.press("Escape");
  await map.getByRole("searchbox").fill("tab-colors");
  assert.equal(await map.locator(".worktree b").count(), 1);
  await map.getByRole("searchbox").clear();
  await group("Safe to remove").getByLabel("search-in-notes").check();
  await button("Remove 1 worktree").waitFor();
  await group("Safe to remove").getByLabel("Select all").check();
  await group("Folder missing").getByLabel("perf/startup-trace").check();
  await shot("worktrees-selected-dark");
  await button("Remove 5 worktrees").click();
  for (const text of [
    "Remove 5 worktrees?",
    "/work/worktrees/notes-search",
    "/work/old/android-startup",
    /Everything in these folders is deleted, with the files that Git ignores/,
    "Paseo and Orca also close the agents and terminals there.",
    "The branches stay.",
    /Git only forgets this entry.*git worktree repair/,
  ])
    await dialog.getByText(text).waitFor();
  await shot("worktrees-confirm-dark");
  await page.keyboard.press("Escape");
  assert.equal(await map.locator(".worktree b").count(), 15);
  await narrow();
  assert(await fits(map));
  await shot("worktrees-mobile");
  await group("Safe to remove").scrollIntoViewIfNeeded();
  await shot("worktrees-selected-mobile");
  await button("Remove 5 worktrees").click();
  assert(await fits(dialog));
  await shot("worktrees-confirm-mobile");
  await wide();
  await button("Confirm removal").click();
  await map.getByText("Removing…").waitFor();
  await page.getByText("Demo · 4 of 5 worktrees removed").waitFor();
  const result = map
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: /^Result/ }) });
  assert.equal(await result.getByText("Removed", { exact: true }).count(), 4);
  await result
    .locator(".row")
    .filter({ hasText: "ui/tab-colors" })
    .getByText("It has a new file that is not committed.")
    .waitFor();
  assert.equal(await group("Safe to remove").count(), 0);
  await group("In progress").getByText("ui/tab-colors").waitFor();
  await shot("worktrees-result-dark");
  await narrow();
  assert(await fits(map));
  await shot("worktrees-result-mobile");
  await wide();
  await button("Light mode").click();
  await shot("worktrees-result-light");
  await button("Dismiss").click();
  assert.equal(await result.count(), 0);
  await page.reload();
  await group("Safe to remove").getByLabel("Select all").check();
  await shot("worktrees-light");
  await button("Remove 4 worktrees").click();
  await shot("worktrees-confirm-light");
  await page.keyboard.press("Escape");
});
