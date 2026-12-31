import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";
import { later, openLine } from "./lib/page.mjs";
import { press } from "./lib/team.mjs";
import { areaViewsOf } from "./lib/views.mjs";
import { workflowIn } from "./lib/workflow.mjs";

// A project with only a Git folder and an agent tool. Its work ends on this Mac. And one
// without an agent tool.

// What such a project does not have, and how Ducky stores that.
const never = /GitHub|pull request|CI passed|folder:|work:/i;

const stepsOf = (demo) => {
  const { page, base, map, dialog, now } = demo;
  const tab = (name) =>
    map.locator(".project-tabs").getByRole("button", { name, exact: true });
  const work = map.getByRole("region", { name: "Work", exact: true });
  return {
    tab,
    work,
    visit: async (hash) => {
      await page.goto("about:blank");
      await page.goto(base + "/?demo#" + hash);
    },
    said: (text) =>
      page.locator(".toast").filter({ hasText: text }).first().waitFor(),
    openWork: async (title) => {
      await work.getByRole("button", { name: title }).click();
      await dialog.getByRole("heading", { name: title }).waitFor();
      await now.waitFor();
    },
  };
};

// The finished work of the sample project, and each page of it.
const finished = proveDemo(async (demo) => {
  const { page, base, map, dialog, button, now } = demo;
  const { narrow, wide, fits } = demo;
  const { tab, work, visit, said, openWork } = stepsOf(demo);
  const views = areaViewsOf(demo);
  const title = "Show the time in two cities";
  await page
    .context()
    .grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
  await visit("projects/clock");
  await work.waitFor();
  assert.deepEqual(
    await map.locator(".project-tabs").getByRole("button").allTextContents(),
    ["Overview", "Team", "Workflow", "Results", "Code"],
  );
  for (const name of ["Team", "Workflow", "Results", "Code", "Overview"]) {
    await tab(name).click();
    if (name === "Team") {
      await map.getByText("Worked 1 time").first().waitFor();
      // What a team changes here.
      await button("Choose a team").click();
      await dialog
        .getByText(/^Review: /)
        .first()
        .waitFor();
      assert.doesNotMatch(await dialog.innerText(), /GitHub|pull request/i);
      await button("Cancel").click();
    }
    if (name === "Results") await map.getByText("Executor").first().waitFor();
    if (name === "Workflow") {
      const { line } = workflowIn(page);
      await line("Review").open();
      await line("Review").says("This is the only choice");
      await line("Merge").open();
      await line("Merge").says("You merge it yourself");
    }
    // Two sentences say what is missing.
    const text = (await map.innerText())
      .replaceAll("because this project has no pull requests", "")
      .replace("without a pull request or CI", "");
    assert.doesNotMatch(text, never, name);
    await narrow();
    assert(await fits(map), name);
    await wide();
  }
  // Nobody can plan without tasks, so the row does not offer the Chief of Staff.
  const chats = map.getByRole("group", { name: "Conversations" });
  assert.equal(
    await chats.getByText("Chief of Staff", { exact: true }).count(),
    0,
  );
  await map.getByRole("button", { name: /^Board/ }).click();
  assert.equal(await map.getByText("Approved").count(), 0);
  await tab("Overview").click();

  await openWork(title);
  await now.getByText("Finished on this Mac").waitFor();
  await now.getByText("No CI").waitFor();
  assert.equal(await dialog.getByRole("button", { name: /^Merge/ }).count(), 0);
  await now.getByText("4 changed files").click();
  await now.getByText("app/cities.test.ts").waitFor();
  await views("finished", dialog, now);
  for (const name of ["Steps", "Review comments", "Cost and results"])
    await openLine(dialog, name);
  await dialog.getByText("Fixed in").waitFor();
  assert.doesNotMatch(await dialog.innerText(), never);

  await press(button("Open the folder"));
  await said("Folder opened on this Mac");
  await press(button("Copy the branch name"));
  await said("Branch name copied");
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  assert.match(copied, /^ducky\/a0{7}-/);
  // The list of the project behind the panel has it too.
  const inNeeds = page.locator("main").getByText("Both cities are on the page");
  await inNeeds.waitFor();
  await press(now.getByRole("button", { name: "Done", exact: true }));
  await said("Marked as done");
  await now.getByText("Done", { exact: true }).first().waitFor();
  await views("done", dialog, now);
  await button("Close").click();
  await inNeeds.waitFor({ state: "detached" });
  await map.getByText("Nothing needs you.").waitFor();
  assert.equal(await work.getByRole("button", { name: title }).count(), 0);
  await work.getByText("This project has no task list").waitFor();
});

