import assert from "node:assert/strict";
import { mate, openDetails, readPrompt } from "./bots.mjs";

export const computer = { width: 1500, height: 1000 };

// Moves the clock of the page until the target is visible or hidden. A small step does
// not jump past a short notice, and an answer can arrive between two retries.
export async function later(target, { state = "visible", within = 5000 } = {}) {
  const { clock } = target.page();
  const wanted = state === "visible";
  for (let ms = 0; ms < within; ms += 500) {
    if ((await target.isVisible()) === wanted) break;
    await clock.runFor(500);
  }
  await target.waitFor({ state });
}

// The address of a page on a paired device, which has another host name.
export async function pairedDevice(page, base) {
  const device = base.replace("127.0.0.1", "localhost");
  // Ducky refuses this name, so the files of the page come from the usual one.
  await page.route(
    (url) => url.origin === device && !url.pathname.startsWith("/api/"),
    async (route) => {
      const { pathname } = new URL(route.request().url());
      const response = await route.fetch({ url: base + pathname, headers: {} });
      return route.fulfill({ response });
    },
  );
  return device;
}

// Opens a task outside its project, from the search.
export async function openTask(page, title) {
  const dialog = page.getByRole("dialog");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Overview", exact: true })
    .click();
  await page.keyboard.press("Control+k");
  await dialog.getByRole("textbox", { name: "Search" }).fill(title);
  await dialog
    .locator(".row")
    .filter({ has: page.locator("code").getByText("Task", { exact: true }) })
    .click();
  await dialog.getByRole("heading", { name: title }).waitFor();
}

// What the screen of a task has to do now.
export const nowOf = (dialog) =>
  dialog.getByRole("region", { name: "Now", exact: true });

// Opens a line of the screen of a task, if it is closed. Returns its content.
export async function openLine(dialog, name) {
  const line = dialog.locator("details.task-line").filter({
    has: dialog.page().getByRole("heading", { name, exact: true }),
  });
  const summary = line.locator("> summary");
  await summary.waitFor();
  if ((await line.getAttribute("open")) === null) await summary.click();
  return line.locator("> [role=region]");
}

// Shows what the owner needs less often, if it is closed.
export async function openMore(dialog) {
  const more = nowOf(dialog).locator("details.task-more");
  const summary = more.locator("> summary");
  await summary.waitFor();
  if ((await more.getAttribute("open")) === null) await summary.click();
  return more;
}

// The parts of the page and the steps that several proofs use, by name.
export function tools(page) {
  const map = page.getByRole("main");
  const dialog = page.getByRole("dialog");
  const button = (name) => page.getByRole("button", { name, exact: true });
  const field = (name) => dialog.getByRole("combobox", { name, exact: true });
  const taskChoice = field("Task");
  const preview = dialog.locator("pre");
  const board = map.locator(".board");
  const card = (text) =>
    board
      .locator(":scope > div > div")
      .filter({ hasText: text })
      // The card of a plan names the tasks of its steps.
      .filter({ hasNotText: /^Plan / });

  // Opens the board of a project from the menu. The demo keeps what a proof changed.
  async function attention(project) {
    await page
      .getByRole("navigation")
      .getByRole("button", { name: "Projects", exact: true })
      .click();
    await map
      .locator(".project-card")
      .filter({ has: page.getByText(project, { exact: true }) })
      .getByRole("button")
      .first()
      .click();
    await map.getByRole("button", { name: /^Board/ }).click();
  }

  // Asks to remove the folder of a card from Ducky. The owner still has to confirm.
  async function remove(project) {
    await button("Actions for " + project).click();
    await map.getByRole("button", { name: "Remove from Ducky" }).click();
  }

  // The button of the form for a new agent. Nobody works on a task with the first name,
  // and one with the last name has a planned agent.
  const newAgent = dialog.getByRole("button", {
    name: /^(Start|New agent|Start another agent)$/,
  });
  // Opens a card of a project's board, which offers a new or an existing agent.
  async function inspectCard(title) {
    const target = card(title)
      .getByRole("button")
      .filter({ hasNotText: /^(Open in Orca|Merge)\s*$/ });
    // A task that was just closed hides the board for one more moment.
    await target.first().waitFor();
    assert.equal(await target.count(), 1);
    await target.click();
    // Only a task has the screen with More. An agent and a pull request show the buttons.
    await dialog
      .locator("button", { hasText: "Reuse agent" })
      .waitFor({ state: "attached" });
    if (await nowOf(dialog).count()) await openMore(dialog);
    await newAgent.waitFor();
    await dialog.getByRole("button", { name: "Reuse agent" }).waitFor();
    assert.equal(await dialog.locator(".launch-actions").count(), 0);
  }

  // Opens the form that sends the feedback of a pull request to an agent.
  async function feedback(title, number, reuse = false) {
    await inspectCard(title);
    await dialog.getByText("Address feedback", { exact: true }).waitFor();
    await (reuse ? button("Reuse agent") : newAgent).click();
    assert.equal(await taskChoice.count(), 0);
    if (!reuse) {
      await mate(dialog, "Fixer").or(mate(dialog, "Implementer")).check();
      const text = await readPrompt(dialog);
      assert(text.includes("/pull/" + number + " at " + "a".repeat(40)));
      assert.match(
        text,
        /comments[\s\S]*tests[\s\S]*verification succeeds[\s\S]*push/i,
      );
      assert(!text.includes("undefined"));
    }
  }

  return {
    page,
    map,
    dialog,
    button,
    nav: page.getByRole("navigation"),
    wide: () => page.setViewportSize(computer),
    narrow: () => page.setViewportSize({ width: 390, height: 844 }),
    fits: (area) => area.evaluate((el) => el.scrollWidth <= el.clientWidth),
    // A project and its board.
    tabs: map.locator(".project-tabs"),
    // The list of the tasks. A step of a plan has the same row.
    rows: map.locator(".project-task:not(.roadmap *)"),
    unread: page.locator(".attention").filter({ hasText: "To read" }),
    board,
    card,
    working: board
      .locator(":scope > div")
      .filter({ has: page.getByRole("heading", { name: /^Working/ }) }),
    attention,
    remove,
    inspectCard,
    // The screen of a task.
    now: nowOf(dialog),
    newAgent,
    openLine: (name) => openLine(dialog, name),
    openMore: () => openMore(dialog),
    openTask: (title) => openTask(page, title),
    feedback,
    // Opens the form of a run that belongs to no project, from a pull request.
    async runOutside() {
      await button("Pull requests").click();
      await map.locator(".pull").filter({ hasText: "#8421" }).click();
      await button("Run with dstack").click();
    },
    // The form that starts an agent.
    field,
    taskChoice,
    // The card of a bot, which is a radio button.
    mate: (name) => mate(dialog, name),
    pickBot: (name) => mate(dialog, name).check(),
    // The bot starts with the code, in a project whose tasks start with a design.
    withoutDesign: () =>
      dialog.getByRole("switch", { name: "Start with a design" }).uncheck(),
    // The exact text of a prompt, by the name of its tab.
    readPrompt: (tab) => readPrompt(dialog, tab),
    // Shows the fields that can change for one start.
    adjust: () => openDetails(dialog),
    // Creates the bot that the form lacks, with its suggested choices.
    async addBot() {
      await button("Create a bot").click();
      await button("Create bot").click();
      await button("Create bot").waitFor({ state: "detached" });
    },
    provider: field("Provider"),
    model: field("Model"),
    reasoning: field("Reasoning"),
    preview,
  };
}
