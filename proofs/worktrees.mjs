import assert from "node:assert/strict";
import { prove } from "./lib/demo.mjs";
import { later, tools } from "./lib/page.mjs";

// The owner selects, keeps and cleans on one screen. A new check of the list never
// selects, never hides what a removal did, and never brings back an old mark. Ducky
// works on a removal without the page, and every device sees it.
const worktree = (name, digit, more = {}) => ({
  id: "/work/" + name,
  title: "Task " + name,
  project: "App",
  sourceIds: ["/work/app"],
  main: false,
  branch: "ducky/" + name + "-4b629593-716a-428b-9761-54e93e183073",
  head: digit.repeat(40),
  group: "safe",
  kept: false,
  reason: "task-complete",
  removable: true,
  activeAt: "2026-01-31T10:00:00Z",
  files: 0,
  commits: 0,
  agents: [],
  ...more,
});
const stays = { reason: undefined, removable: false };
const snapshot = {
  ...{ agents: [], prs: [], issues: [], tasks: [], projects: [] },
  ...{ sources: [], errors: {}, csrf: "proof" },
};
// What the page sends about each worktree.
const wanted = ({ id, title, project, taskIds, branch, head, ...more }) =>
  JSON.parse(
    JSON.stringify({
      ...{ id, title, project, taskIds, branch, head },
      ...{ group: more.group, reason: more.reason },
      ...{ activeAt: more.activeAt, manager: more.manager },
    }),
  );
const busy =
  "Ducky is already removing worktrees. Wait for the result, then try again.";
const long =
  "Make the list of worktrees readable for somebody who never used Git, also when the title of a task goes on and on";