// From the folder to Done with the keyboard, on a computer and on a phone.
const whole = proveDemo(async (demo) => {
  const { page, map, dialog, button, now } = demo;
  const { shot, narrow, wide, fits, pickFolder } = demo;
  const { tab, work, said } = stepsOf(demo);
  const { keyboard } = page;
  await button("Projects").click();
  await button("Add project").click();
  await pickFolder("scratch");
  await dialog
    .getByRole("group", { name: "Tasks", exact: true })
    .getByText("You write the title and the text")
    .waitFor();
  const bots = dialog.getByRole("group", { name: "Bots", exact: true });
  // Nothing says which team a folder without a code service is for.
  await press(button("Change bots"));
  // The radio button that is on has the focus, and the arrows go to the others.
  await press(bots.getByLabel("No team", { exact: true }), {
    ...{ go: "Shift+Tab", use: "ArrowDown" },
  });
  assert(await bots.getByLabel("Follow My team").isChecked());
  await bots
    .getByText(/The work stays on this Mac, and you merge\.$/)
    .waitFor();
  assert.doesNotMatch(await bots.innerText(), /pull request|GitHub/);
  await press(button("Add"));
  await map.getByRole("heading", { level: 1, name: "scratch" }).waitFor();
  // It follows My team, so its bots and its workflow are there.
  await tab("Team").click();
  await map.getByText("Follows My team").first().waitFor();
  await tab("Workflow").click();
  await map
    .getByRole("switch", { name: /^Use this workflow/, checked: true })
    .waitFor();
  for (const [size, title] of [
    ["computer", "Count the stars of the sky"],
    ["phone", "Print".padEnd(120, "-a-very-long-name")],
  ]) {
    if (size === "phone") await narrow();
    else await wide();
    await later(page.locator(".toast"), { state: "hidden" });
    await tab("Overview").click();
    await press(button("New work"));
    await dialog.getByRole("heading", { name: "New work" }).waitFor();
    // The form takes the focus just after it opens.
    await dialog.locator(":focus").waitFor();
    const start = dialog.getByRole("button", { name: /^Start / });
    await dialog.getByText("Write a title.").waitFor();
    assert(await start.isDisabled());
    const field = dialog.getByRole("textbox", { name: /^Title/ });
    await press(field, { use: "a" });
    await field.fill("");
    await keyboard.type(title.slice(0, 5));
    await field.fill(title);
    await dialog.getByText("Write what the agent does.").waitFor();
    await keyboard.press("Tab");
    await keyboard.type("Show how many stars there are.");
    await dialog.getByText("Choose a teammate.").waitFor();
    assert(await start.isDisabled());
    await press(dialog.getByRole("radio", { name: /^Builder/ }), {
      use: "Space",
    });
    await later(start.and(page.locator(":enabled")));
    // The steps say who does what, and nobody opens a pull request.
    const steps = dialog.getByRole("list", { name: "Next steps" });
    await steps.getByText("take the work").waitFor();
    assert.equal(await steps.getByText("pull request").count(), 0);
    assert(await fits(dialog));
    await shot("new-work-" + size);
    await button("See the full prompts").click();
    for (const name of await dialog.getByRole("tab").allTextContents()) {
      await dialog.getByRole("tab", { name, exact: true }).click();
      const panel = dialog.getByRole("tabpanel", { name, exact: true });
      const text = await panel.locator("pre").innerText();
      assert.doesNotMatch(text, /GitHub|\bgh\b|folder:/, name);
    }
    await button("Back").click();
    await press(start);
    await dialog.waitFor({ state: "detached" });
    await press(work.getByRole("button", { name: title }));
    await now.waitFor();
    await later(now.getByText("Finished on this Mac"));
    await now.getByText("Copy the branch name").waitFor();
    assert(await fits(dialog));
    await shot("finished-" + size);
    await press(now.getByRole("button", { name: "Done", exact: true }));
    await said("Marked as done");
    assert(await fits(dialog));
    await shot("done-" + size);
    await keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    assert.equal(await work.getByRole("button", { name: title }).count(), 0);
    assert(await fits(map));
  }
});

