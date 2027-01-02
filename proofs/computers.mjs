import assert from "node:assert/strict";
import { prove, proveDemo } from "./lib/demo.mjs";
import { later } from "./lib/page.mjs";
import { answerProject } from "./lib/server.mjs";
import { areaViewsOf, viewsOf } from "./lib/views.mjs";

const at = (page, address) =>
  page.evaluate((value) => {
    location.hash = value;
  }, address);

// The computers in Settings.
await proveDemo(async (demo) => {
  const { page, map, button, dialog } = demo;
  const views = areaViewsOf(demo);
  await button("Settings").click();
  const area = map.locator("section").filter({
    has: page.getByRole("heading", { name: "Computers", exact: true }),
  });
  const card = (name) =>
    area
      .locator(".computer")
      .filter({ has: page.locator("b").getByText(name, { exact: true }) });
  await card("Studio").getByText("Ready", { exact: true }).waitFor();
  const laptop = card("Old laptop");
  await laptop.getByText("Not reachable", { exact: true }).waitFor();
  await laptop.getByText(/cannot be reached/).waitFor();
  await views("settings", area);

  // What each account of the bots finds there, and what the owner allows in its place.
  const there = card("Studio").getByRole("region", {
    name: "Accounts on Studio",
  });
  const row = (name) =>
    there
      .getByRole("listitem")
      .filter({ hasText: new RegExp("in Paseo · " + name) });
  const allow = (name) =>
    there.getByLabel(`Allow in place of ${name} on Studio`, { exact: true });
  await row("Claude(?! \\()").getByText("The same account is there").waitFor();
  await row("Claude \\(Personal\\)")
    .getByText("Another account is allowed")
    .waitFor();
  assert.equal(await allow("Claude (Personal)").inputValue(), "claude-shared");
  const codex = row("Codex");
  await codex.getByText("Not there").waitFor();
  assert.equal(await allow("Codex").inputValue(), "");
  await views("accounts", there);
  await allow("Codex").selectOption("Codex (Studio)");
  await codex.getByText("Another account is allowed").waitFor();
  await allow("Codex").selectOption("Nothing");
  await codex.getByText("Not there").waitFor();
  assert.equal(await laptop.locator(".stand-ins").count(), 0);

  // One that does not answer says so after a check too.
  await button("Check again Old laptop").click();
  await later(laptop.getByText("Connection, does not work"));

  // It cannot be turned off while it has work.
  const isOn = (name) =>
    area.getByRole("switch", { name: "Use " + name, exact: true });
  await isOn("Studio").click();
  await later(card("Studio").getByText(/still has work of Ducky/));
  assert(await isOn("Studio").isChecked());

  // Another computer than the one that has its projects is refused.
  const connection = (name) =>
    area.getByLabel("Connection of " + name, { exact: true });
  await connection("Old laptop").selectOption("Relay · Studio Tower");
  await later(laptop.getByText(/another computer or another account/));
  assert.equal(
    await connection("Old laptop").locator("option:checked").textContent(),
    "SSH",
  );

  // The same computer goes on through the relay, and can be turned off with its work.
  const tower = card("Studio Tower");
  await tower.getByText("Joined, off", { exact: true }).waitFor();
  assert(await isOn("Studio Tower").isDisabled());
  await connection("Studio").selectOption("Relay · Studio Tower");
  await later(tower, { state: "detached" });
  assert.equal(
    await connection("Studio").locator("option:checked").textContent(),
    "Relay",
  );
  await later(card("Studio").getByText("Ready", { exact: true }));
  await isOn("Studio").click();
  const waits = card("Studio").getByText(/Its work waits until you turn it on/);
  await later(waits);
  assert(!(await isOn("Studio").isChecked()));
  await views("off-with-work", card("Studio"));
  await isOn("Studio").click();
  await later(card("Studio").getByText("Ready", { exact: true }));
  assert.equal(await waits.count(), 0);

  // Back to SSH, the pairing is free again for a computer of its own.
  await connection("Studio").selectOption("SSH");
  await later(tower);

  // Another tool is saved too. Paseo stays, because it has work.
  const working = card("Studio").getByText(/still has work of Ducky/);
  assert.equal(await working.count(), 0);
  await card("Studio").getByLabel("Orca").selectOption("Used");
  await card("Studio").getByLabel("Paseo", { exact: true }).click();
  await later(working);

  await tower.getByLabel("Name", { exact: true }).fill("Tower");
  assert(await isOn("Tower").isDisabled());
  await card("Tower").getByLabel("Paseo").check();
  await views("joined", card("Tower"));
  // A long name leaves room for the state and the switch, also on a phone.
  const long = "Tower" + "x".repeat(35);
  await card("Tower").getByLabel("Name", { exact: true }).fill(long);
  await demo.narrow();
  assert((await isOn(long).boundingBox()).width >= 36);
  await card(long).getByText("Joined, off", { exact: true }).waitFor();
  await demo.wide();
  await views("long-name", card(long));
  await card(long).getByLabel("Name", { exact: true }).fill("Tower");
  await isOn("Tower").click();
  await later(card("Tower").getByText("Files, works"));
  assert(await isOn("Tower").isChecked());

  // One that never had SSH needs a name for it.
  await connection("MacBook").selectOption("SSH");
  const book = card("MacBook");
  const saves = book.getByRole("button", { name: "Save", exact: true });
  assert(await saves.isDisabled());
  await book.getByLabel("SSH name", { exact: true }).fill("book");
  await views("ssh-name", book);
  await saves.click();
  await later(book.getByText("SSH name · book"));

  // Without the form, the focus is where it came from.
  const opens = button("Add a computer");
  await opens.click();
  await area.getByRole("button", { name: "Cancel" }).click();
  assert(await opens.evaluate((it) => it === document.activeElement));

  // A new one is off, and says what turning it on means.
  await opens.click();
  const add = area.getByRole("button", { name: "Add computer", exact: true });
  assert(await add.isDisabled());
  const form = area.locator("form");
  await form
    .getByLabel("Orca")
    .selectOption("Used, and opened from here with Garage");
  const name = form.getByLabel("Name", { exact: true });
  assert.equal(await name.inputValue(), "Garage");
  await area.getByLabel("SSH name", { exact: true }).fill("-oProxy");
  assert(await add.isDisabled());
  await area.getByLabel("SSH name", { exact: true }).fill("garage");
  await views("add", area.locator("form"));
  await add.click();
  await later(card("Garage"));
  assert(!(await isOn("Garage").isChecked()));
  await card("Garage")
    .getByText(/They get your tasks, and a key/)
    .waitFor();
  await isOn("Garage").click();
  await later(card("Garage").getByText("Files, works"));
  assert.equal(await dialog.count(), 0);

  // Its own limit, and the one of the Mac stays.
  const limit = "Agents at the same time";
  await card("Garage").getByLabel(limit).selectOption("5");
  assert.equal(await map.getByLabel(limit).first().inputValue(), "3");
});

