import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";
import { later } from "./lib/page.mjs";
import { areaViewsOf, viewsOf } from "./lib/views.mjs";

// The demo plays the server, so nothing here starts an agent or sends it a message.
const answered = "Read the weather of my town";
const asking = "Save space for the photos";
const question = "Can the app delete the photos that are older than one year?";

const focused = (at) => at.evaluate((el) => el === document.activeElement);

await proveDemo(async (demo) => {
  const { page, base, map, dialog, button, tabs, nav, card } = demo;
  const { attention, narrow, wide, fits, shot, now, openLine } = demo;
  const area = areaViewsOf(demo);
  const views = viewsOf(demo);
  const { keyboard } = page;
  const visit = async (hash) => {
    await page.goto("about:blank");
    await page.goto(base + "/?demo#" + hash);
  };
  const said = (text) =>
    page.locator(".toast").filter({ hasText: text }).waitFor();
  const setting = page.getByRole("combobox", {
    name: "Who answers a blocked agent?",
  });
  const box = map.getByRole("listitem").filter({ has: setting });
  const workflowOf = async (project) => {
    await visit("projects/" + project);
    await tabs.getByText("Workflow").click();
    await setting.waitFor();
  };

  // A project has You until the owner changes it.
  await workflowOf("recipes");
  assert.equal(await setting.inputValue(), "you");
  assert.deepEqual(await setting.locator("option").allTextContents(), [
    ...["You", "Chief of Staff"],
  ]);
  await box.getByText("you answer its agent").waitFor();
  const chooseLead = async () => {
    await setting.focus();
    await keyboard.press("C");
    await dialog
      .getByRole("heading", {
        name: "Let the Chief of Staff answer in recipes?",
      })
      .waitFor();
  };
  await chooseLead();
  for (const risk of [
    "Nobody else reads an answer before the agent gets it.",
    "An answer gives no permission.",
    "Each look is a message in the conversation of the task",
  ])
    await dialog.getByText(risk).waitFor();
  await views("confirm");
  await button("Cancel").focus();
  await keyboard.press("Enter");
  await dialog.waitFor({ state: "detached" });
  assert.equal(await setting.inputValue(), "you");
  assert(await focused(setting));
  await chooseLead();
  await button("Let it answer").focus();
  await keyboard.press("Enter");
  await dialog.waitFor({ state: "detached" });
  await said("The Chief of Staff answers from now on");
  assert.equal(await setting.inputValue(), "lead");
  assert(await focused(setting));
  await area("setting", box);
  // The way back asks nothing.
  await keyboard.press("Y");
  await said("You answer from now on");
  assert.equal(await dialog.count(), 0);
  assert.equal(await setting.inputValue(), "you");

  // Without a Chief of Staff, the page offers to create one.
  await visit("projects/browser");
  await tabs.getByText("Team").click();
  await map.locator(".row.bot").filter({ hasText: "Chief of Staff" }).click();
  await button("Delete").click();
  await button("Delete bot").click();
  await dialog.waitFor({ state: "detached" });
  await tabs.getByText("Workflow").click();
  assert(await setting.isDisabled());
  await area("no-bot", box);
  await box.getByRole("button", { name: "Create a bot" }).click();
  await button("Create bot").click();
  await dialog.waitFor({ state: "detached" });
  await setting.and(page.locator(":enabled")).waitFor();

  // The plan says that the Chief of Staff answered, and links to the task.
  const plan = page.getByRole("region", { name: "Plan at work" });
  const blocked = dialog.getByRole("region", { name: "Blocked agents" });
  await visit("projects/plants/tasks");
  const answeredStep = plan.locator("details.step").filter({
    has: page.getByRole("heading", { name: answered }),
  });
  await answeredStep.locator("summary").focus();
  await keyboard.press("Enter");
  await plan.getByText("The Chief of Staff answered its agent.").waitFor();
  await area("plan", plan);
  await plan
    .getByRole("button", { name: "Read the answer for " + answered })
    .focus();
  await keyboard.press("Enter");
  await now.getByText("Writing the code").waitFor();
  const moment = blocked.locator("details");
  await moment.locator("summary").focus();
  if (!(await moment.evaluate((el) => el.open))) await keyboard.press("Enter");
  await blocked.getByText("one test fails").waitFor();
  await blocked.getByText("Run the tests again, up to three times.").waitFor();
  await blocked.getByText("this test fails at random").waitFor();
  await blocked.getByText("Ducky sent this answer to the agent.").waitFor();
  // The owner has nothing to do.
  assert.equal(await dialog.getByLabel("Your answer to the agent").count(), 0);
  await views("answered");
  await button("Close").click();
  await dialog.waitFor({ state: "detached" });

  // The task that asks is where the owner looks, with its one question.
  await nav.getByRole("button", { name: "Overview", exact: true }).click();
  await attention("plants");
  await card(asking).getByText("Needs you").waitFor();
  await card(asking).getByText(question).waitFor();
  assert.equal(await card(answered).getByText("Needs you").count(), 0);

  // The owner changes the suggested message and sends it from a phone, with the keyboard.
  await narrow();
  await card(asking).getByRole("button").first().click();
  await now.getByText("Needs you", { exact: true }).waitFor();
  await now.getByText("Its reason").click();
  await now.getByText("deletes stored photos").first().waitFor();
  const text = now.getByLabel("Your answer to the agent");
  assert.match(await text.inputValue(), /^Keep every photo/);
  await openLine("Decisions");
  await blocked.getByText("Two ways can save space").waitFor();
  assert(await fits(dialog));
  await shot("asks-phone");
  await text.scrollIntoViewIfNeeded();
  await shot("answer-phone");
  await wide();
  await views("asks");
  await narrow();
  const send = button("Send to the agent");
  await text.focus();
  await keyboard.press("ControlOrMeta+a");
  await keyboard.press("Backspace");
  assert(await send.isDisabled());
  await keyboard.type("Keep every photo. Make the copies small.");
  await keyboard.press("Tab");
  assert(await focused(send));
  await keyboard.press("Enter");
  await said("Your answer goes to the agent soon");
  await send.waitFor({ state: "detached" });
  assert(await focused(now));
  await blocked
    .getByText("“Keep every photo. Make the copies small.”")
    .waitFor();
  assert(await fits(dialog));
  await later(now.getByText("Writing the code"), { within: 10_000 });
  await shot("sent-phone");
  await button("Close").click();
  await dialog.waitFor({ state: "detached" });
  await wide();
  await visit("overview");
});