// Work that starts later. It is on the board before an agent has it, and nobody opens a pull
// request for it.
const planned = proveDemo(async (demo) => {
  const { map, dialog, button, shot } = demo;
  const { tab, visit } = stepsOf(demo);
  await visit("projects/clock");
  const starts = async (title) => {
    await button("New work").click();
    await dialog.getByRole("textbox", { name: /^Title/ }).fill(title);
    await dialog
      .getByRole("textbox", { name: /^What must/ })
      .fill("Show the seconds too.");
    await dialog.getByRole("radio", { name: /^Executor/ }).check();
  };
  await starts("Show the seconds");
  await dialog.getByRole("button", { name: /^Start / }).click();
  await dialog.waitFor({ state: "detached" });
  await starts("Print the time");
  await dialog.locator("summary").filter({ hasText: "Details" }).click();
  await dialog.getByLabel("Start later").check();
  const when = dialog.getByLabel("Start when");
  assert.equal(
    await when
      .locator("option")
      .filter({ hasText: /pull request/i })
      .count(),
    0,
  );
  await when.selectOption("task");
  await dialog.getByLabel(/^Task/).selectOption({ label: "Show the seconds" });
  await dialog.getByRole("button", { name: /^Plan / }).click();
  await dialog.getByRole("heading", { name: "Print the time" }).waitFor();
  const steps = dialog.getByRole("list", { name: "Next steps" });
  await steps.getByText("commits").waitFor();
  assert.doesNotMatch(await dialog.innerText(), never);
  assert.doesNotMatch(await steps.innerText(), /PR|Ducky/);
  await shot("planned");
  await button("Close").click();
  await map.getByRole("button", { name: /^Board/ }).click();
  await map.getByRole("heading", { name: "Open tasks" }).waitFor();
  assert.doesNotMatch(await map.innerText(), /GitHub|folder:|work:/);
  await shot("board");
  await tab("Overview").click();
});

