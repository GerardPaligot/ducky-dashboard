import assert from "node:assert/strict";
import { prove, proveDemo } from "./lib/demo.mjs";
import { later } from "./lib/page.mjs";
import { answerProject } from "./lib/server.mjs";
import { contrast, useTheme } from "./lib/views.mjs";

const toggle = (page) =>
  page.locator("header").getByRole("button", { name: /^Needs you/ });
const panelOf = (page) =>
  page.getByRole("complementary", { name: "Needs you" });
const namesOf = (panel) =>
  panel
    .getByRole("group")
    .evaluateAll((all) => all.map((el) => el.getAttribute("aria-label")));
const focused = (target) =>
  target.evaluate((el) => el === document.activeElement);
const hash = (page) => new URL(page.url()).hash;

// The panel beside every page, and over it on a phone.
await proveDemo(async (demo) => {
  const { page, map, nav, dialog, tabs, board, button, shot } = demo;
  const { narrow, wide, fits } = demo;
  const panel = panelOf(page);
  const group = (name) => panel.getByRole("group", { name, exact: true });
  const numberOf = async (name) =>
    Number(await group(name).locator("h3 code").innerText());
  const need = (name, title) =>
    group(name).getByRole("button").filter({ hasText: title });
  const go = (name) => nav.getByRole("button", { name, exact: true }).click();
  const at = (name) =>
    map.getByRole("heading", { level: 1, name, exact: true }).waitFor();

  // The starred project, the others by name, and what no project has.
  const shared = "Browser and Improve the layout on tablets";
  const alone = [
    "notes",
    "Browser",
    "clock",
    "Kites",
    "letters",
    "lighthouse",
    "plants",
    "recipes",
    "songs",
  ];
  assert.deepEqual(await namesOf(panel), [
    ...alone.toSpliced(2, 0, shared).toSpliced(8, 0, "poems and songs"),
    "Not in a project",
  ]);
  const total = async () => Number(await panel.locator("h2 code").innerText());
  const rows = panel.locator(".need");
  for (const name of alone)
    assert((await group(name).locator(".need").count()) <= 5);
  await need("recipes", "main is broken").getByText("47m").waitFor();
  await need("notes", "Merge edits made offline")
    .getByText("Has conflicts")
    .waitFor();
  assert.equal(await toggle(page).innerText(), String(await total()));

  // An agent that waits for a permission is always there, and the rest is closed.
  const outside = group("Not in a project");
  assert.equal(await outside.locator(".need").count(), 1);
  const before = await total();
  const more = outside.getByRole("button", { name: /^Not in a project/ });
  assert.equal(await more.getAttribute("aria-expanded"), "false");
  await more.focus();
  await page.keyboard.press("Enter");
  assert.equal(await more.getAttribute("aria-expanded"), "true");
  const others = Number(await more.locator("code").innerText());
  assert.equal(await outside.locator(".need").count(), 1 + others);
  assert.equal(await total(), before);
  await shot("panel-dark");
  await useTheme(page, "light");
  await shot("panel-light");
  for (const text of await panel
    .locator("h2, h3, .status, time, .muted, .need > span:last-child")
    .all()) {
    const value = await contrast(text);
    assert(value >= 4.5, `${value} for ${await text.innerText()}`);
  }
  await useTheme(page, "dark");

  // Each kind of item opens in its project, and Back returns to the page before.
  for (const [name, title, address, card] of [
    ["notes", "Show the best notes first", "#projects/notes"],
    ["Browser", "Test tab restore on API 35", "#projects/browser"],
    ["Browser", "Plan with 3 steps", "#projects/browser/tasks", ".roadmap"],
    [shared, "was not tested", "#projects/browser", ".health"],
    ["plants", "Rules from the reviews", "#projects/plants"],
    [
      "plants",
      "Compare the services for the weather",
      "#projects/plants/tasks/example%2Fplants%23112",
    ],
    ["recipes", "Search by ingredient", "#projects/recipes"],
  ]) {
    await go("Pull requests");
    const row = need(name, title);
    await row.focus();
    await page.keyboard.press("Enter");
    if (card) await map.locator(card + ":focus").waitFor();
    else {
      await dialog.getByRole("heading", { name: title }).first().waitFor();
      assert.equal(hash(page), address);
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
      assert(await focused(row));
    }
    assert.equal(hash(page), address.split("/tasks/")[0]);
    await tabs.waitFor();
    await page.evaluate(() => history.back());
    await at("Pull requests");
  }
  // One without a project opens over the page.
  await need("Not in a project", "Smooth tab gestures").click();
  await dialog.getByRole("heading", { name: "Smooth tab gestures" }).waitFor();
  await page.keyboard.press("Escape");
  await at("Pull requests");

  // The number of a project is the one of its page, and Show all has every item.
  const toBoard = map.getByRole("button", { name: /^Board/ });
  for (const name of alone) {
    const count = await numberOf(name);
    const all = group(name).getByRole("button", { name: /^Show all/ });
    await go("Projects");
    await map.locator(".project-card").first().waitFor();
    if (await all.count()) {
      assert.equal(
        await all.getAttribute("aria-label"),
        `Show all ${count} of ${name}`,
      );
      await all.click();
    } else {
      await map
        .locator(".project-card")
        .filter({ has: page.getByText(name, { exact: true }) })
        .getByRole("button")
        .first()
        .click();
      await toBoard.click();
    }
    await at(name);
    const lane = board.locator("h2").filter({ hasText: "Needs you" });
    assert.equal(await lane.locator("code").innerText(), String(count));
    assert.equal(await toBoard.locator("code").innerText(), String(count));
  }
  // Also on the page of the project itself, from another tab.
  await go("notes");
  await tabs.getByRole("button", { name: /^Team/ }).click();
  await group("notes")
    .getByRole("button", { name: /^Show all/ })
    .click();
  await board.waitFor();

  // From another tab of the same project, Back returns to that tab.
  const allNotes = group("notes").getByRole("button", { name: /^Show all/ });
  for (const [name, address, tab, item] of [
    ["browser", "#projects/browser", "/tasks", need("Browser", "Plan with 3")],
    ["notes", "#projects/notes", "/board", allNotes],
  ]) {
    await page.evaluate((to) => (location.hash = to), address + "/workflow");
    const workflow = tabs
      .getByRole("button", { name: "Workflow", exact: true })
      .and(page.locator("[aria-pressed=true]"));
    await workflow.waitFor();
    // Also the second time.
    for (let i = 0; i < 2; i++) {
      await item.click();
      await workflow.waitFor({ state: "detached" });
      assert.equal(hash(page), address + tab);
      await page.evaluate(() => history.back());
      await workflow.waitFor();
      assert.equal(hash(page), address + "/workflow");
    }
    // An item of another project returns there too, and a pull request leaves the tab.
    await need("recipes", "main is broken").click();
    await at("recipes");
    await page.evaluate(() => history.back());
    await workflow.waitFor();
    if (name !== "notes") continue;
    await need("notes", "Merge edits made offline").click();
    await dialog.waitFor();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    assert.equal(hash(page), address + "/workflow");
  }
  // The notice of a branch is on every tab, and the rules open over it. The tab stays.
  const rules = need("plants", "Rules from the reviews");
  await page.evaluate(() => (location.hash = "#projects/browser/workflow"));
  await at("Browser");
  await need(shared, "was not tested").click();
  await map.locator(".health:focus").waitFor();
  assert.equal(hash(page), "#projects/browser/workflow");
  await page.evaluate(() => (location.hash = "#projects/plants/workflow"));
  await at("plants");
  await rules.click();
  await dialog.locator(".lesson").waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  assert.equal(hash(page), "#projects/plants/workflow");
  // From another project, Back returns to it at once.
  await need("Browser", "Plan with 3 steps").click();
  await map.locator(".roadmap:focus").waitFor();
  await page.evaluate(() => history.back());
  await at("plants");
  // From another page, Back returns to it, also when the item was opened twice.
  await go("Pull requests");
  for (let i = 0; i < 2; i++) {
    await rules.click();
    await dialog.locator(".lesson").waitFor();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    assert.equal(hash(page), "#projects/plants");
  }
  await page.evaluate(() => history.back());
  await at("Pull requests");
  await go("notes");

  // The panel fits beside the services of the project, up to where it opens over the page.
  const area = async (target) => target.boundingBox();
  for (const width of [1500, 1280, 1121]) {
    await page.setViewportSize({ width, height: 1000 });
    const side = await area(panel);
    assert.equal(Math.round(side.x + side.width), width);
    const main = await area(map);
    assert(main.x + main.width <= side.x + 1);
    assert(await fits(map));
    assert(await fits(panel));
    await shot("beside-" + width);
  }
  await page.setViewportSize({ width: 1120, height: 1000 });
  await panel.waitFor({ state: "detached" });
  assert(await toggle(page).isVisible());
  await wide();

  // The button hides it, and this browser remembers it.
  const label = `Needs you, ${await total()} items, may be incomplete`;
  assert.equal(await toggle(page).getAttribute("aria-label"), label);
  await toggle(page).and(page.locator("[aria-expanded=true]")).waitFor();
  await toggle(page).click();
  await panel.waitFor({ state: "detached" });
  await page.reload();
  await at("notes");
  assert.equal(await toggle(page).getAttribute("aria-label"), label);
  await toggle(page).and(page.locator("[aria-expanded=false]")).waitFor();
  assert.equal(await panel.count(), 0);
  await toggle(page).click();
  await panel.waitFor();

  // On a phone, it opens over the page.
  await narrow();
  await go("Pull requests");
  await toggle(page).and(page.locator("[aria-expanded=false]")).waitFor();
  assert(await fits(page.locator("header")));
  await toggle(page).focus();
  await page.keyboard.press("Enter");
  const over = page.getByRole("dialog", { name: "Needs you" });
  await over.waitFor();
  assert.deepEqual((await namesOf(over)).slice(0, 2), ["notes", "Browser"]);
  assert(await fits(over));
  await shot("phone-dark");
  await useTheme(page, "light");
  await shot("phone-light");
  await useTheme(page, "dark");
  await page.keyboard.press("Escape");
  await over.waitFor({ state: "detached" });
  assert(await focused(toggle(page)));
  // An item closes it.
  await toggle(page).click();
  await over
    .getByRole("button")
    .filter({ hasText: "Show the best notes first" })
    .click();
  // Another dialog hides its name before it is gone.
  await page.locator(".needs-drawer").waitFor({ state: "detached" });
  await dialog
    .getByRole("heading", { name: "Show the best notes first" })
    .waitFor();
  assert.equal(hash(page), "#projects/notes");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await page.evaluate(() => history.back());
  await at("Pull requests");
  await toggle(page).click();
  await over.getByRole("button", { name: /^Show all \d+ of notes$/ }).click();
  await over.waitFor({ state: "detached" });
  await board.waitFor();
  // Also in the project on screen.
  await tabs.getByRole("button", { name: /^Team/ }).click();
  await toggle(page).click();
  await over.getByRole("button", { name: /^Show all \d+ of notes$/ }).click();
  await over.waitFor({ state: "detached" });
  await board.waitFor();
  // It does not come back by itself, such as after a tablet was turned twice.
  await toggle(page).click();
  await over.waitFor();
  await wide();
  await panel.waitFor();
  await over.waitFor({ state: "detached" });
  await narrow();
  await toggle(page).and(page.locator("[aria-expanded=false]")).waitFor();
  assert.equal(await over.count(), 0);
  await wide();

  // Without Paseo, its projects can miss something, and the items stay.
  await panel.waitFor();
  const items = await rows.allInnerTexts();
  await button("Simulate: Paseo does not answer").click();
  // One line of the list of Kites is always wrong.
  const note = panel.getByText(/notes.* may be incomplete/);
  await note.waitFor();
  assert.deepEqual(await rows.allInnerTexts(), items);
  await shot("incomplete");
  await button("Simulate: Paseo answers again").click();
  await note.waitFor({ state: "detached" });
});