// Where a project runs, and a start there.
await proveDemo(async (demo) => {
  const { page, map, tabs, dialog, button } = demo;
  const views = areaViewsOf(demo);
  const dialogViews = viewsOf(demo);
  await at(page, "projects/lighthouse/workflow");
  const runs = map.getByLabel("Runs on");
  assert.equal(await runs.locator("option:checked").textContent(), "Studio");
  await views("runs-on", map.locator(".workflow-head"));
  await map.locator(".runs-on").getByRole("button").first().waitFor();
  await runs.selectOption("This Mac");
  await map.getByText("Same as the Mac").waitFor({ state: "attached" });
  assert.equal(await runs.locator("option:checked").textContent(), "This Mac");
  await runs.selectOption("Studio");

  // Its agents say where they are.
  await tabs.getByText("Tasks").click();
  await map.getByText("On Studio").first().waitFor();
  await map.getByText("Turn the lamp on at sunset").first().click();
  const agents = await demo.openLine("Agents");
  await agents.getByText("On Studio").waitFor();
  await dialogViews("task");
  await page.keyboard.press("Escape");

  // A new start has the tools and the accounts of the computer, never those of the Mac.
  await map.getByText("Turn the lamp on at sunset").first().click();
  await demo.openMore();
  await demo.newAgent.click();
  await demo.pickBot("Keeper");
  await demo.adjust();
  const where = demo.field("Computer");
  assert.equal(await where.locator("option:checked").textContent(), "Studio");
  const account = demo.field("Account");
  const chosen = account.locator("option:checked");
  await account
    .locator("option", { hasText: "Claude (Studio)" })
    .waitFor({ state: "attached" });
  assert.equal(await chosen.textContent(), "Claude (Studio)");
  await dialogViews("start");
  await where.selectOption("This Mac");
  await account
    .locator("option", { hasText: "Studio" })
    .waitFor({ state: "detached" });
  const accounts = await account.innerText();
  assert(accounts.includes("Personal") && !accounts.includes("Studio"));
  await page.keyboard.press("Escape");
});