await prove(async ({ page, base, shot }) => {
  let rows = [
    worktree("one", "a", { manager: "paseo" }),
    worktree("two", "b", { title: long, reason: "pr-merged" }),
    worktree("three", "c", { reason: "inactive" }),
    worktree("risk", "d", { ...stays, group: "risk", files: 3, commits: 2 }),
    worktree("file", "d", { ...stays, group: "risk", files: 1 }),
    worktree("unknown", "e", {
      ...{ ...stays, group: "unknown" },
      note: "It is locked in Git. Run git worktree unlock first.",
    }),
    worktree("gone", "f", {
      ...{ group: "missing", reason: undefined, files: undefined },
    }),
    worktree("lost", "1", {
      ...{ ...stays, group: "missing", files: undefined },
      note: "It has staged changes that are in no commit. Run git worktree repair or restore its folder first.",
    }),
    worktree("recent", "2", { ...stays, group: "active", files: 2 }),
    worktree("review", "3", {
      ...{ ...stays, group: "waiting" },
      pr: {
        number: 16,
        title: "Sample pull request",
        url: "https://github.com/example/app/pull/16",
      },
    }),
    worktree("main", "4", {
      ...{ ...stays, group: "kept", main: true },
      note: "It is the main checkout.",
    }),
  ];
  let errors = [];
  let sizes = { "/work/one": 96e6, "/work/two": null };
  let online = true;
  let reads = 0;
  let asked = [];
  // Checks wait here when the proof sets it. An answer is made when the check starts.
  let gate;
  const sent = [];
  // The last removal. The proof moves it forward.
  let run = null;
  const start = ({ place, worktrees }) => {
    run = {
      ...{ id: crypto.randomUUID(), place },
      results: worktrees.map((worktree, i) => ({
        worktree,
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
  // What Ducky does with the next removal or dismissal, when it is not the usual answer.
  let instead;
  let refusal;
  const serve = (area) =>
    area.route("**/*", async (route) => {
      const request = route.request();
      const { origin, hostname, pathname, search } = new URL(request.url());
      // The same page under another host name, like on a paired device.
      if (origin !== base && hostname !== "phone.test") return route.abort();
      if (!pathname.startsWith("/api/"))
        return route.fulfill({
          response: await route.fetch({
            url: base + pathname,
            headers: { host: new URL(base).host },
          }),
        });
      if (pathname === "/api/worktrees/keep") {
        const { id, kept } = request.postDataJSON();
        sent.push([pathname, { id, kept }]);
        if (refusal)
          return route.fulfill({ status: 409, json: { error: refusal } });
        rows = rows.map((w) => (w.id === id ? { ...w, kept } : w));
        return route.fulfill({ json: { ok: true } });
      }
      if (request.method() === "POST") {
        const value = request.postDataJSON();
        sent.push([pathname, value]);
        if (instead) {
          const answer = instead;
          instead = undefined;
          return answer(route, value);
        }
        if (pathname.endsWith("dismiss")) run = null;
        else start(value);
        return route.fulfill({ json: run ?? { ok: true } });
      }
      if (pathname === "/api/worktrees/run")
        return route.fulfill({ json: run });
      if (pathname === "/api/worktrees") {
        reads++;
        const json = { worktrees: rows, errors };
        if (gate) return gate.push(() => route.fulfill({ json }));
        return online
          ? route.fulfill({ json })
          : route.fulfill({ status: 502, json: { error: "Proof." } });
      }
      if (pathname === "/api/worktrees/sizes") {
        asked.push(search);
        return route.fulfill({
          json: {
            sizes: { ...sizes, ...(search && { "/work/risk": 7e8 }) },
            measuring: false,
          },
        });
      }
      if (pathname === "/api/update")
        return route.fulfill({ status: 404, json: {} });
      return route.fulfill({ json: snapshot });
    });
  await serve(page);

  const screen = (page) => {
    const { map, button } = tools(page);
    const section = (name) =>
      map.locator(".section").filter({
        has: page.getByRole("heading", { name: new RegExp("^" + name) }),
      });
    return {
      map,
      button,
      section,
      ready: section("Ready to clean"),
      look: section("Needs a look"),
      use: section("In use"),
      heading: (name) =>
        map.getByRole("heading", { name: new RegExp("^" + name) }),
      row: (name) =>
        map
          .locator(".row.worktree:has(summary)")
          .filter({ hasText: "/work/" + name }),
      box: (title) => map.getByRole("checkbox", { name: title, exact: true }),
      all: map.getByRole("checkbox", { name: /^Select all/ }),
      bar: map.locator(".confirm"),
    };
  };
  const view = screen(page);
  const { map, button, ready, look, use, heading, row, box, all, bar } = view;
  const checked = () => map.getByRole("checkbox", { checked: true }).count();
  const numbers = async () =>
    (await map.getByRole("heading", { level: 2 }).allInnerTexts()).map((t) =>
      t.replace("\n", " "),
    );
  const until = async (check, what) => {
    for (let i = 0; !(await check()); i++) {
      assert(i < 100, what);
      await page.waitForTimeout(50);
    }
  };
  const shows = async (expected) => {
    for (let i = 0; i < 60; i++) {
      if (String(await numbers()) === String(expected)) return;
      await page.waitForTimeout(50);
    }
    assert.deepEqual(await numbers(), expected);
  };
  const change = (name, more) => {
    rows = rows.map((w) => (w.id === "/work/" + name ? { ...w, ...more } : w));
  };
  const refresh = async () => {
    const before = reads;
    await button("Refresh").click();
    await until(() => reads > before, "The page did not check again.");
  };
  // Other pages do not ask for the list, and a failure is not an empty list.
  await page.goto(base);
  await heading("Overview").waitFor();
  assert.equal(reads, 0);
  online = false;
  await button("Worktrees").click();
  await map.getByRole("alert").getByText("Cannot check").waitFor();
  assert.equal(await map.locator(".section").count(), 0);
  online = true;
  await button("Retry").click();
  await ready.waitFor();
  assert.equal(await map.getByRole("alert").count(), 0);

  // Three sections, the last two closed, and nothing selected.
  await shows(["Ready to clean 3", "Needs a look 5", "In use 3"]);
  assert(await row("one").isVisible());
  assert(!(await row("risk").isVisible()));
  assert(!(await row("main").isVisible()));
  assert.equal(await checked(), 0);
  assert.equal(await bar.count(), 0);
  // The details are closed, and only the first section is measured.
  assert(!(await row("one").getByText("/work/one").isVisible()));
  await row("one").getByText("96 MB").waitFor();
  await row("two").getByText("Size unknown").waitFor();
  assert(asked.length && asked.every((search) => search === ""));
  await row("one").getByText("App · Task complete").waitFor();
  await row("one").getByText("Details", { exact: true }).click();
  for (const text of ["/work/one", /^ducky\/one-/, "aaaaaaa", "Paseo"])
    assert(await row("one").getByText(text, { exact: true }).isVisible());

  // One click opens a section, and each row says why it is there.
  await heading("Needs a look").click();
  for (const [name, text] of [
    [
      "risk",
      "App · 3 files are not committed and 2 commits are not on GitHub. Commit and push them, or discard them if you do not need them.",
    ],
    [
      "file",
      "App · 1 file is not committed. Commit and push it, or discard it if you do not need it.",
    ],
    ["unknown", "App · It is locked in Git. Run git worktree unlock first."],
    [
      "gone",
      /Git still lists it\. Select it to forget it, or run git worktree/,
    ],
    ["lost", /It has staged changes .* restore its folder first\./],
  ])
    await row(name).getByText(text).waitFor();
  await row("risk").getByText("700 MB").waitFor();
  assert.equal(asked.at(-1), "?all");
  assert.equal(
    await row("gone")
      .getByText(/size|MB/i)
      .count(),
    0,
  );
  await heading("In use").click();
  for (const [name, text] of [
    [
      "recent",
      "App · There was activity in the last seven days. 2 files are not committed. Commit and push them, or discard them if you do not need them.",
    ],
    ["review", "App · Its pull request #16 is open."],
    ["main", "App · It is the main checkout."],
  ])
    await row(name).getByText(text).waitFor();
  // Only what Ducky can remove has a checkbox.
  assert.equal(await look.getByRole("checkbox").count(), 1);
  assert.equal(await use.getByRole("checkbox").count(), 0);

  // Select all never takes a missing folder, and a second click clears it.
  await all.check();
  assert.equal(await checked(), 4);
  assert(!(await box("Task gone").isChecked()));
  await bar.getByText("3 selected · 96 MB").waitFor();
  await bar
    .getByText("The total is partial, because 2 sizes are not")
    .waitFor();
  await bar
    .getByText(
      /Everything in these folders is deleted, with the files that Git ignores.*Paseo and Orca close.*The branches stay\./,
    )
    .waitFor();
  await shot("selected-dark");
  await all.click();
  assert.equal(await checked(), 0);
  assert.equal(await bar.count(), 0);

  // With a filter, it only covers the rows on screen.
  const filter = map.getByRole("searchbox");
  await box("Task one").check();
  await filter.fill("task three");
  assert.equal(await map.getByText("Select all 1").count(), 1);
  await all.check();
  await bar.getByText("2 selected").waitFor();
  await bar.getByText("The filter hides 1 of them.").waitFor();
  await all.click();
  await bar.getByText("1 selected").waitFor();
  await filter.fill("nothing like this");
  await ready.getByText("No worktree here matches the filter.").waitFor();
  for (const [text, count] of [
    ["ducky/three", 1],
    ["/work/two", 1],
    ["sample pull request", 1],
    ["needs a look", 5],
    ["app", 11],
  ]) {
    await filter.fill(text);
    assert.equal(await map.locator(".worktree b").count(), count, text);
  }
  await filter.clear();
  await box("Task gone").check();
  await bar.getByText("Git forgets the one whose folder is missing.").waitFor();
  await button("Clean up 2 worktrees").waitFor();
  await button("Clear").click();
  assert.equal(await checked(), 0);

  // A failed check and a new one keep the selection. A row that is not ready any more
  // leaves it for good, and the page says so.
  await box("Task one").check();
  await box("Task three").check();
  online = false;
  await refresh();
  await map.getByText("Showing the last check.").waitFor();
  assert.equal(await checked(), 2);
  await shot("failed");
  online = true;
  errors = [{ project: "Notes", reason: "Its folder cannot be read." }];
  change("three", { ...stays, group: "active" });
  await button("Retry").click();
  await map.getByText("Notes · Its folder cannot be read.").waitFor();
  const message =
    "Task three left the selection, because it is no longer ready to clean.";
  await map.getByRole("status").getByText(message).waitFor();
  assert(await box("Task one").isChecked());
  await button("Clean up 1 worktree").waitFor();
  await shot("left-selection");
  errors = [];
  change("three", { group: "safe", reason: "inactive", removable: true });
  await refresh();
  await box("Task three").waitFor();
  assert(!(await box("Task three").isChecked()));
  await map.getByText(message).waitFor();

  // Keep moves a row and takes it out of the selection, without a new check.
  let before = reads;
  await map.getByRole("button", { name: "Keep · Task one" }).click();
  await page.getByText("Kept. Find it under In use.").waitFor();
  await use.locator(".row").filter({ hasText: "Kept by you" }).waitFor();
  await shows(["Ready to clean 2", "Needs a look 5", "In use 4"]);
  assert.equal(await map.getByText("left the selection").count(), 0);
  assert.equal(await bar.count(), 0);
  assert.equal(reads, before);
  assert.deepEqual(sent, [
    ["/api/worktrees/keep", { id: "/work/one", kept: true }],
  ]);
  await map.getByText("Select all 2").waitFor();
  // A kept one also says what is not pushed.
  const reflog = "Some commits are only in its history.";
  for (const [note, text] of [
    [
      undefined,
      "App · Kept by you. 1 file is not committed and 1 commit is not on GitHub. Commit and push them, or discard them if you do not need them.",
    ],
    [reflog, "App · Kept by you. " + reflog],
  ]) {
    change("one", { files: 1, commits: 1, note });
    await refresh();
    await row("one").getByText(text, { exact: true }).waitFor();
  }
  change("one", { files: 0, commits: 0, note: undefined });
  await page.reload();
  await shows(["Ready to clean 2", "Needs a look 5", "In use 4"]);
  await heading("In use").click();

  // A check that began before the mark does not undo it.
  gate = [];
  await button("Refresh").click();
  await until(() => gate.length === 1, "The page did not check again.");
  await button("Stop keeping · Task one").click();
  await page
    .getByText("Not kept any more. Find it under Ready to clean.")
    .waitFor();
  await until(() => gate.length === 2, "The page did not start a new check.");
  const [old, latest] = gate;
  gate = undefined;
  await old();
  await page.waitForTimeout(300);
  await shows(["Ready to clean 3", "Needs a look 5", "In use 3"]);
  await latest();
  await page.waitForTimeout(300);
  await shows(["Ready to clean 3", "Needs a look 5", "In use 3"]);

  // A refusal changes nothing.
  refusal = "Git does not list this worktree. Refresh the page.";
  await button("Keep · Task one").click();
  await page.getByText(refusal).waitFor();
  await shows(["Ready to clean 3", "Needs a look 5", "In use 3"]);
  refusal = undefined;

  // A double click starts one cleanup, and there is no other window.
  await heading("Needs a look").click();
  await all.check();
  await box("Task gone").check();
  sent.length = 0;
  before = reads;
  await button("Clean up 4 worktrees").dblclick();
  assert.equal(await page.getByRole("dialog").count(), 0);
  await bar.getByText("Removing 1 of 4…").waitFor();
  assert(await button("Clean up 4 worktrees").isDisabled());
  await row("one").getByText("Removing…").waitFor();
  assert.equal(await map.getByText("Waiting", { exact: true }).count(), 3);
  assert.equal(await map.getByRole("checkbox").count(), 0);
  assert.equal(await map.getByRole("button", { name: /^Keep/ }).count(), 0);
  await shows(["Ready to clean 0", "Needs a look 4", "In use 3"]);
  await shot("removing");

  // It goes on when another page opens.
  await button("Reviews").click();
  const chosen = ["one", "two", "three", "gone"].map((name) =>
    wanted(rows.find((w) => w.id === "/work/" + name)),
  );
  const reason = "It has 1 file that is not committed.";
  const unsure = "Ducky cannot tell if the folder is gone.";
  rows = rows.filter((w) => !["/work/one", "/work/gone"].includes(w.id));
  change("two", { ...stays, group: "risk", files: 1 });
  progress(
    { state: "removed", freed: 1_500_000_000 },
    { state: "stayed", reason },
    { state: "unconfirmed", reason: unsure },
    { state: "removed" },
  );
  await later(page.getByText("2 of 4 worktrees removed"));
  // One request has them all, however fast the owner clicks.
  assert.deepEqual(sent, [
    ["/api/worktrees/remove", { place: {}, worktrees: chosen }],
  ]);

  // Each row stays where it was, once, also when the new list has it elsewhere.
  await button("Worktrees").click();
  const line =
    "2 worktrees removed, 1 stayed, 1 not confirmed. About 1.5 GB freed.";
  await map.getByRole("status").getByText(line).waitFor();
  await until(() => reads > before, "The page did not check again.");
  await page.waitForTimeout(300);
  await shows(["Ready to clean 0", "Needs a look 4", "In use 3"]);
  await ready.getByText("No worktree is ready to clean.").waitFor();
  assert.deepEqual(await ready.locator("b").allInnerTexts(), [
    "Task one",
    long,
    "Task three",
  ]);
  await row("one").getByText("Removed", { exact: true }).waitFor();
  await row("two").getByText("Not removed", { exact: true }).waitFor();
  await row("two")
    .getByText("App · " + reason)
    .waitFor();
  await row("three").getByText("Not confirmed", { exact: true }).waitFor();
  await row("three").getByText(unsure).waitFor();
  await heading("Needs a look").click();
  assert.equal(await look.getByText(long).count(), 0);
  await row("gone").getByText("Removed", { exact: true }).waitFor();
  await shot("result");
  // It is still there after a reload, but it is not news any more.
  await page.reload();
  await map.getByRole("status").getByText(line).waitFor();
  await row("two").getByText("Not removed", { exact: true }).waitFor();
  assert.equal(await page.getByText("2 of 4 worktrees removed").count(), 0);
  instead = (route) => route.abort();
  await button("Dismiss").click();
  await page.getByText("Ducky did not answer. Try again.").waitFor();
  await map.getByText(line).waitFor();
  const { id } = run;
  await button("Dismiss").click();
  await map.getByText(line).waitFor({ state: "detached" });
  assert.deepEqual(sent.at(-1), ["/api/worktrees/dismiss", { id }]);
  await heading("Needs a look").click();
  await shows(["Ready to clean 1", "Needs a look 5", "In use 3"]);
  await look.getByText(long).waitFor();

  // Only with the keyboard: keep one, select the other, and confirm.
  rows = [
    worktree("one", "a"),
    worktree("two", "b", { title: long }),
    worktree("three", "c"),
  ];
  sent.length = 0;
  await page.reload();
  await shows(["Ready to clean 3", "Needs a look 0", "In use 0"]);
  const press = async (...keys) => {
    for (const key of keys) await page.keyboard.press(key);
  };
  const focused = () =>
    page.evaluate(() => {
      const el = document.activeElement;
      if (el === document.body) return "";
      return (
        el.getAttribute("aria-label") ??
        el.labels?.[0]?.textContent ??
        el.textContent
      );
    });
  await filter.focus();
  await press("Tab");
  assert.match(await focused(), /^Ready to clean/);
  await press("Tab", "Tab", "Tab");
  assert.equal(await focused(), "Keep · Task one");
  await press("Enter");
  await page.getByText("Kept. Find it under In use.").waitFor();
  // The focus goes to the row that takes its place.
  await until(
    async () => (await focused()) === "Keep · " + long,
    "The focus is lost.",
  );
  await press("Shift+Tab", "Space");
  assert.equal(await focused(), long);
  await bar.getByText("1 selected").waitFor();
  // Its details open and close too.
  await press("Tab", "Tab", "Enter");
  assert(await row("two").getByText("/work/two").isVisible());
  await press("Enter");
  // The last row, its Keep and its details, then the closed sections and the bar.
  for (let i = 0; (await focused()) !== "Clean up 1 worktree"; i++) {
    assert(i < 9, "The bar cannot be reached with Tab.");
    await press("Tab");
  }
  await press("Enter");
  await bar.getByText("Removing 1 of 1…").waitFor();
  progress({ state: "removed" });
  await later(
    map.getByText(/1 worktree removed, 0 stayed\. Ducky did not measure/),
  );
  await until(
    async () => /Dismiss/.test(await focused()),
    "The focus is not on the result.",
  );
  await press("Enter");
  await until(
    async () => !(await button("Dismiss").count()),
    "The result stays.",
  );
  await heading("In use").focus();
  assert.deepEqual(
    sent.map(([path]) => path.split("/").at(-1)),
    ["keep", "remove", "dismiss"],
  );

  // The last Keep leaves the focus on its section.
  rows = [worktree("one", "a")];
  await page.reload();
  await button("Keep · Task one").press("Enter");
  await until(
    async () => /^Ready to clean/.test(await focused()),
    "The focus is lost.",
  );
  await ready.getByText("No worktree is ready to clean.").waitFor();

  // A task selects its own at first, but not again while it removes them.
  rows = [worktree("one", "a", { taskIds: ["123"] }), worktree("two", "b")];
  sent.length = 0;
  await refresh();
  await shows(["Ready to clean 2", "Needs a look 0", "In use 0"]);
  const visit = (hash) => page.evaluate((hash) => (location.hash = hash), hash);
  await visit("#worktrees/task/123");
  await shows(["Ready to clean 1", "Needs a look 0", "In use 0"]);
  await button("Clean up 1 worktree").click();
  await button("Reviews").click();
  await visit("#worktrees/task/123");
  await bar.getByText("Removing 1 of 1…").waitFor();
  progress({ state: "stayed", reason });
  await later(map.getByText("0 worktrees removed, 1 stayed."));
  assert.equal(await bar.count(), 0);
  rows = rows.slice(1);
  await refresh();
  await button("Reviews").click();
  await visit("#worktrees/task/123");
  await row("one").getByText("Not removed", { exact: true }).waitFor();
  await page.waitForTimeout(300);
  assert.equal(await bar.count(), 0);
  assert.equal(await map.getByText("left the selection").count(), 0);

  // The page says where it is, also to somebody who did not start it.
  await button("Worktrees").click();
  await map
    .getByText("The result of the last removal is in the list of a task.")
    .waitFor();
  await button("Open it").click();
  await map.getByText("0 worktrees removed, 1 stayed.").waitFor();
  assert(page.url().endsWith("#worktrees/task/123"));

  // A paired device can do the same.
  run = null;
  rows = [
    worktree("one", "a", { title: long }),
    worktree("two", "b", { branch: undefined }),
    worktree("three", "c"),
    worktree("gone", "d", { group: "missing", reason: undefined }),
  ];
  sent.length = 0;
  const phones = await page
    .context()
    .browser()
    .newContext({
      viewport: { width: 390, height: 844 },
      serviceWorkers: "block",
    });
  await phones.clock.install();
  await serve(phones);
  const open = async (hash) => {
    const phone = await phones.newPage();
    phone.setDefaultTimeout(5000);
    await phone.goto("https://phone.test/" + hash);
    return { phone, ...screen(phone) };
  };
  const fits = ({ map }) =>
    map.evaluate((el) => el.scrollWidth <= el.clientWidth);
  const small = await open("#worktrees");
  const { phone } = small;
  await small.heading("Needs a look").click();
  await small.row("gone").getByText("Select it to forget it").waitFor();
  await small.button("Keep · " + long).click();
  await phone.getByText("Kept. Find it under In use.").waitFor();
  await small.heading("In use").click();
  await small.button("Stop keeping · " + long).click();
  await small.button("Keep · " + long).waitFor();
  assert(await fits(small));

  // Nobody answers, and nothing started. The owner can ask again.
  await small.box("Task two").check();
  const unknown = "Ducky did not answer. If the removal started, it shows here";
  sent.length = 0;
  instead = (route) => route.abort();
  await small.button("Clean up 1 worktree").click();
  await phone.getByText(unknown).waitFor();
  await small.bar.getByText("1 selected").waitFor();
  assert(await small.box("Task two").isChecked());
  // Another device is first. The page says so and keeps the selection.
  instead = (route) => {
    start({ place: {}, worktrees: [wanted(rows[2])] });
    return route.fulfill({ status: 409, json: { error: busy } });
  };
  await small.button("Clean up 1 worktree").click();
  await phone.getByText(busy).waitFor();
  await small.row("three").getByText("Removing…").waitFor();
  assert(await small.button("Clean up 1 worktree").isDisabled());
  assert(await fits(small));
  await phone.screenshot({
    path: "proofs/output/worktrees/phone-refused.png",
  });
  rows = rows.filter((w) => w.id !== "/work/three");
  progress({ state: "removed" });
  await later(phone.getByText("1 of 1 worktree removed"));
  assert(await small.box("Task two").isChecked());
  await small.box("Task gone").check();
  // Nobody answers, but it started. The owner cannot ask twice.
  instead = (route, value) => {
    start(value);
    return route.abort();
  };
  await small.button("Clean up 2 worktrees").click();
  await small.bar.getByText("Removing 1 of 2…").waitFor();
  assert(await small.button("Clean up 2 worktrees").isDisabled());
  assert.equal(sent.length, 3);

  // It continues when the page closes, and on a device that did not ask for it.
  await visit("#worktrees");
  await page.reload();
  await row("two").getByText("Removing…").waitFor();
  await phone.close();
  progress({ state: "removed", freed: 2e9 }, { state: "removing" });
  await later(row("two").getByText("Removed", { exact: true }));
  await bar.getByText("Removing 2 of 2…").waitFor();
  rows = rows.slice(0, 1);
  progress({}, { state: "removed" });
  await later(page.getByText("2 of 2 worktrees removed"));
  const back = await open("#worktrees");
  await back.map
    .getByText("2 worktrees removed, 0 stayed. About 2 GB freed.")
    .waitFor();
  await back.row("two").getByText("Removed", { exact: true }).waitFor();
  assert(await fits(back));
  await back.phone.screenshot({
    path: "proofs/output/worktrees/phone-result.png",
  });
  // It was locked for a while. The page reads at once what happened since.
  start({ place: {}, worktrees: [wanted(rows[0])] });
  await back.phone.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true })),
  );
  await back.row("one").getByText("Removing…").waitFor();
  await phones.close();
});
