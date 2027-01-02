import assert from "node:assert/strict";
import { missed, tryAgain } from "./lib/clicks.mjs";
import { prove } from "./lib/demo.mjs";
import { later, tools } from "./lib/page.mjs";
import { snapshot, stays, worktree } from "./lib/worktrees.mjs";

// The owner selects, keeps and cleans on one screen. A new check of the list never
// selects, and never brings back an old mark or a worktree that is gone. A row leaves
// when its worktree is removed, and stays with its reason when it is not. Ducky works on a
// removal without the page, and every device sees it.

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
  // Only when the page asks for all.
  const others = { "/work/risk": 7e8, "/work/new": 4e6, "/work/newer": 5e6 };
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
  // The page shows the first step at the click, before Ducky has the request.
  const begins = async (text) => {
    await bar.getByText(text).waitFor();
    await until(
      () => run?.results.some((r) => r.state === "removing"),
      "Ducky did not get the removal.",
    );
  };
  // What Ducky knows without a wait, once the proof sets it. Its answers wait like those
  // of the list.
  let known;
  let held;
  const gone = (...names) => {
    rows = rows.filter((w) => !names.includes(w.id.slice("/work/".length)));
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
      if (pathname === "/api/page/keep-worktree") {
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
        if (pathname.endsWith("/dismiss-removal")) run = null;
        else start(value);
        return route.fulfill({ json: run ?? { ok: true } });
      }
      if (pathname === "/api/page/worktree-run")
        return route.fulfill({ json: run });
      if (pathname === "/api/page/worktree-check" && known) {
        const json = {
          list: { worktrees: rows, errors: [] },
          checking: false,
          sizes: { sizes: {}, measuring: false },
        };
        if (held) return held.push(() => route.fulfill({ json }));
        return route.fulfill({ json });
      }
      if (pathname === "/api/page/worktrees") {
        reads++;
        const json = { worktrees: rows, errors };
        if (gate) return gate.push(() => route.fulfill({ json }));
        return online
          ? route.fulfill({ json })
          : route.fulfill({ status: 502, json: { error: "Proof." } });
      }
      if (pathname === "/api/page/worktree-sizes") {
        asked.push(search);
        return route.fulfill({
          json: {
            sizes: { ...sizes, ...(search && others) },
            measuring: false,
          },
        });
      }
      if (pathname === "/api/page/update")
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
  assert.equal(asked.at(-1), "?all=1");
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
    "Task three left the selection, because it changed since you selected it.";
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
    ["/api/page/keep-worktree", { id: "/work/one", kept: true }],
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
  await begins("Removing 1 of 4…");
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
    ["/api/page/remove-worktrees", { place: {}, worktrees: chosen }],
  ]);

  // The ones that are gone have no row. The others stay where they were, once, also when
  // the new list has them elsewhere.
  await button("Worktrees").click();
  const line =
    "2 worktrees removed, 1 stayed, 1 not confirmed. About 1.5 GB freed.";
  await map.getByRole("status").getByText(line).waitFor();
  await until(() => reads > before, "The page did not check again.");
  await page.waitForTimeout(300);
  await shows(["Ready to clean 0", "Needs a look 4", "In use 3"]);
  await ready.getByText("No worktree is ready to clean.").waitFor();
  assert.deepEqual(await ready.locator("b").allInnerTexts(), [
    long,
    "Task three",
  ]);
  await row("two").getByText("Not removed", { exact: true }).waitFor();
  await row("two")
    .getByText("App · " + reason)
    .waitFor();
  await row("three").getByText("Not confirmed", { exact: true }).waitFor();
  await row("three").getByText(unsure).waitFor();
  await heading("Needs a look").click();
  assert.equal(await look.getByText(long).count(), 0);
  assert.equal(await row("gone").count(), 0);
  // Their titles are closed at first, and no screen reader reads them all.
  const titles = map.locator(".cleanup li");
  assert.equal(await titles.count(), 2);
  assert(!(await titles.first().isVisible()));
  await shot("result");
  await map.getByText("Show the removed worktrees").click();
  assert(await titles.last().isVisible());
  assert.deepEqual(await titles.allInnerTexts(), ["Task one", "Task gone"]);
  assert.equal(
    await map.getByRole("status").filter({ hasText: "Task one" }).count(),
    0,
  );
  await shot("result-titles");
  // It is still there after another page and after a reload, because some stayed. But it
  // is not news any more.
  await button("Reviews").click();
  await button("Worktrees").click();
  await map.getByText(line).waitFor();
  await row("three").getByText("Not confirmed", { exact: true }).waitFor();
  assert.equal(sent.length, 1);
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
  assert.deepEqual(sent.at(-1), ["/api/page/dismiss-removal", { id }]);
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
  await begins("Removing 1 of 1…");
  gone("two");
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
    ["keep-worktree", "remove-worktrees", "dismiss-removal"],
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

  // A row leaves as soon as it is removed. The others wait in their place, the ones on
  // screen do not move, and the focus goes to the next row.
  rows = Array.from({ length: 30 }, (_, i) => worktree("row-" + (i + 10), "a"));
  await refresh();
  await shows(["Ready to clean 30", "Needs a look 0", "In use 0"]);
  for (const name of [10, 11, 12, 20, 21])
    await box("Task row-" + name).check();
  await button("Clean up 5 worktrees").click();
  await begins("Removing 1 of 5…");
  await shows(["Ready to clean 25", "Needs a look 0", "In use 0"]);
  gate = [];
  await button("Refresh").click();
  await until(() => gate.length, "The page did not check again.");
  const details = (name) => row(name).getByText("Details", { exact: true });
  const focusIn = (name) =>
    row(name).evaluate((el) => el.contains(document.activeElement));
  const placeOf = async (name) => (await row(name).boundingBox()).y;
  await details("row-20").focus();
  const place = await placeOf("row-22");
  gone("row-10");
  progress({ state: "removed" }, { state: "removing" });
  await later(row("row-10"), { state: "hidden" });
  await row("row-11").getByText("Removing…").waitFor();
  await row("row-12").getByText("Waiting", { exact: true }).waitFor();
  await bar.getByText("Removing 2 of 5…").waitFor();
  assert(Math.abs((await placeOf("row-22")) - place) < 1);
  // At the end of the page, nothing could move.
  assert(
    await map.evaluate(
      (el) =>
        el.scrollTop > 100 &&
        el.scrollTop + el.clientHeight < el.scrollHeight - 100,
    ),
  );
  assert(await focusIn("row-20"));
  // An answer that was asked for before the removal does not bring it back.
  await gate.shift()();
  gate = undefined;
  await page.waitForTimeout(300);
  assert.equal(await row("row-10").count(), 0);
  await shows(["Ready to clean 25", "Needs a look 0", "In use 0"]);
  await shot("row-left");
  gone("row-11", "row-12", "row-20");
  const removed = { state: "removed" };
  progress(removed, removed, removed, removed, { state: "removing" });
  await later(row("row-20"), { state: "hidden" });
  assert(await focusIn("row-21"));
  // The owner can look at something else than the row that has the focus.
  await map.evaluate((el) => el.scrollTo(0, 0));
  // One that is made again at the same path is there with the next answer, and stays when
  // the page reads the same result again.
  gone("row-21");
  rows = [worktree("row-10", "b"), ...rows];
  progress(removed, removed, removed, removed, removed);
  await later(row("row-21"), { state: "hidden" });
  assert(await focusIn("row-22"));
  assert.equal(await map.evaluate((el) => el.scrollTop), 0);
  await row("row-10").waitFor();
  const read = page.waitForEvent("requestfinished", {
    predicate: (r) => r.url().endsWith("/api/page/worktree-run"),
  });
  await page.clock.runFor(16000);
  await read;
  await page.waitForTimeout(300);
  await shows(["Ready to clean 26", "Needs a look 0", "In use 0"]);

  // When every one is removed, the line goes away after the owner leaves.
  const all5 = "5 worktrees removed, 0 stayed.";
  const dismissals = () =>
    sent.filter(([path]) => path.endsWith("/dismiss-removal"));
  await map.getByText(all5).waitFor();
  assert.equal(dismissals().length, 1);
  sent.length = 0;
  let last = run.id;
  await button("Reviews").click();
  await until(() => sent.length, "The page did not dismiss it.");
  assert.deepEqual(sent, [["/api/page/dismiss-removal", { id: last }]]);
  await button("Worktrees").click();
  await row("row-10").waitFor();
  assert.equal(await map.getByText(all5).count(), 0);
  await button("Reviews").click();
  await page.waitForTimeout(300);
  assert.equal(sent.length, 1);

  // It is shown to an owner who left during the removal. The home page counts what is
  // left, also when an earlier answer comes late.
  rows = [worktree("one", "a"), worktree("two", "b"), worktree("three", "c")];
  known = true;
  await button("Worktrees").click();
  await box("Task one").check();
  await box("Task two").check();
  await button("Clean up 2 worktrees").click();
  await begins("Removing 1 of 2…");
  await button("Overview").click();
  const home = (count) =>
    map.getByText(new RegExp(`^${count} worktrees? to remove$`));
  await home(3).waitFor();
  held = [];
  await button("Reviews").click();
  await button("Overview").click();
  await until(() => held.length, "The home page did not ask.");
  gone("one");
  progress(removed, { state: "removing" });
  await later(home(2));
  await held.shift()();
  held = undefined;
  await page.waitForTimeout(300);
  assert.equal(await home(2).count(), 1);
  gone("two");
  progress(removed, removed);
  await later(page.getByText("2 of 2 worktrees removed"));
  await home(1).waitFor();
  known = undefined;
  sent.length = 0;
  await button("Worktrees").click();
  const both = map.getByText("2 worktrees removed, 0 stayed.");
  await both.waitFor();
  assert.equal(sent.length, 0);
  // Ducky does not answer, so it comes back, without a message.
  instead = (route) => route.abort();
  await button("Reviews").click();
  await until(() => sent.length, "The page did not dismiss it.");
  await page.waitForTimeout(300);
  assert.equal(await page.getByText("Ducky did not answer").count(), 0);
  await button("Worktrees").click();
  await both.waitFor();
  // The owner dismisses it and leaves before the answer. One request is enough.
  sent.length = 0;
  const slow = Promise.withResolvers();
  instead = async (route) => {
    await slow.promise;
    run = null;
    return route.fulfill({ json: { ok: true } });
  };
  await button("Dismiss").click();
  await until(() => sent.length, "The page did not dismiss it.");
  await button("Reviews").click();
  await page.waitForTimeout(300);
  slow.resolve();
  await button("Worktrees").click();
  await both.waitFor({ state: "detached" });
  assert.equal(sent.length, 1);

  // How many times the focus moves from now on.
  const countMoves = () =>
    page.evaluate(() => {
      window.moves = 0;
      addEventListener("focusin", () => window.moves++);
    });
  const moves = () => page.evaluate(() => window.moves);
  // The last rows of a section leave together, so the focus goes to its title, at once.
  rows = [worktree("one", "a"), worktree("two", "b")];
  await refresh();
  await all.check();
  await button("Clean up 2 worktrees").click();
  await begins("Removing 1 of 2…");
  await details("one").focus();
  await countMoves();
  rows = [];
  progress(removed, removed);
  await later(both);
  assert.match(await focused(), /^Ready to clean/);
  assert.equal(await moves(), 1);
  await ready.getByText("No worktree is ready to clean.").waitFor();
  await button("Dismiss").click();
  await both.waitFor({ state: "detached" });

  // One that has nothing to lose, but was used in the last 7 days, waits for a choice of
  // the owner. The other rows of In use have no checkbox.
  const lately = { group: "recent", reason: undefined };
  rows = [
    worktree("one", "a"),
    worktree("new", "b", { ...lately, manager: "orca" }),
    worktree("newer", "c", lately),
    worktree("used", "d", { ...stays, group: "active" }),
    worktree("review", "e", { ...stays, group: "waiting" }),
    worktree("kept", "f", { ...lately, kept: true }),
    worktree("main", "1", { ...stays, group: "kept", main: true }),
  ];
  sizes = { "/work/one": 96e6 };
  sent.length = 0;
  await refresh();
  await shows(["Ready to clean 1", "Needs a look 0", "In use 6"]);
  await heading("In use").click();
  await row("new")
    .filter({ hasNotText: "/work/newer" })
    .getByText(
      "App · Nothing to lose, but used in the last 7 days. Last used on Jan 31, 2026.",
      { exact: true },
    )
    .waitFor();
  assert.deepEqual(
    await use
      .getByRole("checkbox")
      .evaluateAll((boxes) => boxes.map((box) => box.id)),
    ["/work/new", "/work/newer"],
  );
  await all.check();
  await bar.getByText("1 selected · 96 MB").waitFor();
  assert.equal(await bar.getByText("from In use").count(), 0);
  await box("Task new").check();
  await bar
    .getByText(
      "1 is from In use, because it was used in the last 7 days. Everything",
    )
    .waitFor();
  await box("Task newer").check();
  await bar
    .getByText("2 are from In use, because they were used in the last 7 days.")
    .waitFor();
  await bar.getByText("3 selected · 105 MB").waitFor();
  await shot("recent-selected");
  // Its size is still known when the section is closed.
  await heading("In use").click();
  await page.waitForTimeout(300);
  await bar.getByText("3 selected · 105 MB").waitFor();
  await heading("In use").click();
  // It leaves the selection when somebody works there again.
  change("newer", { ...stays, group: "active" });
  await refresh();
  await map
    .getByText(
      "Task newer left the selection, because it changed since you selected it.",
    )
    .waitFor();
  assert.equal(await use.getByRole("checkbox").count(), 1);
  const chosenNow = ["one", "new"].map((name) =>
    wanted(rows.find((w) => w.id === "/work/" + name)),
  );
  await button("Clean up 2 worktrees").click();
  await begins("Removing 1 of 2…");
  assert.deepEqual(sent, [
    ["/api/page/remove-worktrees", { place: {}, worktrees: chosenNow }],
  ]);
  assert.equal(sent[0][1].worktrees[1].group, "recent");
  // Ducky checks it again, and the row says why it stays.
  const hour = "It was used in the last hour.";
  gone("one");
  change("new", { ...stays, group: "active" });
  progress(removed, { state: "stayed", reason: hour });
  await later(map.getByText("1 worktree removed, 1 stayed."));
  await use.getByText("App · " + hour, { exact: true }).waitFor();
  await use.getByText("Not removed", { exact: true }).waitFor();
  await button("Reviews").click();
  await button("Worktrees").click();
  await heading("In use").click();
  await use.getByText("App · " + hour, { exact: true }).waitFor();
  await button("Dismiss").click();
  await use.getByText("App · " + hour).waitFor({ state: "detached" });
  assert.equal(sent.length, 2);

  // A task selects its own at first, but not again while it removes them. It never
  // selects a recent one.
  sizes = {};
  rows = [
    worktree("one", "a", { taskIds: ["123"] }),
    worktree("two", "b"),
    worktree("new", "c", { ...lately, taskIds: ["123"] }),
  ];
  sent.length = 0;
  await refresh();
  await shows(["Ready to clean 2", "Needs a look 0", "In use 1"]);
  const visit = (hash) => page.evaluate((hash) => (location.hash = hash), hash);
  // Another list takes the place of this one, so no row gets the focus.
  await details("one").focus();
  await page.evaluate(() => (window.moves = 0));
  await visit("#worktrees/task/123");
  await shows(["Ready to clean 1", "Needs a look 0", "In use 1"]);
  assert.equal(await moves(), 0);
  await button("Clean up 1 worktree").click();
  await button("Reviews").click();
  await visit("#worktrees/task/123");
  await begins("Removing 1 of 1…");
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
  // The page still knows the title of the task when no row is left.
  start({ place: { taskId: "123" }, worktrees: [chosen[0]] });
  run.results[0].worktree.taskIds = ["123"];
  rows = [];
  progress(removed);
  await page.reload();
  await map.getByText("1 worktree removed, 0 stayed.").waitFor();
  await map
    .getByText("Only the worktrees of the task Task one", { exact: true })
    .waitFor();
  // Its result is gone once the owner looks at another list.
  await button("Show all").click();
  await until(() => !run, "The page did not dismiss it.");
  await map.getByText("The result of the last removal").waitFor({
    state: "detached",
  });

  // A paired device can do the same.
  run = null;
  rows = [
    worktree("one", "a", { title: long }),
    worktree("two", "b", { branch: undefined }),
    worktree("three", "c"),
    worktree("gone", "d", { group: "missing", reason: undefined }),
    worktree("new", "e", lately),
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
  await small.box("Task new").check();
  await small.bar.getByText("1 is from In use, because it was").waitFor();
  assert(await fits(small));
  await small
    .row("new")
    .evaluate((el) => el.scrollIntoView({ block: "center" }));
  await phone.screenshot({ path: "proofs/output/worktrees/phone-recent.png" });
  await small.box("Task new").uncheck();

  // Nobody answers, and nothing started. The owner can ask again.
  await small.box("Task two").check();
  const unknown = "Ducky gave no answer about 1 worktree";
  sent.length = 0;
  instead = (route) => route.abort();
  await small.button("Clean up 1 worktree").click();
  await small.map
    .locator(".cleanup > .click-note")
    .getByText(unknown)
    .waitFor();
  await small.bar.getByText("1 selected").waitFor();
  assert(await small.box("Task two").isChecked());
  // Another device is first. The owner left, and a notice leads back to the same selection.
  let left;
  const away = new Promise((resolve) => (left = resolve));
  instead = async (route) => {
    await away;
    start({ place: {}, worktrees: [wanted(rows[2])] });
    return route.fulfill({ status: 409, json: { error: busy } });
  };
  await small.button("Clean up 1 worktree").click();
  await phone.evaluate(() => (location.hash = "reviews"));
  left();
  await missed(phone).getByText(busy).waitFor();
  await tryAgain(missed(phone));
  await small.box("Task two").and(phone.locator(":checked")).waitFor();
  await small.map.locator(".cleanup > .click-note").getByText(busy).waitFor();
  await small.row("three").getByText("Removing…").waitFor();
  assert(await small.button("Clean up 1 worktree").isDisabled());
  assert(await fits(small));
  await phone.screenshot({
    path: "proofs/output/worktrees/phone-refused.png",
  });
  rows = rows.filter((w) => w.id !== "/work/three");
  progress({ state: "removed" });
  await later(phone.getByText("1 of 1 worktree removed"));
  assert.equal(await small.row("three").count(), 0);
  assert(await small.box("Task two").isChecked());
  await small.heading("Needs a look").click();
  await small.box("Task gone").check();
  // Nobody answers, but it started. The owner cannot ask twice.
  instead = (route, value) => {
    start(value);
    return route.abort();
  };
  await small.button("Clean up 2 worktrees").click();
  await small.bar.getByText("Removing 1 of 2…").waitFor();
  assert(await small.button("Clean up 2 worktrees").isDisabled());
  await until(() => sent.length === 3, "The page asked again, or did not ask.");

  // It continues when the page closes, and on a device that did not ask for it.
  await visit("#worktrees");
  await page.reload();
  await row("two").getByText("Removing…").waitFor();
  await phone.close();
  gone("two");
  progress({ state: "removed", freed: 2e9 }, { state: "removing" });
  await later(row("two"), { state: "hidden" });
  await bar.getByText("Removing 2 of 2…").waitFor();
  rows = rows.slice(0, 1);
  progress({}, { state: "removed" });
  await later(page.getByText("2 of 2 worktrees removed"));
  const back = await open("#worktrees");
  await back.map
    .getByText("2 worktrees removed, 0 stayed. About 2 GB freed.")
    .waitFor();
  assert.equal(await back.row("two").count(), 0);
  await back.map.getByText("Show the removed worktrees").click();
  await back.map.locator(".cleanup li").getByText("Task two").waitFor();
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
  // Another device dismisses the result before this one reads it.
  rows = [];
  run = null;
  await later(back.row("one"), { state: "hidden" });
  await back.ready.getByText("No worktree is ready to clean.").waitFor();
  await phones.close();
});
