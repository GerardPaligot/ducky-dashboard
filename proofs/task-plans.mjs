import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";
import { contrast, useTheme } from "./lib/views.mjs";

// The planned agents of a task, in the list, in its panel and on what they wait for.
const recipe = (number) =>
  "/?demo#projects/recipes/tasks/" +
  encodeURIComponent("example/recipes#" + number);

// By the title of its task, because a planned step also names another task.
const rowOf = (rows, title) =>
  rows.filter({
    has: rows.page().locator(".task-node").filter({ hasText: title }),
  });

const listed = (rows, title) => rowOf(rows, title).locator(".teammates > li");

// The lines of each agent in a row of the list.
async function texts(rows, title) {
  const mates = listed(rows, title);
  await mates.first().waitFor();
  return (await mates.allInnerTexts()).map((t) =>
    t.split(/\s*\n\s*/).join(" · "),
  );
}

// The recipes have two agents at work, and a review that waits for a place.
async function noLimit(page, base) {
  const running = page.getByLabel("Agents at the same time");
  await page.goto(base + "/?demo#settings");
  await running.selectOption("none");
  await page.goto(base + "/?demo#projects/recipes/workflow");
  await running.selectOption("same");
  await page.locator(".toast").getByText("Limit saved").waitFor();
}

await proveDemo(async (demo) => {
  const { page, base, map, dialog, button, field, shot, rows } = demo;
  const { wide, narrow, fits, adjust, pickBot } = demo;
  const { now, openLine, openMore } = demo;
  const list = () => page.goto(base + "/?demo#projects/recipes/tasks");
  // The address changes without a reload, so the demo keeps what the proof did.
  const openRecipe = async (number, title) => {
    await page.goto(base + recipe(number));
    await dialog.getByRole("heading", { name: title }).waitFor();
  };
  const cards = dialog.locator(".plan-card");
  const readable = async (area) => {
    for (const [targets, limit] of [
      [area.locator(".round"), 3],
      [area.locator(".bot-picture"), 3],
      [area.locator("b, small, p, summary, .status, .inline-action"), 4.5],
    ])
      for (const target of await targets.all()) {
        if (!(await target.isVisible())) continue;
        const value = await contrast(target);
        assert(value >= limit, `${value} for ${await target.textContent()}`);
      }
    // The dashes have a color of their own.
    for (const round of await area.locator(".round.planned").all()) {
      const same = await round.evaluate(
        (el) =>
          getComputedStyle(el).borderTopStyle === "dashed" &&
          getComputedStyle(el).borderTopColor ===
            getComputedStyle(el.querySelector(".bot-picture")).color,
      );
      assert(same);
    }
  };

  // The list says who works, who is planned and what each one waits for.
  await list();
  await rows.first().waitFor();
  for (const [title, expected] of [
    ["Show one step at a time", ["Cook · PR #61 open"]],
    [
      "Send the shopping list to a phone",
      ["Cook is planned · Starts when #61 is merged"],
    ],
    [
      "Load the photos faster",
      ["Swift · Working", "Taster is planned · Starts when Swift finishes"],
    ],
    [
      "Search by ingredient",
      ["Cook did not start · #30 was closed without a merge."],
    ],
    ["Print a recipe on one page", ["Cook may have started · Check Paseo"]],
    [
      "Rate a recipe with stars",
      [
        "Cook needs your choice · An agent already works on this task: “#57 · Swift”.",
        "Swift · Working",
      ],
    ],
    ["Show the calories of a meal", ["Cook · Finished", "+3 finished"]],
  ])
    assert.deepEqual(await texts(rows, title), expected);
  // Two steps of the plan of the Chief of Staff are on its card, and not in the list.
  for (const [title, expected] of [
    [
      "List the amounts in a table",
      [/\bSwift\b/, /Needs you/, /Choose a Claude account that is signed in\./],
    ],
    ["Show the steps in large letters", [/\bCook\b/, /After step 3 is merged/]],
  ]) {
    const step = map.locator(".roadmap li").filter({ hasText: title });
    for (const text of expected) assert.match(await step.innerText(), text);
    assert.equal(await rowOf(rows, title).count(), 0);
  }
  await rowOf(rows, "Scale a recipe for more people")
    .getByText("No agent", { exact: true })
    .waitFor();
  // Only the agents that did not start have dashes.
  assert.equal(
    await listed(rows, "Load the photos faster")
      .locator(".round.planned")
      .count(),
    1,
  );
  await rows.last().scrollIntoViewIfNeeded();
  for (const theme of ["dark", "light"]) {
    await useTheme(page, theme);
    await readable(rows.filter({ hasText: "Load the photos faster" }));
    await readable(rows.filter({ hasText: "Search by ingredient" }));
    await readable(rows.filter({ hasText: "Print a recipe on one page" }));
    await shot("list-" + theme);
    await narrow();
    assert(await fits(map));
    await rows.last().scrollIntoViewIfNeeded();
    await shot("list-mobile-" + theme);
    await wide();
  }
  await useTheme(page, "dark");

  // A row has three agents at most, and says how many it leaves out.
  await page.goto(base + "/?demo#projects/notes/tasks");
  const many = await texts(rows, "Search in every note");
  assert.equal(many.length, 5);
  assert.deepEqual(many.slice(3), ["+3 more", "+1 finished"]);
  await button("+3 more").click();
  await dialog.getByRole("heading", { name: "Search in every note" }).waitFor();
  // The line with all of them is open.
  await dialog
    .getByRole("region", { name: "Agents", exact: true })
    .locator(".session")
    .first()
    .waitFor();
  await button("Close").click();

  // The panel has the plan above the actions, with the next steps and the prompt.
  await openRecipe(52, "Send the shopping list to a phone");
  await cards.getByText("Cook starts by itself").waitFor();
  assert.equal(await cards.count(), 1);
  assert.match(
    (await cards.innerText()).replace(/\s+/g, " "),
    /when #61 Show one step at a time is merged Then Cook opens the PR Taster reviews Cook fixes you merge/,
  );
  await openMore();
  await dialog.getByText("No agent has worked on this task yet.").waitFor();
  assert.equal(await dialog.getByText("has no agent yet").count(), 0);
  await dialog.getByText("See the prompt").click();
  await dialog.locator(".plan-prompt pre").getByText("issues/52").waitFor();
  await dialog.getByText("See the prompt").click();
  for (const theme of ["dark", "light"]) {
    await useTheme(page, theme);
    await readable(now);
    await shot("panel-" + theme);
    await narrow();
    assert(await fits(dialog));
    await shot("panel-mobile-" + theme);
    await wide();
  }
  await useTheme(page, "dark");

  // A second agent is not started by mistake.
  await button("Start another agent").click();
  await dialog
    .getByText(
      "Cook is planned for this task. Starts when #61 is merged (Show one step at a time).",
    )
    .waitFor();
  await shot("second-agent-dark");
  await pickBot("Cook");
  await button("Start Sage").click({ trial: true });
  await button("Cancel").click();

  // Its link opens the pull request, which names what starts after it.
  await button("#61 Show one step at a time").click();
  await dialog
    .getByText("Cook starts on Send the shopping list to a phone after this.")
    .waitFor();
  await shot("pull-dark");
  await button("Send the shopping list to a phone").click();
  await cards.waitFor();

  // Change returns to the task, and so does leaving the form.
  await button("Change").click();
  await dialog.locator(".launch-actions").waitFor();
  assert.equal(await dialog.locator(".already-planned").count(), 0);
  await button("Cancel").click();
  await cards.getByText("#61 Show one step").waitFor();
  await button("Change").press("Enter");
  await adjust();
  await field("Start when").selectOption("task");
  await field("Task to wait for").selectOption("example/recipes#51");
  await button("Plan Cook").click();
  await dialog
    .getByRole("heading", { name: "Send the shopping list to a phone" })
    .waitFor();
  await cards.getByText("is completed").waitFor();
  assert.equal(await cards.count(), 1);
  assert.match(page.url(), /tasks\/example%2Frecipes%2352$/);

  // The other side of a task, and of an agent.
  await button("Show one step at a time").first().click();
  await openLine("Linked tasks");
  await dialog
    .getByText("Cook starts on Send the shopping list to a phone after this.")
    .waitFor();
  await openRecipe(53, "Load the photos faster");
  await openLine("Agents");
  await button("Swift").click();
  await dialog
    .getByText("Taster starts on Load the photos faster after this.")
    .waitFor();
  // The address is already the one of this task.
  await dialog
    .locator(".starts-after")
    .getByRole("button", { name: "Load the photos faster" })
    .click();
  await cards.getByText("Taster starts by itself").waitFor();

  // One that needs the owner names what is gone, without a link.
  await openRecipe(54, "Search by ingredient");
  await now.getByText("Cook did not start").waitFor();
  await cards.getByText("#30 was closed without a merge.").waitFor();
  assert.equal(await cards.getByRole("button", { name: /#30/ }).count(), 0);
  await cards.locator("b").getByText("#30 Name each ingredient").waitFor();
  await readable(now);
  await shot("stopped-dark");
  await button("Start now").press("Enter");
  await cards.waitFor({ state: "detached" });
  // The card changes its height once Ducky confirmed the start.
  await now.getByText("Writing the code", { exact: true }).waitFor();
  await (
    await openLine("Agents")
  )
    .locator(".session")
    .getByText("Working")
    .waitFor();
  await openMore();
  await button("New agent").waitFor();
  await list();
  assert.deepEqual(await texts(rows, "Search by ingredient"), [
    "Cook · Working",
  ]);

  // One that is not confirmed can only be dismissed.
  await openRecipe(55, "Print a recipe on one page");
  await cards.getByText("Check Paseo before you start another one").waitFor();
  await openMore();
  await dialog.getByText("An agent may be running on this task.").waitFor();
  assert.equal(await dialog.getByText("No agent has worked").count(), 0);
  assert.deepEqual(
    (await cards.locator(".primary, .secondary").allInnerTexts()).map((t) =>
      t.trim(),
    ),
    ["Dismiss"],
  );
  await shot("unconfirmed-dark");
  await button("Dismiss").click();
  await dialog.getByText("This task has no agent yet.").waitFor();
  assert.equal(await cards.count(), 0);
  // Nor is it in a closed line.
  assert.equal(
    await dialog.getByRole("heading", { name: "Agents" }).count(),
    0,
  );

  // A pause is said in the list, on the card and before a merge.
  const toggle = page.getByRole("switch", { name: /Start planned agents/ });
  await page.goto(base + "/?demo#agents");
  await toggle.click();
  await page.getByText("Paused", { exact: true }).waitFor();
  await list();
  assert.deepEqual(await texts(rows, "Send the shopping list"), [
    "Cook is planned · Starts when Show one step at a time is completed · Planned starts are paused",
  ]);
  const merging = async () => {
    await openRecipe(51, "Show one step at a time");
    await button("Merge recipes #61").click();
    await dialog
      .getByText("Cook starts on Send the shopping list to a phone after this.")
      .waitFor();
  };
  await merging();
  await dialog.getByText("so nothing starts by itself").waitFor();
  await shot("merge-paused-dark");
  await button("Cancel").click();
  await openRecipe(52, "Send the shopping list to a phone");
  await cards.getByText("Planned starts are paused in").waitFor();
  assert.equal(await cards.getByText("starts by itself").count(), 0);
  await shot("paused-dark");
  await cards.getByRole("link", { name: "Agents" }).click();
  await toggle.click();
  await page.getByText("On", { exact: true }).waitFor();

  // A tool that does not answer holds the start back, and the card says it.
  await list();
  await button("Simulate: Paseo does not answer").click();
  await openRecipe(52, "Send the shopping list to a phone");
  await cards.getByText(/Paseo (does|did) not answer/).waitFor();
  assert(await button("Start now").isDisabled());
  await list();
  await button("Simulate: Paseo answers again").click();

  // Without a limit, nothing else holds the start back.
  await noLimit(page, base);

  // The merge completes the task, which starts the agent.
  await merging();
  assert.equal(await dialog.getByText("nothing starts by itself").count(), 0);
  await shot("merge-dark");
  await narrow();
  assert(await fits(dialog));
  await shot("merge-mobile");
  await wide();
  await dialog.getByRole("button", { name: "Merge", exact: true }).click();
  await dialog.getByRole("heading", { name: "Merge recipes #61" }).waitFor({
    state: "detached",
  });
  await list();
  await listed(rows, "Send the shopping list").getByText("Working").waitFor();
  assert.deepEqual(await texts(rows, "Send the shopping list"), [
    "Cook · Working",
  ]);

  // Cancel removes the plan, and the task has its agent as before. Also on a phone.
  await narrow();
  await openRecipe(53, "Load the photos faster");
  await openLine("Agents");
  await button("Cancel plan").press("Enter");
  await cards.waitFor({ state: "detached" });
  await openMore();
  await button("New agent").waitFor();
  await wide();
  await list();
  assert.deepEqual(await texts(rows, "Load the photos faster"), [
    "Swift · Working",
  ]);
});

// The merge of the pull request that a plan waits for says who starts. The agent then
// starts as soon as it has a place.
await proveDemo(async ({ page, base, rows, dialog, button }) => {
  await page.goto(base + recipe(51));
  await button("Merge recipes #61").click();
  await dialog
    .getByText("Cook starts on Send the shopping list to a phone after this.")
    .waitFor();
  await dialog.getByRole("button", { name: "Merge", exact: true }).click();
  await dialog
    .getByRole("heading", { name: "Merge recipes #61" })
    .waitFor({ state: "detached" });
  // The project already has all the agents that it can run, so the card names the limit.
  await page.goto(base + recipe(52));
  const card = dialog.locator(".plan-card");
  await card.getByText("2 of 2 agents are running in this project.").waitFor();
  await card.getByRole("link", { name: "Change this limit" }).click();
  await dialog.waitFor({ state: "detached" });
  assert.equal(new URL(page.url()).hash, "#projects/recipes/workflow");
  await noLimit(page, base);
  await page.goto(base + "/?demo#projects/recipes/tasks");
  await listed(rows, "Send the shopping list").getByText("Working").waitFor();
});

// Outside the page of its project, no address keeps the task open behind the form.
await proveDemo(async ({ page, base, dialog, button, field, ...demo }) => {
  await page.goto(base + "/?demo");
  await page.getByRole("heading", { name: /^Planned agents/ }).waitFor();
  await page.keyboard.press("Control+k");
  await dialog.getByRole("textbox", { name: "Search" }).fill("to a phone");
  await dialog
    .getByRole("button", { name: /^Task.*Send the shopping list to a phone/s })
    .click();
  const card = dialog.locator(".plan-card");
  const title = dialog.getByRole("heading", {
    name: "Send the shopping list to a phone",
  });
  await button("Change").click();
  await dialog.locator(".launch-actions").waitFor();
  await button("Cancel").click();
  await title.waitFor();
  await card.getByText("#61 Show one step").waitFor();
  await button("Change").click();
  await demo.adjust();
  await field("Start when").selectOption("task");
  await field("Task to wait for").selectOption("example/recipes#51");
  await button("Plan Cook").click();
  await card.getByText("is completed").waitFor();
  await title.waitFor();
  assert.equal(await page.locator("h1").innerText(), "Overview");
});

// A long title is cut on one line. The mouse and the keyboard show it whole.
await proveDemo(async ({ page, base, rows, button, dialog, shot, ...demo }) => {
  const { adjust, pickBot } = demo;
  await page.goto(base + "/?demo#projects/browser/tasks/2001");
  await button("Start").click();
  await pickBot("Implementer");
  await adjust();
  await dialog.getByLabel("Start later").check();
  await button("Plan Implementer").click();
  // The panel of the task comes back, with the new plan.
  await dialog.locator(".plan-card").waitFor();
  await page.setViewportSize({ width: 760, height: 900 });
  await page.goto(base + "/?demo#projects/browser/tasks");
  // The task leaves the plan that waits for an answer, and is in the list again.
  await button("Refuse").click();
  await button("Refuse plan").click();
  const line = rows
    .filter({ hasText: "Let people edit shortcuts" })
    .locator(".teammate");
  const cut = line.locator(".cut");
  await cut.waitFor();
  // Nothing goes over the next column.
  const columns = line.locator("xpath=ancestor::*[@class='project-task']/div");
  assert.deepEqual(
    await columns.evaluateAll((all) =>
      all.map((el) => el.scrollWidth <= el.clientWidth),
    ),
    [true, true, true],
  );
  assert.deepEqual(
    await cut.evaluate((el) => [
      el.scrollWidth > el.clientWidth,
      el.getClientRects().length,
    ]),
    [true, 1],
  );
  const whole = page.locator(".tip");
  const text = "Starts when Add a shortcut for new tabs is completed";
  // What a screen reader says is never cut.
  await rows.getByRole("button", { name: text }).waitFor();
  await line.hover();
  await whole.getByText(text).waitFor();
  await shot("whole-dark");
  await page.mouse.move(0, 0);
  await whole.waitFor({ state: "detached" });
  await line.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await whole.getByText(text).waitFor();
  await line.hover();
  await whole.waitFor();
  await page.keyboard.press("Escape");
  await whole.waitFor({ state: "hidden" });
  await page.keyboard.press("Enter");
  await dialog.locator(".plan-card").waitFor();
});

// A step of a plan of the Chief of Staff is on its task too. Its decisions are on the
// card of the plan.
await proveDemo(async (demo) => {
  const { page, base, map, rows, dialog, button, shot } = demo;
  const { wide, narrow, fits } = demo;
  const card = dialog.locator(".plan-card");
  const steps = map.getByRole("region", { name: "Plan at work" });
  // A plan that waits for an answer planned nothing yet.
  await page.goto(base + "/?demo#projects/browser/tasks/2001");
  // A task of it still has no agent.
  await demo.openMore();
  await dialog.getByText("This task has no agent yet.").waitFor();
  assert.equal(await card.count(), 0);
  assert.equal(
    await dialog.getByRole("heading", { name: "Agents" }).count(),
    0,
  );
  // Once it is refused, the list has the task again, without an agent.
  await page.goto(base + "/?demo#projects/browser/tasks");
  await button("Refuse").click();
  await button("Refuse plan").click();
  await rowOf(rows, "Let people edit shortcuts")
    .getByText("No agent", { exact: true })
    .waitFor();

  await page.goto(base + recipe(91));
  await card.getByText("Cook starts by itself").waitFor();
  await card
    .getByText("when the work of “List the amounts in a table” is merged")
    .waitFor();
  await demo.openMore();
  await dialog.getByText("No agent has worked on this task yet.").waitFor();
  for (const theme of ["dark", "light"]) {
    await useTheme(page, theme);
    await shot("step-" + theme);
    await narrow();
    assert(await fits(dialog));
    await shot("step-mobile-" + theme);
    await wide();
  }
  await useTheme(page, "dark");
  // A second agent on this task would stop the step.
  await button("Start another agent").click();
  await dialog
    .getByText(
      "Cook is planned for this task. Starts when the work of “List the amounts in a table” is merged.",
    )
    .waitFor();
  await button("Cancel").click();

  await page.goto(base + "/?demo#agents");
  const toggle = page.getByRole("switch", { name: /Start planned agents/ });
  await toggle.click();
  await page.goto(base + recipe(91));
  await card.getByText("Planned starts are paused in").waitFor();
  assert.equal(await card.getByText("starts by itself").count(), 0);
  await page.goto(base + "/?demo#agents");
  await toggle.click();

  await page.goto(base + recipe(90));
  await demo.now.getByText("Swift did not start").waitFor();
  await card.getByText("Choose a Claude account that is signed in.").waitFor();
  await shot("step-stopped-dark");
  await button("Open the plan").press("Enter");
  await dialog.waitFor({ state: "detached" });
  await steps.waitFor();
  assert(await steps.evaluate((el) => el === document.activeElement));

  // Once it started, the task has only its agent.
  await steps.getByRole("button", { name: /^Try again: List/ }).click();
  await dialog.getByRole("button", { name: "Try again" }).click();
  await dialog.waitFor({ state: "detached" });
  const started = steps
    .locator("li")
    .filter({ hasText: "List the amounts in a table" });
  await started
    .locator(".task-state")
    .getByText(/at work|writing/i)
    .waitFor();
  await page.goto(base + recipe(90));
  await demo.openLine("Agents");
  // The row of the conversation with the Chief of Staff is no agent.
  const mates = dialog.locator(".session:not(.task-talk *)");
  await mates.filter({ hasText: "Swift" }).getByText("Working").waitFor();
  assert.equal(await mates.count(), 1);
  assert.equal(await card.count(), 0);
});