// What it says when Ducky has nothing, something new, or no answer.
await prove(async ({ page, base, dialog, shot }) => {
  const { scoped, synthetic, projectId } = await answerProject(page);
  Object.assign(synthetic, {
    ...{ agents: [], errors: {} },
    held: [
      {
        ...{ projectId, agents: [], prs: [], tasks: [] },
        others: { prs: [], tasks: [] },
      },
    ],
  });
  const panel = panelOf(page);
  const nothing = panel.getByText("Nothing needs you now.");
  const down = (route) => route.abort();
  await page.route("**/api/page/overview*", down);
  await page.goto(base);
  await panel.getByText("Ducky does not answer.").waitFor();
  assert.equal(await toggle(page).getAttribute("aria-label"), "Needs you");
  await page.unroute("**/api/page/overview*", down);
  const news = page
    .locator("[aria-live=polite]")
    .filter({ hasText: "Needs you" });
  await page.goto(base);
  await nothing.waitFor();
  assert.equal(
    await toggle(page).getAttribute("aria-label"),
    "Needs you, 0 items",
  );
  await shot("nothing");

  // A new item is said once, and the focus stays.
  const agent = (id, title) => ({
    ...{ id, title, orchestrator: "paseo", provider: "codex" },
    ...{ canStop: false, canOpen: false, status: "waiting" },
    updatedAt: new Date().toISOString(),
  });
  const search = page.getByRole("button", { name: "Search" });
  await search.focus();
  synthetic.agents = [agent("a", "Sample one")];
  synthetic.held[0].agents = ["a"];
  const row = panel.getByRole("button", { name: /Sample one/ });
  await later(row, { within: 40000 });
  assert.match(await news.innerText(), /^New in Needs you\. .*Sample one$/);
  assert(await focused(search));
  assert.equal(
    await toggle(page).getAttribute("aria-label"),
    "Needs you, 1 item",
  );

  // The same words about other items are said again.
  const several = async (...ids) => {
    synthetic.agents = ids.map((id) => agent(id, "Sample " + id));
    synthetic.held[0].agents = ids;
    await later(panel.getByRole("button", { name: "Sample " + ids.at(-1) }), {
      within: 40000,
    });
    assert.equal(await news.innerText(), "2 new items in Needs you.");
    return news.locator("span").elementHandle();
  };
  const first = await several("a", "b", "c");
  await several("a", "b", "c", "d", "e");
  assert.equal(await first.evaluate((el) => el.isConnected), false);
  synthetic.agents = [agent("a", "Sample one")];
  synthetic.held[0].agents = ["a"];
  await later(panel.getByRole("button", { name: "Sample e" }), {
    state: "hidden",
    within: 40000,
  });

  // The pull request of somebody else opens before its project is read.
  const [theirs] = scoped.prs;
  synthetic.held[0].prs = [theirs.url];
  synthetic.held[0].others.prs = [theirs];
  const answer = Promise.withResolvers();
  await page.route("**/api/page/project?*", async (route) => {
    await answer.promise;
    return route.fallback();
  });
  const pull = panel.getByRole("button", { name: /Shared PR/ });
  await later(pull, { within: 40000 });
  await pull.click();
  const title = dialog.getByRole("heading", { name: "Shared PR" });
  await title.waitFor();
  await dialog.getByText("CI failed").first().waitFor();
  assert.equal(await page.getByText("Reading project sources…").count(), 1);
  answer.resolve();
  await page
    .getByText("Reading project sources…")
    .waitFor({ state: "detached" });
  await title.waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  Object.assign(synthetic.held[0], {
    prs: [],
    others: { prs: [], tasks: [] },
  });
  const said = await news.innerText();

  // A source that does not answer.
  synthetic.agents = [];
  synthetic.projects[0].uses = [
    { id: "github", role: "code", problem: "GitHub did not answer." },
  ];
  const note = panel.getByText("Example project may be incomplete");
  await later(note, { within: 40000 });
  assert.equal(await nothing.count(), 0);
  assert.equal(
    await toggle(page).getAttribute("aria-label"),
    "Needs you, 0 items, may be incomplete",
  );
  // The same item is not new when it is back.
  synthetic.agents = [agent("a", "Sample one")];
  synthetic.projects[0].uses = [];
  await later(note, { state: "hidden", within: 40000 });
  await row.waitFor();
  assert.equal(await news.innerText(), said);

  // An agent that asks again is new again, also while another project is incomplete.
  const [project] = synthetic.projects;
  const other = {
    ...{ ...project, id: crypto.randomUUID(), name: "Other project" },
    uses: [{ id: "github", role: "code", problem: "GitHub did not answer." }],
  };
  synthetic.projects = [project, other];
  await later(panel.getByText("Other project may be incomplete"), {
    within: 40000,
  });
  const answered = async () => {
    synthetic.agents = [];
    await later(row, { state: "hidden", within: 40000 });
  };
  const asksAgain = async () => {
    const before = await news.locator("span").elementHandle();
    synthetic.agents = [agent("a", "Sample one")];
    await later(row, { within: 40000 });
    assert.equal(await before.evaluate((el) => el.isConnected), false);
  };
  await answered();
  await asksAgain();
  // It got its answer while its own project was incomplete.
  project.uses = [
    { id: "github", role: "code", problem: "GitHub did not answer." },
  ];
  await answered();
  const both = panel.getByText("Example project and Other project may be");
  await later(both, { within: 40000 });
  project.uses = [];
  await later(both, { state: "hidden", within: 40000 });
  await asksAgain();

  // A red branch of a project that is not open was read some time ago.
  synthetic.health = [
    {
      ...{ repository: project.repository, branch: "main" },
      ...{ commit: "a".repeat(40), url: "https://github.com/example/android" },
      readAt: new Date(Date.now() - 3 * 3_600_000 - 60_000).toISOString(),
      state: {
        kind: "untested",
        since: {
          ...{ commit: "a".repeat(40), at: new Date().toISOString() },
          ...{ title: "Sample change" },
          url: "https://github.com/example/android",
        },
      },
    },
  ];
  await later(panel.getByText("Not tested. Read 3h ago").first(), {
    within: 40000,
  });
  await shot("old-branch");
  synthetic.health = [];
  // Without Ducky, the last items stay.
  await page.route("**/api/page/overview*", (route) => route.abort());
  await later(panel.getByText("Ducky does not answer. This can be old."), {
    within: 40000,
  });
  await row.waitFor();
  await shot("offline");
});