// Each kind of bot is there, with only what it does on this Mac. An Architect draws the work
// first, and the team still ends it.
const designed = proveDemo(async (demo) => {
  const { page, map, dialog, button, now, shot, narrow, wide, fits } = demo;
  const { tab, visit, work } = stepsOf(demo);
  const crashes = [];
  page.on("pageerror", (error) => crashes.push(error.message));
  await visit("projects/clock");
  await tab("Team").click();
  await button("New bot").click();
  const kind = dialog.getByRole("combobox", { name: "Kind", exact: true });
  const kinds = await kind.locator("option").allTextContents();
  assert(kinds.length > 9);
  for (const label of kinds) {
    // Its form says it in its own fields.
    if (label === "A job of your own") continue;
    await kind.selectOption({ label });
    const uses = dialog.getByRole("list", { name: `What ${label} means` });
    const text = await uses.innerText();
    assert.doesNotMatch(text, never, label);
    assert.doesNotMatch(text, /\bPR\b|\bpush\b/, label);
  }
  await kind.selectOption({ label: "Architect" });
  await dialog.getByRole("textbox", { name: "Name" }).fill("Planner");
  await narrow();
  assert(await fits(dialog));
  await shot("architect-phone");
  await wide();
  await button("Create bot").click();
  await dialog.waitFor({ state: "detached" });
  await tab("Workflow").click();
  const design = workflowIn(page).line("Design");
  await design.open();
  await design.bot("Planner").click();
  await design.stateIs("Planner");
  await tab("Overview").click();
  await button("New work").click();
  const title = "Show the seconds";
  await dialog.getByRole("textbox", { name: /^Title/ }).fill(title);
  await dialog
    .getByRole("textbox", { name: /^What must/ })
    .fill("Show the seconds too.");
  await dialog.getByRole("radio", { name: /^Executor/ }).check();
  await dialog.getByText("builds from it", { exact: true }).waitFor();
  await dialog.getByRole("button", { name: "Start Planner" }).click();
  await dialog.waitFor({ state: "detached" });
  await work.getByRole("button", { name: title }).click();
  await later(now.getByText("Finished on this Mac"), { within: 20_000 });
  await dialog.getByText("Design approved").waitFor();
  assert.doesNotMatch(await dialog.innerText(), never);
  await shot("designed");
  assert.deepEqual(crashes, []);
});

// Without an agent tool, the tasks are there to read, and nothing can start.
const idle = proveDemo(async (demo) => {
  const { page, map, dialog, button, shot, narrow, wide, fits } = demo;
  const { tab, visit } = stepsOf(demo);
  const reason = "This project has no agent tool, so nothing can start here.";
  const starts =
    /^(New agent|Start |Reuse agent|Talk to|Review |Fix |Resume|Try again)/;
  const allOff = async (area) => {
    const all = area.getByRole("button", { name: starts });
    for (const one of await all.all())
      assert(await one.isDisabled(), await one.innerText());
    return all.count();
  };
  await visit("projects/recipes");
  await button("Change services").click();
  await button("Change agents").click();
  await dialog
    .getByRole("group", { name: "Agents" })
    .getByLabel("None")
    .check();
  await button("Save").click();
  await dialog.waitFor({ state: "detached" });
  await map.getByText(reason).first().waitFor();
  assert((await allOff(map)) > 0);
  await map
    .locator(".project-tabs")
    .getByRole("button", { name: /^Tasks/ })
    .click();
  // An agent, a plan that waits, and a plan that asks. Each one says why, with the link.
  for (const [row, name] of [
    ["Cook In a workflow", "agent"],
    ["Cook is planned", "planned"],
    ["Cook needs your choice", "asks"],
  ]) {
    const [bot, rest] = [row.slice(0, 4), row.slice(5)];
    await map
      .getByRole("button")
      .filter({ hasText: bot })
      .filter({ hasText: rest })
      .first()
      .click();
    await dialog.getByText(reason).first().waitFor();
    for (const more of await dialog
      .locator("summary")
      .filter({ hasText: /^More$/ })
      .all())
      await more.click();
    assert((await allOff(dialog)) >= 2, name);
    await narrow();
    assert(await fits(dialog), name);
    await shot("off-phone-" + name);
    await wide();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
  }
  // A step of an approved plan, and a conversation.
  assert((await map.getByRole("button", { name: /^Try again/ }).count()) > 0);
  await allOff(map);
  await map
    .getByRole("group", { name: "Conversations" })
    .getByRole("button", { name: /^Project chat/ })
    .first()
    .click();
  await button("Start a conversation").click();
  await dialog.getByText(reason).waitFor();
  assert(await button("Start conversation").isDisabled());
  await shot("off-chat");
  await dialog.getByRole("button", { name: "Open Services" }).click();
  await dialog.getByRole("heading", { name: "Services of recipes" }).waitFor();
});

await Promise.all([finished, whole, planned, designed, idle]);
