import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";
import { planTools } from "./lib/plans.mjs";

// Two plans that run and one that waits for the owner in the same project, once on a computer
// and once on a phone, with the keyboard only. The demo starts no agent.
await proveDemo(async (demo) => {
  const { page, base, map, dialog, button, tabs, narrow, wide, fits, shot } =
    demo;
  const { card, stepsOf, numbersIn, focused, says, toast, enter, views } =
    planTools(demo);
  const { lineOf } = planTools(demo);
  const project = async () => {
    await page.goto("about:blank");
    await page.goto(base + "/?demo#projects/recipes/tasks");
    await lines.first().waitFor();
  };
  const plans = card("Plans");
  const lines = plans.locator(".plan-line");
  const line = (name) => lines.filter({ hasText: name });
  const speed = card("Speed · Plan at work");
  const search = card("Search · Plan at work");
  const accounts = card("Accounts · Plan to approve");
  const inPlan = (plan, name) =>
    plan.getByRole("button", { name, exact: true });
  const openLines = () =>
    lines.evaluateAll((all) =>
      all.map((b) => b.getAttribute("aria-expanded") === "true"),
    );

  // The one that needs the owner is open, and only that one.
  await project();
  assert.deepEqual(await lines.locator("b").allInnerTexts(), [
    "Speed",
    "Accounts",
    "Search",
  ]);
  assert.deepEqual(await openLines(), [true, false, false]);
  await line("Search").getByText("1 of 3 done", { exact: true }).waitFor();
  await line("Speed").getByText("Needs you", { exact: true }).waitFor();
  await line("Accounts").getByText("Plan to approve").waitFor();
  await map.getByRole("heading", { name: /^Not in a plan/ }).waitFor();
  await views("several", map, plans);

  // The first tab has the same lines, and each one leads to its plan.
  await enter(tabs.getByRole("button", { name: "Overview" }));
  await views("several-overview", map, plans);
  await enter(line("Search"));
  await focused(search);
  assert.deepEqual(await openLines(), [false, false, true]);

  for (const [size, resize] of [
    ["wide", wide],
    ["phone", narrow],
  ]) {
    await resize();
    await project();
    // A step that needs the owner. Only what waits for it is held.
    const stuck = stepsOf(speed).nth(2);
    await stuck.getByText("Needs you").waitFor();
    await stuck.getByText("Choose a Claude account").waitFor();
    // Its pull request is open, and the owner cannot merge it yet.
    const unmerged = stepsOf(speed).first();
    await unmerged
      .getByText("Not ready to merge · Needs an approval")
      .waitFor();
    assert.equal(await unmerged.locator(".task-actions").count(), 0);
    assert(await fits(map));
    await speed.scrollIntoViewIfNeeded();
    await shot("stuck-" + size);
    // The task has the rest of its step: it did not start, and its reviewer has a condition.
    const last = stepsOf(speed).last();
    const rest = await lineOf(last);
    for (const text of [
      "Step 4 of 4 in the plan “Speed”",
      "Stopwatch reviews only when more than documentation changed.",
    ])
      await rest.getByText(text, { exact: true }).waitFor();
    await rest.getByText(/step 3 \(“List the amounts in a table”\)/).waitFor();
    assert(await fits(dialog));
    await shot("line-plan-" + size);
    await page.keyboard.press("Escape");
    await focused(last.locator(".task-title"));
    // The one that failed can be tried again there too.
    const failed = await lineOf(stuck);
    await failed
      .getByRole("heading", { name: "Waiting for this step" })
      .waitFor();
    await failed
      .getByRole("button", {
        name: "Step 4 · Show the steps in large letters Waiting",
      })
      .waitFor();
    for (const label of ["Try again", "Leave out"])
      await failed.getByRole("button", { name: label }).waitFor();
    assert(await fits(dialog));
    await shot("line-plan-stuck-" + size);
    await enter(failed.getByRole("button", { name: /^Open the plan/ }));
    await dialog.waitFor({ state: "hidden" });
    // The plan is already there, so the focus goes back to the row.
    await focused(stuck.locator(".task-title"));
    const name = "List the amounts in a table";
    await enter(inPlan(speed, "Try again: " + name));
    await says("This starts a new agent with the prompt that you approved.");
    await shot("retry-" + size);
    await enter(dialog.getByRole("button", { name: "Try again" }));
    await toast("Ducky starts this step again");
    await stuck.getByText("At work").waitFor();
    await project();
    await enter(inPlan(speed, "Leave out: " + name));
    await says(
      "These steps then start without its work, once the rest that they wait for is done:",
    );
    await dialog.getByText("Show the steps in large letters").waitFor();
    assert(await fits(dialog));
    await shot("leave-" + size);
    await enter(button("Leave it out"));
    await toast("Step left out");
    // Only that one is folded. The other still needs the owner.
    await speed.getByText("1 step left out", { exact: true }).waitFor();
    assert.deepEqual(await numbersIn(stepsOf(speed)), [1, 2, 4]);
    await stepsOf(speed).nth(1).getByText("Needs you").waitFor();
    await stepsOf(speed).last().getByText("At work").waitFor();
    await project();

    // The proposal says which work can change the same files. It is only a guess.
    await enter(line("Accounts"));
    assert.deepEqual(await openLines(), [false, true, false]);
    const note = accounts.locator(".plan-files");
    await enter(note.locator("summary"));
    for (const text of [
      "This is a guess of the Chief of Staff.",
      "Not compared, because their files are not known: “Keep the recipes on two phones”",
    ])
      await note.getByText(text, { exact: true }).waitFor();
    assert(await fits(map));
    await note.scrollIntoViewIfNeeded();
    await shot("several-files-" + size);

    // A name belongs to one plan, and a new one changes nothing else.
    await enter(inPlan(accounts, "Rename the plan"));
    const field = dialog.getByLabel("Name");
    await field.fill("search");
    await dialog.getByText("Another plan has the name “Search”.").waitFor();
    assert(await button("Rename").isDisabled());
    await field.fill("People");
    assert(await fits(dialog));
    await shot("rename-" + size);
    await page.keyboard.press("Enter");
    await toast("Plan renamed");
    await line("People").waitFor();
    const people = card("People · Plan to approve");
    await focused(inPlan(people, "Rename the plan"));

    // A step names the task and the plan that it waits for.
    await enter(line("Search"));
    const filters = stepsOf(search).first();
    const large = "Show the steps in large letters";
    await filters.getByText(`After “${large}” (Speed) is merged`).waitFor();
    const about = await lineOf(filters);
    await about
      .getByText("Step 2 of 3 in the plan “Search”", { exact: true })
      .waitFor();
    await page.keyboard.press("Escape");
    await focused(filters.locator(".task-title"));

    // The form changes that wait, and the owner can stop the plan under it.
    await enter(line("Speed"));
    await enter(inPlan(speed, "Stop the plan"));
    await says("This step of another plan then needs you");
    await dialog.getByText("Filter the recipes by time (Search)").waitFor();
    assert(await fits(dialog));
    await shot("stop-loses-" + size);
    await enter(button("Stop the plan"));
    await toast("Plan stopped. Nothing new starts.");
    // What the owner has open stays open.
    await card("Speed · Stopped plan").waitFor();
    await line("Search").getByText("Needs you", { exact: true }).waitFor();
    await enter(line("Search"));
    const lost = "Filter the recipes by time";
    await filters.getByText("The plan “Speed” was stopped before").waitFor();
    assert.equal(await inPlan(search, "Try again: " + lost).count(), 0);
    await inPlan(search, "Leave out: " + lost).waitFor();
    assert(await fits(map));
    await search.scrollIntoViewIfNeeded();
    await shot("lost-" + size);
    await enter(inPlan(search, "Go on without it: " + lost));
    await toast("The step goes on without the other plan");
    await filters.getByText("At work").waitFor();
    assert.deepEqual(await numbersIn(stepsOf(search)), [2, 3]);
    await wide();
  }

  // The longest name leaves its progress whole on a phone, and its pencil is easy to hit.
  await narrow();
  await project();
  await enter(inPlan(speed, "Rename the plan"));
  const long = "Speed of every screen on an old phone ab";
  const name = dialog.getByLabel("Name");
  await name.fill(long);
  const [label, input] = await Promise.all([
    dialog.getByText("Name", { exact: true }).boundingBox(),
    name.boundingBox(),
  ]);
  assert(input.y > label.y + 10, "The label is above its field");
  await page.keyboard.press("Enter");
  await toast("Plan renamed");
  const heading = card(long + " · Plan at work").locator("h2");
  const done = heading.getByText("0 of 4 done", { exact: true });
  assert((await done.boundingBox()).height < 30, "The progress is on one line");
  const pencil = await inPlan(heading, "Rename the plan").boundingBox();
  assert(pencil.width >= 40 && pencil.height >= 40, "The pencil is large");
  assert(await fits(map));
  await heading.scrollIntoViewIfNeeded();
  await shot("long-name-phone");
  // The first tab keeps it short, with the progress of each plan at the end of its line.
  await enter(tabs.getByRole("button", { name: "Overview" }));
  await line(long).waitFor();
  const ends = await lines.evaluateAll((all) =>
    all.map((row) => {
      const [text, arrow] = [...row.children].slice(1);
      const right = (el) => el.getBoundingClientRect().right;
      return [right(text), right(arrow), right(row)].map(Math.round);
    }),
  );
  for (const [text, arrow, row] of ends) {
    assert.deepEqual([text, arrow], ends[0].slice(0, 2));
    assert(text < arrow && arrow < row);
  }
  assert(await fits(map));
  await plans.scrollIntoViewIfNeeded();
  await shot("long-name-overview-phone");
  await wide();

  // The form of a proposal has the steps of the plans that run.
  await project();
  await enter(line("Accounts"));
  await enter(inPlan(accounts, "Change"));
  await enter(
    dialog.getByRole("button", { name: "Wait for another plan before step 1" }),
  );
  const other = dialog.getByLabel("Step of another plan to wait for");
  await other.selectOption({ label: "Filter the recipes by time (Search)" });
  await narrow();
  assert(await fits(dialog));
  await other.scrollIntoViewIfNeeded();
  await shot("edit-other-phone");
  await wide();
  await enter(button("Save changes"));
  await toast("Plan changed. It waits for your approval.");
  await accounts
    .getByText("“Filter the recipes by time” (Search) finishes")
    .waitFor();
});
