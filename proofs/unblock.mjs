import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";
import { later } from "./lib/page.mjs";
import { areaViewsOf, viewsOf } from "./lib/views.mjs";
import { workflowIn } from "./lib/workflow.mjs";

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
  const blockedLine = workflowIn(page).line("Blocked agent");
  const setting = blockedLine.choice("Who answers a blocked agent?");
  const box = blockedLine.at;
  const workflowOf = async (project) => {
    await visit("projects/" + project);
    await tabs.getByText("Workflow").click();
    await blockedLine.open();
  };

  // A project does as its team until the owner changes it, and My team says You.
  await workflowOf("poems");
  await setting.is("Same as My team");
  assert.deepEqual(await setting.group.getByRole("button").allInnerTexts(), [
    ...["Same as My team", "You"],
    ...["You, then the Chief of Staff", "Chief of Staff"],
  ]);
  await box.getByText("My team says You.").waitFor();
  await blockedLine.stateIs("You");
  await area("setting-team", box);
  const chooseLead = async () => {
    await setting.value("Chief of Staff").focus();
    await keyboard.press("Enter");
    await dialog
      .getByRole("heading", {
        name: "Let the Chief of Staff answer in poems?",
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
  await setting.is("Same as My team");
  assert(await focused(setting.value("Chief of Staff")));
  await chooseLead();
  await button("Let it answer").focus();
  await keyboard.press("Enter");
  await dialog.waitFor({ state: "detached" });
  await said("The Chief of Staff answers from now on");
  await setting.is("Chief of Staff");
  assert(await focused(setting.value("Chief of Staff")));
  await area("setting", box);
  // The way back asks nothing.
  await setting.value("You").focus();
  await keyboard.press("Enter");
  await said("You answer from now on");
  assert.equal(await dialog.count(), 0);
  await setting.is("You");
  await setting.value("Same as My team").click();
  await said("Same as My team from now on");
  assert.equal(await dialog.count(), 0);

  // Without a Chief of Staff, the page offers to create one.
  await visit("projects/browser");
  await tabs.getByText("Team").click();
  await map.locator(".row.bot").filter({ hasText: "Chief of Staff" }).click();
  await button("Delete").click();
  await button("Delete bot").click();
  await dialog.waitFor({ state: "detached" });
  await tabs.getByText("Workflow").click();
  await blockedLine.open();
  await box.getByText("This project has no Chief of Staff.").waitFor();
  assert(await setting.value("Chief of Staff").isDisabled());
  await area("no-bot", box);
  await box.getByRole("button", { name: "Create a bot" }).click();
  await button("Create bot").click();
  await dialog.waitFor({ state: "detached" });
  await box.getByText("has no Chief of Staff").waitFor({ state: "detached" });

  // The step goes on, and its task says that the Chief of Staff answered.
  const plan = page.getByRole("region", { name: "Plan at work" });
  const blocked = dialog.getByRole("region", { name: "Blocked agents" });
  await visit("projects/plants/tasks");
  const answeredStep = plan.getByRole("button", { name: answered });
  await answeredStep.getByText("Writing the code").waitFor();
  await area("plan", plan);
  await answeredStep.focus();
  await keyboard.press("Enter");
  await now.getByText("Writing the code").waitFor();
  await openLine("Decisions");
  const moment = blocked.locator("details");
  await moment.locator("summary").focus();
  if (!(await moment.evaluate((el) => el.open))) await keyboard.press("Enter");
  await blocked.getByText("one test fails").waitFor();
  await blocked.getByText("Run the tests again, up to three times.").waitFor();
  await blocked.getByText("this test fails at random").waitFor();
  await blocked.getByText("The Chief of Staff", { exact: true }).waitFor();
  await blocked.getByText("Ducky sent this answer to the agent.").waitFor();
  // The owner has nothing to do.
  assert.equal(await dialog.getByLabel("Your answer to the agent").count(), 0);
  await views("answered");
  await button("Close").click();
  await dialog.waitFor({ state: "detached" });

  // The task that asks is where the owner looks, with its one question of three.
  await nav.getByRole("button", { name: "Overview", exact: true }).click();
  await attention("plants");
  await card(asking).getByText("Needs you").waitFor();
  await card(asking).getByText(question).waitFor();
  assert.equal(await card(answered).getByText("Needs you").count(), 0);

  // The owner changes the suggested message and sends it from a phone, with the keyboard.
  // What the Chief of Staff answered is below, and stays as it is.
  await narrow();
  await card(asking).getByRole("button").first().click();
  await now.getByText("Needs you", { exact: true }).waitFor();
  await now.getByText("Its reason").click();
  await now.getByText("deletes stored photos").first().waitFor();
  const text = now.getByLabel("Your answer to the agent");
  assert.match(await text.inputValue(), /^Keep every photo/);
  assert.equal(await now.locator("textarea:visible").count(), 1);
  await openLine("Decisions");
  await blocked.getByText("Two ways can save space").waitFor();
  // It came back twice, and is still one line.
  await blocked.getByText("This block came back 2 times").waitFor();
  assert.equal(await blocked.locator("details.final-check").count(), 1);
  assert(await fits(dialog));
  await shot("asks-phone");
  await text.scrollIntoViewIfNeeded();
  await shot("answer-phone");
  await wide();
  await views("asks");
  await now.getByText("The Chief of Staff answered 2 other questions").click();
  const size = now.getByRole("region", { name: /^How large can/ });
  assert.equal(
    await size.getByRole("textbox").inputValue(),
    "1600 pixels on the long side.",
  );
  await size.getByText("never shows a photo larger").waitFor();
  await views("asks-all");
  await narrow();
  const send = button("Send to the agent");
  await text.focus();
  await keyboard.press("ControlOrMeta+a");
  await keyboard.press("Backspace");
  assert(await send.isDisabled());
  await keyboard.type("Keep every photo. Make the copies small.");
  assert(await send.isEnabled());
  await send.focus();
  await keyboard.press("Enter");
  await said("Your answer goes to the agent soon");
  await send.waitFor({ state: "detached" });
  assert(await focused(now));
  // Each question says who answered it.
  const answerOf = (name) => blocked.getByRole("region", { name });
  const mine = answerOf(question);
  await mine.getByText("Keep every photo. Make the copies small.").waitFor();
  await mine.getByText("You", { exact: true }).waitFor();
  await answerOf(/^How large can/)
    .getByText("The Chief of Staff", { exact: true })
    .waitFor();
  assert(await fits(dialog));
  await later(now.getByText("Writing the code"), { within: 10_000 });
  await shot("sent-phone");
  await button("Close").click();
  await dialog.waitFor({ state: "detached" });
  await wide();
  await visit("overview");
});

// The questions of the bot that writes a design. The owner has two of the three, and one
// click on a phone sends what is recommended.
await proveDemo(async (demo) => {
  const { page, base, dialog, button, nav, card } = demo;
  const { attention, narrow, wide, fits, shot, now, openLine } = demo;
  const views = viewsOf(demo);
  const title = "Say how hard a recipe is";
  const all = button("Send all the recommendations");
  const blocked = dialog.getByRole("region", { name: "Blocked agents" });
  const answerOf = (name) => blocked.getByRole("region", { name });
  await nav.getByRole("button", { name: "Overview", exact: true }).click();
  await attention("recipes");
  // Its task speaks for its agent, which waits inside its turn.
  await card(title).getByText("Needs you").waitFor();
  const agents = page.locator(".attention").filter({ hasText: "Sage" });
  assert.equal(await agents.getByText("Needs an answer").count(), 0);
  const open = async () => {
    await card(title).getByRole("button").first().click();
    await now.getByText("2 questions wait for you.").waitFor();
  };
  await open();
  const first = now.getByLabel("Your answer 1");
  const second = now.getByLabel("Your answer 2");
  assert.match(await first.inputValue(), /^The person who writes/);
  assert.match(await second.inputValue(), /^Yes\./);
  await all.waitFor();
  await views("design-asks");

  // What the owner writes for each question is there again after a dialog.
  await second.fill("No. Ask me for each old recipe.");
  await button("Send to the agent").waitFor();
  assert.equal(await all.count(), 0);
  await button("Close").click();
  await dialog.waitFor({ state: "detached" });
  await open();
  assert.equal(await second.inputValue(), "No. Ask me for each old recipe.");
  assert.match(await first.inputValue(), /^The person who writes/);
  await second.fill("Yes. Show nothing for a recipe without a level.");
  await all.waitFor();

  await narrow();
  assert(await fits(dialog));
  await all.scrollIntoViewIfNeeded();
  const { height } = await all.boundingBox();
  assert(height >= 32, `${height}`);
  await shot("send-all-phone");
  await all.click();
  await page
    .locator(".toast")
    .filter({ hasText: "Your answer goes to the agent soon" })
    .waitFor();
  await now.getByText("Writing the design", { exact: true }).waitFor();
  await openLine("Decisions");
  await blocked.getByText("You sent these answers to the agent.").waitFor();
  await blocked.getByText("The agent asked", { exact: true }).waitFor();
  await answerOf(/^Who says how hard/)
    .getByText("You", { exact: true })
    .waitFor();
  await answerOf(/^Where does the level go/)
    .getByText("The Chief of Staff", { exact: true })
    .waitFor();
  assert(await fits(dialog));
  await shot("design-sent-phone");
  // An answer is no approval. The owner gives that one after it, and the code starts.
  await later(now.getByText(/^The Chief of Staff decides .*at \d+:\d\d\.$/), {
    within: 10_000,
  });
  await openLine("Design");
  await button("Approve and start Cook").click();
  await now.getByText("Writing the code", { exact: true }).waitFor();
  await wide();

  // The one that the Chief of Staff answered writes again, and nobody has to do anything.
  await page.goto("about:blank");
  await page.goto(
    base + "/?demo#projects/recipes/tasks/example%2Frecipes%2339",
  );
  await now.getByText("Writing the design", { exact: true }).waitFor();
  assert.equal(await now.getByRole("textbox").count(), 0);
  await openLine("Decisions");
  await blocked.getByText("Write the design").waitFor();
  await blocked.getByText("Ducky sent this answer to the agent.").waitFor();
  await views("design-answered");
});
