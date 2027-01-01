import assert from "node:assert/strict";
import { proveDemo } from "./lib/demo.mjs";
import { areaViewsOf, viewsOf } from "./lib/views.mjs";
import { workflowIn } from "./lib/workflow.mjs";

// The demo plays the server, so nothing here starts an agent or merges a pull request.
const asking = "Remove a plant with its photos";
const question = "Must the photos also leave the backup?";
const sentBack = "Name a plant from its photo";
const merged = "Show the next watering on the icon";
const mine = "Sort the plants by room";
const open = "Let a neighbor water the plants";
const toTry = "Look at the icon on your phone";
const chief = "Chief of Staff";

const focused = (at) => at.evaluate((el) => el === document.activeElement);

await proveDemo(async (demo) => {
  const { page, base, map, dialog, button, tabs, nav, card, attention } = demo;
  const { rows, now, openLine, openMore } = demo;
  const area = areaViewsOf(demo);
  const views = viewsOf(demo);
  const { keyboard } = page;
  // With a scene, the demo begins in a later state. Its checks have new IDs after each
  // load, so the page would call what was sent before "Text that was not sent".
  const visit = async (hash, scene = "") => {
    if (scene) await page.evaluate(() => sessionStorage.clear());
    await page.goto("about:blank");
    await page.goto(`${base}/?demo=${scene}#${hash}`);
  };
  const workflowOf = async (project) => {
    await visit("projects/" + project);
    await tabs.getByText("Workflow").click();
    await last.open();
    await merges.group.waitFor();
  };
  const said = (text) =>
    page.locator(".toast").filter({ hasText: text }).waitFor();
  const openRun = async (title) => {
    await tabs.getByText("Tasks").click();
    await rows.getByText(title).click();
    await openLine("Decisions");
  };
  const notSent = dialog.getByRole("region", {
    name: "Text that was not sent",
  });
  const { line } = workflowIn(page);
  const [final, last, blocked] = ["Final check", "Merge", "Blocked agent"].map(
    line,
  );
  const merges = last.choice("Who merges?");
  const answerer = blocked.choice("Who answers a blocked agent?");

  // Without a Chief of Staff, the page offers to create one.
  await visit("projects/browser");
  await tabs.getByText("Team").click();
  await map.locator(".row.bot").filter({ hasText: "Chief of Staff" }).click();
  await button("Delete").click();
  await button("Delete bot").click();
  await dialog.waitFor({ state: "detached" });
  await tabs.getByText("Workflow").click();
  await final.open();
  await area("no-bot", map, final.at);
  await final.area.getByRole("button", { name: "Create a bot" }).click();
  await button("Create bot").waitFor();
  await button("Cancel").click();

  // Where one is, the step is empty until the owner chooses it.
  await workflowOf("recipes");
  await final.stateIs("Nobody");
  await merges.is("You");
  assert(await merges.value(chief).isDisabled());
  await last.says("Ducky merges nothing without a final check");
  // The button beside it leads to the line that solves it.
  await button("Choose the final check").focus();
  await keyboard.press("Enter");
  assert(await focused(final.summary));
  assert.equal((await final.offered()).length, 2);
  await final.area.locator(".bot-option").first().click();
  await said("Workflow saved");
  assert(await merges.value(chief).isEnabled());
  await merges.is("You");
  await area("chosen", map, final.at);

  // Only a confirmation lets Ducky merge. Everything here is done with the keyboard.
  const chooseLead = async () => {
    await merges.value(chief).focus();
    await keyboard.press("Enter");
    await dialog
      .getByRole("heading", { name: /^Let Ducky merge in / })
      .waitFor();
  };
  const confirm = button("Let Ducky merge");
  await chooseLead();
  for (const risk of [
    "Nobody else looks at the work before it is merged.",
    "It does not fit a project where a merge also deploys.",
    "It does not fit a repository that belongs to a company.",
    "Ducky starts an agent that failed again, once and without you.",
    "It decides alone about small doubts",
    "It asks you only when the task itself has to change",
  ])
    await dialog.getByText(risk).waitFor();
  // The answers to blocked agents come with it only if the owner says so.
  const answers = dialog.getByLabel("Let it also answer a blocked agent");
  assert.equal(await answers.isChecked(), false);
  await views("confirm");
  await button("Cancel").focus();
  await keyboard.press("Enter");
  await dialog.waitFor({ state: "detached" });
  await merges.is("You");
  assert(await focused(merges.value(chief)));
  await chooseLead();
  await answers.focus();
  await keyboard.press("Space");
  await confirm.focus();
  await keyboard.press("Enter");
  await dialog.waitFor({ state: "detached" });
  await said("Ducky merges from now on");
  await merges.is("Chief of Staff");
  assert(await focused(merges.value(chief)));
  await last.stateIs(chief);
  await blocked.open();
  await answerer.is("Chief of Staff");
  // The way back asks nothing.
  await merges.value("You").focus();
  await keyboard.press("Enter");
  await said("You merge from now on");
  assert.equal(await dialog.count(), 0);
  await merges.is("You");
  // Who answers stays, so the next question does not offer it again.
  await answerer.is("Chief of Staff");
  await merges.value("Chief of Staff").click();
  await confirm.waitFor();
  assert.equal(await answers.count(), 0);
  await button("Cancel").click();
  // Without the box, the answers stay as they are.
  await answerer.value("You").click();
  await merges.value("Chief of Staff").click();
  await answers.uncheck();
  await confirm.click();
  await dialog.waitFor({ state: "detached" });
  await merges.is("Chief of Staff");
  await answerer.is("You");
  await merges.value("You").click();
  await said("You merge from now on");

  // What helps to decide: the last answers, and what always needs the owner.
  await workflowOf("plants");
  await merges.is("Chief of Staff");
  const guard = last.area.getByRole("region", {
    name: "Ducky always asks you",
  });
  const path = guard.getByRole("textbox", { name: "File or folder" });
  const paths = () => guard.locator("li code").allTextContents();
  assert.deepEqual(await paths(), ["server/storage/", "**/*.sql"]);
  await path.focus();
  await keyboard.type("/etc");
  await guard.getByRole("alert").waitFor();
  assert(await button("Add").isDisabled());
  await keyboard.press("ControlOrMeta+a");
  await keyboard.type("docs/");
  await keyboard.press("Enter");
  await guard.getByText("docs/", { exact: true }).waitFor();
  assert.deepEqual(await paths(), ["server/storage/", "**/*.sql", "docs/"]);
  assert(await focused(path));
  assert.equal(await path.inputValue(), "");
  await said("List saved");
  await button("Remove server/storage/").focus();
  await keyboard.press("Enter");
  await button("Remove server/storage/").waitFor({ state: "detached" });
  assert(await focused(path));
  await area("setting", map, last.at);
  await area("guard", map, guard);

  // They are in the results, where the link of the line leads.
  await button("See the last answers of the final check").focus();
  await keyboard.press("Enter");
  const heading = map.getByRole("heading", { name: chief, exact: false });
  await heading.and(page.locator(":focus")).waitFor();
  assert.match(new URL(page.url()).hash, /results$/);
  const history = map.getByRole("region", { name: "Last answers" });
  await history
    .getByText(
      "6 answers were Merge until now. You merged 3 of them without asking for a change.",
    )
    .waitFor();
  assert.equal(await history.locator("details").count(), 10);
  await history.getByText("6 of 10 were decided without you.").waitFor();
  await history.locator("summary").filter({ hasText: merged }).click();
  await history.getByText("a new column, and no plant is lost").waitFor();
  await history.getByText("Ducky merged it.").waitFor();
  await area("history", map, history);
  // Another visit of the results does not jump there.
  await tabs.getByText("Overview").click();
  await tabs.getByText("Results").click();
  await history.waitFor();
  assert.equal(await heading.and(page.locator(":focus")).count(), 0);

  // The task that asks is where the owner looks, with its one question.
  await nav.getByRole("button", { name: "Overview", exact: true }).click();
  await attention("plants");
  await card(asking).getByText("Needs you").waitFor();
  await card(asking).getByText(question).waitFor();
  await card(mine).getByText("Ready to merge").waitFor();
  await card(merged).getByText("To try yourself").waitFor();
  await card(merged).getByText(toTry).waitFor();
  assert.equal(await card(sentBack).getByText("Needs you").count(), 0);
  await area("attention", map);

  // Each answer stays readable on its task.
  const decisions = dialog.getByRole("region", {
    name: "Decisions",
    exact: true,
  });
  const checks = decisions.locator("details");
  const steps = dialog.getByRole("region", { name: "Steps", exact: true });
  const step = steps
    .locator("ol > li")
    .filter({ hasText: "Final check" })
    .first();
  const close = async () => {
    await button("Close").click();
    await dialog.waitFor({ state: "detached" });
  };
  await openRun(sentBack);
  await now.getByText("Finishing the work").waitFor();
  await decisions.getByText("Send back", { exact: true }).waitFor();
  await decisions.getByText("Ducky sent it to").waitFor();
  assert.equal(await now.getByLabel("Your answer").count(), 0);
  await views("sent-back");
  await close();
  await openRun(merged);
  await now.getByText("Merged by Ducky").waitFor();
  await openLine("Steps");
  await step.getByText("Done").waitFor();
  await now.getByRole("link", { name: "Open #98" }).waitFor();
  // What was decided without the owner, and what only they can try.
  await checks
    .first()
    .locator("li")
    .getByText("in a new column")
    .first()
    .waitFor();
  const trying = now.getByRole("region", { name: "To try yourself" });
  await trying.getByText(toTry).waitFor();
  await views("merged");
  await trying.getByRole("button", { name: "Mark as done" }).focus();
  await keyboard.press("Enter");
  await said("Marked as done");
  await trying.waitFor({ state: "detached" });
  assert(await focused(now));
  await checks.first().locator("li").first().waitFor();
  // Nothing is left to do about this workflow.
  await openMore();
  assert.deepEqual(await now.getByRole("button").allInnerTexts(), [
    "New agent",
    "Reuse agent",
  ]);
  await close();
  await openRun(mine);
  await now.getByText("Ready to merge", { exact: true }).waitFor();
  await openLine("Steps");
  await steps.getByText("You merge this one yourself.").waitFor();
  await now.getByRole("button", { name: /^Merge/ }).waitFor();
  await views("ready");
  await close();

  // The owner answers the author. A new commit, a new check and the merge follow.
  await openRun(asking);
  await now.getByText("Needs you", { exact: true }).waitFor();
  await now.getByText(question).first().waitFor();
  assert.equal(await checks.count(), 2);
  await views("asks");
  await now.getByText("Data would be lost.").first().waitFor();
  const send = button("Send to the author");
  const reply = now.getByLabel("Your answer");
  // The recommendation can go as it is, or be changed before.
  assert.match(await reply.inputValue(), /^Keep the photos in the backup/);
  assert(await send.isEnabled());
  assert.match(await send.getAttribute("class"), /primary/);
  await reply.focus();
  await keyboard.press("ControlOrMeta+a");
  await keyboard.press("Backspace");
  assert(await send.isDisabled());
  // Both names are there before the choice, and one click away that Ducky merges after it.
  await now.getByText("Send to the author gives it to Gardener.").waitFor();
  await now.getByText(`New final check gives it to ${chief}.`).waitFor();
  await now.getByText("Its reason, and what each button does").click();
  await now
    .getByText("If the next answer is Merge, Ducky merges it.")
    .waitFor();
  await reply.focus();
  await keyboard.type("Yes, remove them there too.");
  await keyboard.press("Tab");
  assert(await focused(send));
  await keyboard.press("Enter");
  await said("Your answer goes to the agent soon");
  // The button is gone, and the focus stays in the card.
  await send.waitFor({ state: "detached" });
  assert(await focused(now));
  await checks.first().getByText("“Yes, remove them there too.”").waitFor();
  // The author pushed, and the new commit has its own check.
  await visit("projects/plants", "checking");
  await openRun(asking);
  await decisions.getByText("Checking", { exact: true }).waitFor();
  assert.equal(await checks.count(), 3);
  await checks.getByText("“Yes, remove them there too.”").waitFor();
  await checks.nth(1).getByText("The work has a new commit, so this").waitFor();
  await views("checking");
  await close();

  // Here the recommendation is to merge, which only the owner starts.
  await openRun(open);
  await now.getByText("Can everyone who has the link").first().waitFor();
  await now.getByText("It opens an access that the task").first().waitFor();
  await now.getByText("recommends to merge it").waitFor();
  const merge = now.getByRole("button", { name: /^Merge/ });
  assert.match(await merge.getAttribute("class"), /primary/);
  assert.equal(await reply.inputValue(), "");
  assert.match(await send.getAttribute("class"), /secondary/);
  await views("asks-merge");
  await merge.focus();
  await keyboard.press("Enter");
  await dialog.getByRole("heading", { name: /^Merge/ }).waitFor();
  await button("Merge").click();
  await now.getByText("Merged by you").waitFor();
  await close();

  // A new check of the same commit, with what the owner writes. The owner merges this one,
  // whatever the project says.
  await openRun(mine);
  await now.getByText("Ask for a change, or for a new check").click();
  await now.getByLabel("What must change").waitFor();
  assert.equal(await now.getByText("Ducky merges it").count(), 0);
  await views("ready-change");
  await now.getByLabel("What must change").focus();
  await keyboard.type("Rooms without a plant can stay hidden.");
  await keyboard.press("Enter");
  await keyboard.type("Look at the names of the rooms again.");
  await keyboard.press("Tab");
  await keyboard.press("Tab");
  const again = button("New final check");
  assert(await focused(again));
  await keyboard.press("Enter");
  await said("A new final check starts soon");
  await again.waitFor({ state: "detached" });
  assert(await focused(now));
  // The text is there while the check waits, while it works, and after its answer.
  const wrote = decisions.locator(".next", { hasText: "stay hidden" });
  const isRead = async () => {
    await wrote.waitFor();
    assert.match(
      await wrote.innerText(),
      new RegExp(`^You asked ${chief} for .*hidden\\.\\nLook at .*”\\s+\\S`),
    );
  };
  assert.equal(await checks.count(), 2);
  await isRead();
  assert.equal(await notSent.count(), 0);
  await visit("projects/plants", "checking-again");
  await openRun(mine);
  await decisions.getByText("Checking", { exact: true }).waitFor();
  assert.equal(await checks.count(), 3);
  await isRead();
  await views("own-text-works");
  await visit("projects/plants", "checked-again");
  await openRun(mine);
  await now.getByRole("button", { name: /^Merge/ }).waitFor();
  assert.equal(await checks.count(), 3);
  await checks.nth(1).locator("summary").click();
  await isRead();
  // The one that the demo began with.
  await checks.nth(2).locator("summary").click();
  await checks
    .nth(2)
    .getByText("Look at a plant without a room too.")
    .waitFor();
  await now.getByRole("button", { name: /^Merge/ }).click();
  await dialog.getByRole("heading", { name: /^Merge/ }).waitFor();
  await button("Merge").click();
  await now.getByText("Merged by you").waitFor();

  // The list of what changed names the merge of Ducky, with the reason.
  await visit("overview");
  const away = map.locator("section").filter({
    has: page.getByRole("heading", { name: /^Since you left/ }),
  });
  await away.getByRole("button", { name: /^Show \d+ more$/ }).click();
  await away
    .getByRole("button", { name: "The Chief of Staff asks you " + asking })
    .waitFor();
  await away.getByText("Ducky merged a pull request").waitFor();
  await away.getByText("the next watering in a new column").waitFor();
  await area("away", away);
});