// Adding a project from a folder of another computer.
await proveDemo(async (demo) => {
  const { dialog, button, map } = demo;
  await button("Projects").click();
  await button("Add project").click();
  await dialog
    .getByText("Choose the folder of the project on your Mac.")
    .waitFor();
  await demo.field("Computer").selectOption("Studio");
  await dialog
    .getByText("Choose the folder of the project on Studio.")
    .waitFor();
  await dialog.getByText("observatory").waitFor();
  await viewsOf(demo)("add-project");
  await demo.pickFolder("observatory");
  await dialog.getByText("Studio · /work/home/observatory").waitFor();
  await button("Add").click();
  await map.getByRole("heading", { name: "observatory" }).waitFor();
});

// Work that waits for a computer that does not answer.
await proveDemo(async (demo) => {
  const { page, dialog } = demo;
  await demo.attention("lighthouse");
  await demo.map.getByText("Computer away").first().click();
  await dialog.getByRole("heading", { name: "Old laptop" }).waitFor();
  await dialog.getByText("Sound the horn in the fog").waitFor();
  await viewsOf(demo)("away");
  await dialog.getByRole("button", { name: "Check again" }).click();
  await dialog.getByRole("button", { name: "Check again" }).waitFor();
  await dialog.getByText(/Old laptop cannot be reached/).waitFor();
});

// A project gets its folder there.
await proveDemo(async (demo) => {
  const { page, map, dialog, button } = demo;
  await at(page, "projects/recipes/workflow");
  const bring = button("Bring to another computer");
  const size = page.viewportSize();
  await demo.narrow();
  assert((await bring.boundingBox()).height >= 42);
  await page.setViewportSize(size);
  await bring.click();
  const views = viewsOf(demo);
  await dialog
    .getByRole("radio", { name: /^Clone example\/recipes/ })
    .waitFor();
  await views("clone");
  const there = dialog.getByLabel("Path on Studio");
  assert.equal(await there.count(), 0);
  await dialog
    .getByRole("radio", { name: "Use a clone that is there" })
    .check();
  await there.fill("projects/recipes");
  const use = dialog.getByRole("button", { name: "Use this folder" });
  assert(await use.isDisabled());
  await there.fill("~/projects/recipes");
  assert(!(await use.isDisabled()));
  await views("folder");
  await dialog.getByRole("radio", { name: /^Clone example\/recipes/ }).check();
  await dialog.getByRole("button", { name: "Clone", exact: true }).click();
  const runs = map.getByLabel("Runs on");
  await runs
    .locator("option", { hasText: "Studio" })
    .waitFor({ state: "attached" });
  await runs.selectOption("Studio");
  await map.getByText("Same as Studio").waitFor({ state: "attached" });
});

// One that is only slow stays ready, with a mark that goes away without a click on it.
await prove(async ({ page, base, map, button, shot }) => {
  const { synthetic, scoped, projectId } = await answerProject(page);
  const id = "computer-1a2b3c4d";
  const readAt = new Date(Date.now() - 3 * 60_000).toISOString();
  const studio = { id, name: "Studio", state: "ready", tools: ["paseo"] };
  const agents = scoped.agents.map((a) => ({ ...a, id: `${id}_${a.id}` }));
  const says = (computer) => {
    for (const data of [synthetic, scoped])
      Object.assign(data, { agents, computers: [computer] });
  };
  await page.route("**/api/page/computers", (route) =>
    route.fulfill({
      json: {
        computers: synthetic.computers.map((c) => ({
          ...{ ...c, ssh: "studio", on: true, paseo: true, items: [] },
        })),
        pairings: [],
        joined: [],
      },
    }),
  );
  says({ ...studio, slow: { readAt } });
  await page.goto(base + "/#projects/" + projectId);
  const mark = map.getByText(/On Studio · slow, list from 3m ago/);
  await mark.first().waitFor();
  await shot("slow-agent");
  await button("Settings").click();
  const card = map.locator(".computer").filter({ hasText: "Studio" });
  await card.getByText("Slow, list from 3m ago", { exact: true }).waitFor();
  await card.getByText("Ready", { exact: true }).waitFor();
  await card.scrollIntoViewIfNeeded();
  await shot("slow-settings");
  await page.goto(base + "/#projects/" + projectId);
  await mark.first().waitFor();

  says(studio);
  await page.clock.runFor(16000);
  await mark.first().waitFor({ state: "detached" });
  await map.getByText("On Studio", { exact: true }).first().waitFor();
});
