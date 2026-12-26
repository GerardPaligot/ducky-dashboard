import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { serveApp, showFailure } from "./lib/app.mjs";
import { proveDemo } from "./lib/demo.mjs";

// A removal asks first, then Ducky works on it without the page. Every device sees it.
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
  let checks = 0;
  const sent = [];
  // What Ducky does with the next change, when it is not the usual answer.
  let instead;
  const busy =
    "Ducky is already removing worktrees. Wait for the result, then try again.";
  // The last removal. The proof moves it forward.
  let run = null;
  const start = (worktrees) => {
    run = {
      id: crypto.randomUUID(),
      results: worktrees.map((w, i) => ({
        ...w,
        state: i ? "waiting" : "removing",
      })),
    };
  };
  const progress = (...changes) => {
    run = {
      ...run,
      results: run.results.map((r, i) => ({ ...r, ...changes[i] })),
    };
  };
  const post = (route, pathname, value) => {
    sent.push([pathname, value]);
    if (instead) {
      const answer = instead;
      instead = undefined;
      return answer(route, value);
    }
    if (pathname === "/api/worktrees/dismiss") run = null;
    else start(value.worktrees);
    return route.fulfill({ json: run ?? { ok: true } });
  };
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
    if (request.method() === "POST")
      return post(route, pathname, request.postDataJSON());
    if (pathname === "/api/worktrees") {
      reads++;
      return online
        ? route.fulfill({ json: list })
        : route.fulfill({ status: 502, json: { error: "Proof." } });
    }
    if (pathname === "/api/worktrees/check") checks++;
    if (pathname === "/api/worktrees/run") return route.fulfill({ json: run });
    if (pathname === "/api/worktrees/sizes")
      return route.fulfill({ json: sizes });
    if (pathname === "/api/update")
      return route.fulfill({ status: 404, json: {} });
    return route.fulfill({ json: snapshot });
  });
  // The parts of one page. A second page is another device.
  const partsOf = (page) => {
    page.setDefaultTimeout(6000);
    const main = page.getByRole("main");
    return {
      page,
      main,
      dialog: page.getByRole("dialog"),
      button: (name) => page.getByRole("button", { name, exact: true }),
      shot: (name) =>
        page.screenshot({ path: output + "/worktrees-" + name + ".png" }),
      result: (name) =>
        main
          .locator("section")
          .filter({
            has: page.getByRole("heading", { name: /^(Removing|Result)/ }),
          })
          .locator(".row")
          .filter({ hasText: "/work/" + name }),
      // The next answer of this address to this page.
      answered: (pathname) =>
        page.waitForResponse((r) => new URL(r.url()).pathname === pathname),
    };
  };
  const mac = partsOf(await context.newPage());
  const { page, main, dialog, button, shot, result } = mac;
  const disabled = (name) =>
    page.getByRole("button", { name, exact: true, disabled: true });
  const states = async ({ result }, expected) => {
    for (const [name, state] of Object.entries(expected))
      await result(name).getByText(state, { exact: true }).waitFor();
  };

  // Other pages do not ask for the list, nor for a check.
  await page.goto(base);
  await main.getByRole("heading", { name: "Overview" }).waitFor();
  assert.equal(reads, 0);
  assert.equal(checks, 0);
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

  // One request has them all, however fast the owner clicks.
  for (const label of ["topic/one", "topic/two", "topic/three", "topic/gone"])
    await main.getByLabel(label).check();
  await button("Remove 4 worktrees").click();
  await dialog.getByText("Remove 4 worktrees?").waitFor();
  await page.keyboard.press("Escape");
  assert.deepEqual(sent, []);
  await button("Remove 4 worktrees").click();
  await button("Confirm removal").evaluate((el) => {
    el.click();
    el.click();
  });
  await main.getByText("Removing…").waitFor();
  await dialog.waitFor({ state: "detached" });
  assert.equal(await main.getByText("Waiting", { exact: true }).count(), 3);
  assert(await main.getByLabel("topic/one").isDisabled());
  assert(await button("Clean up 3").isDisabled());
  assert.equal(await button("Dismiss").count(), 0);
  await shot("removing");
  const wanted = (name, digit, missing = false) => ({
    id: "/work/" + name,
    head: digit.repeat(40),
    branch: "topic/" + name,
    missing,
  });
  assert.deepEqual(sent, [
    [
      "/api/worktrees/remove",
      {
        worktrees: [
          wanted("one", "a"),
          wanted("two", "b"),
          wanted("three", "c"),
          wanted("gone", "d", true),
        ],
      },
    ],
  ]);

  // The removal continues on another page, and on a device that did not ask for it.
  await button("Reviews").click();
  const phone = partsOf(await context.newPage());
  await phone.page.setViewportSize({ width: 390, height: 844 });
  await phone.page.goto("https://phone.test/#worktrees");
  await states(phone, { one: "Removing…", two: "Waiting", gone: "Waiting" });
  progress({ state: "removed", freed: 1_500_000_000 }, { state: "removing" });
  await states(phone, { one: "Removed", two: "Removing…" });
  const reason =
    "It has files that are not committed. Ducky kept this worktree.";
  const unknown = "Ducky cannot tell if the folder is gone.";
  const before = reads;
  list = { worktrees: list.worktrees.slice(1, 3), errors: [] };
  progress(
    {},
    { state: "kept", reason },
    { state: "unconfirmed", reason: unknown },
    { state: "removed" },
  );
  const ended = "2 of 4 worktrees removed";
  await page.getByText(ended).waitFor();
  await phone.page.getByText(ended).waitFor();
  const all = {
    one: "Removed",
    two: "Kept",
    three: "Not confirmed",
    gone: "Removed",
  };
  await states(phone, all);
  // Only the page with the list reads it again.
  await phone.main.getByLabel("topic/one").waitFor({ state: "detached" });
  assert.equal(reads, before + 1);
  await phone.page.close();
  await button("Worktrees").click();
  await states(mac, all);
  await result("two").getByText(reason).waitFor();
  // The entry of a missing folder had no size.
  await main.getByText("About 1.5 GB freed.").waitFor();
  await result("three").getByText(unknown).waitFor();
  await main.getByLabel("topic/one").waitFor({ state: "detached" });
  await shot("result");

  // The result is still there after a reload, but it is not news any more.
  await page.reload();
  await states(mac, all);
  await main.getByLabel("topic/two").waitFor();
  assert.equal(await page.getByText(ended).count(), 0);
  instead = (route) => route.abort();
  await button("Dismiss").click();
  await page.getByText("Ducky did not answer. Try again.").waitFor();
  await states(mac, all);
  const { id } = run;
  await button("Dismiss").click();
  await result("one").waitFor({ state: "detached" });
  assert.deepEqual(sent.at(-1), ["/api/worktrees/dismiss", { id }]);
  sent.length = 0;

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
  assert.equal(sent.length, 0);
  await button("Clean up 3").click();
  await dialog.getByLabel("topic/one").uncheck();
  await dialog.getByLabel("topic/two").uncheck();

  // Nobody answers, and nothing started. The owner can ask again.
  instead = (route) => route.abort();
  const reread = mac.answered("/api/worktrees/run");
  await button("Remove 1 worktree").click();
  await dialog
    .getByRole("alert")
    .getByText(/removal is not confirmed\. Open Worktrees to see if it started/)
    .waitFor();
  await reread;
  assert(!(await dialog.getByLabel("topic/one").isChecked()));
  await shot("unconfirmed");
  // Nobody answers, but it started. The owner cannot ask twice.
  instead = (route, { worktrees }) => {
    start(worktrees);
    return route.abort();
  };
  await button("Remove 1 worktree").click();
  await disabled("Remove 1 worktree").waitFor();
  await dialog.getByRole("alert").waitFor();
  progress({ state: "removed" });
  await page.getByText("1 of 1 worktree removed").waitFor();
  assert(await button("Remove 1 worktree").isEnabled());
  await page.keyboard.press("Escape");
  await main.getByText(/did not measure the space/).waitFor();
  for (const [, { worktrees }] of sent)
    assert.deepEqual(
      worktrees.map((w) => w.id),
      ["/work/three"],
    );
  assert.equal(sent.length, 2);
  await button("Dismiss").click();
  await result("three").waitFor({ state: "detached" });
  sent.length = 0;

  // A paired device can do the same.
  list = {
    worktrees: [
      worktree("one", "a"),
      worktree("two", "b", { branch: undefined }),
      worktree("long", "c", { branch: "topic/" + "a-long-name-".repeat(8) }),
      worktree("gone", "d", { group: "missing" }),
    ],
    errors: [],
  };
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("https://phone.test/#worktrees");
  await main.getByText("topic/one").waitFor();
  const fits = (area) =>
    area.evaluate((el) => el.scrollWidth <= el.clientWidth);
  assert.equal(await main.getByRole("checkbox").count(), 6);
  await button("Clean up 3").click();
  assert.equal(await dialog.getByRole("checkbox").count(), 3);
  assert(await fits(dialog));
  await shot("phone-clean-up");
  await page.keyboard.press("Escape");
  await main.getByLabel("topic/one").check();
  await main.getByLabel("No branch · bbbbbbb").check();
  await main.getByLabel("topic/gone").check();
  assert(await fits(main));
  await shot("phone");

  // Another device is first, so the dialog says why nothing starts.
  await button("Remove 3 worktrees").click();
  instead = (route) => {
    start([wanted("long", "c")]);
    return route.fulfill({ status: 409, json: { error: busy } });
  };
  await button("Confirm removal").click();
  await dialog.getByRole("alert").getByText(busy).waitFor();
  await dialog.getByText("Remove 3 worktrees?").waitFor();
  await disabled("Confirm removal").waitFor();
  assert(await fits(dialog));
  await shot("phone-refused");
  list = {
    ...list,
    worktrees: list.worktrees.filter((w) => w.id !== "/work/long"),
  };
  progress({ state: "removed" });
  await page.getByText("1 of 1 worktree removed").waitFor();
  await button("Confirm removal").click();
  await states(mac, { one: "Removing…", two: "Waiting", gone: "Waiting" });
  await result("two").getByText("No branch · bbbbbbb").waitFor();

  // The page is closed during the removal, and opens when it is over.
  await page.reload();
  await states(mac, { one: "Removing…", two: "Waiting", gone: "Waiting" });
  await page.close();
  progress(
    { state: "removed", freed: 2e9 },
    { state: "kept", reason },
    { state: "removed" },
  );
  const back = partsOf(await context.newPage());
  await back.page.setViewportSize({ width: 390, height: 844 });
  await back.page.goto("https://phone.test/#worktrees");
  await states(back, { one: "Removed", two: "Kept", gone: "Removed" });
  await back.result("two").getByText(reason).waitFor();
  await back.main.getByText("About 2 GB freed.").waitFor();
  assert(await fits(back.main));
  await back.shot("phone-result");
  assert.equal(sent.length, 2);

  // It was locked for a while. The page reads at once what happened since.
  start([wanted("one", "a")]);
  await back.page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true })),
  );
  await states(back, { one: "Removing…" });
  console.log("a removal needs one confirmation, and every device sees it");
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
      "Waiting\n2",
      "In progress\n6",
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
  // Those of a pull request that can be merged stay until then.
  await inGroup("Waiting", "review/search-note");
  await inGroup("In progress", "ui/privacy", "review/privacy", "search-note");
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
  assert.equal(await map.locator(".worktree b").count(), 21);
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
  assert(await button("Clean up 4").isDisabled());
  // The demo works without the page that asked, too.
  await button("Reviews").click();
  await page.getByText("Demo · 4 of 5 worktrees removed").waitFor();
  await button("Worktrees").click();
  const result = map
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: /^Result/ }) });
  assert.equal(await result.getByText("Removed", { exact: true }).count(), 4);
  await result
    .locator(".row")
    .filter({ hasText: "ui/tab-colors" })
    .getByText("It has a new file that is not committed.")
    .waitFor();
  await group("Safe to remove").waitFor({ state: "detached" });
  await group("In progress").getByText("ui/tab-colors").waitFor();
  await shot("worktrees-result-dark");
  await narrow();
  assert(await fits(map));
  await shot("worktrees-result-mobile");
  await wide();
  await button("Light mode").click();
  await shot("worktrees-result-light");
  await button("Dismiss").click();
  await result.waitFor({ state: "detached" });
  await page.reload();
  await group("Safe to remove").getByLabel("Select all").check();
  await shot("worktrees-light");
  await button("Remove 4 worktrees").click();
  await shot("worktrees-confirm-light");
  await page.keyboard.press("Escape");
});
