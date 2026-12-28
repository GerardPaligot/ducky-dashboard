import assert from "node:assert/strict";
import { bot } from "./lib/bots.mjs";
import { prove, proveDemo } from "./lib/demo.mjs";
import { later } from "./lib/page.mjs";
import { answerProject } from "./lib/server.mjs";
import { areaViewsOf, viewsOf } from "./lib/views.mjs";

// The demo plays the server, so nothing here starts an agent or merges a pull request.
const asking = "Remove a plant with its photos";
const question = "Must the photos also leave the backup?";
const sentBack = "Name a plant from its photo";
const merged = "Show the next watering on the icon";
const mine = "Sort the plants by room";
const open = "Let a neighbor water the plants";
const toTry = "Look at the icon on your phone";
const fresh = "Share a plant with a friend";

const focused = (at) => at.evaluate((el) => el === document.activeElement);

await proveDemo(async (demo) => {
  const { page, base, map, dialog, button, tabs, nav, card } = demo;
  const { attention, narrow, wide, fits, pickBot, shot, rows } = demo;
  const area = areaViewsOf(demo);
  const views = viewsOf(demo);
  const { keyboard } = page;
  const visit = async (hash) => {
    await page.goto("about:blank");
    await page.goto(base + "/?demo#" + hash);
  };
  const workflowOf = async (project) => {
    await visit("projects/" + project);
    await tabs.getByText("Workflow").click();
    await merges.waitFor();
  };
  const said = (text) =>
    page.locator(".toast").filter({ hasText: text }).waitFor();
  const panel = dialog.getByRole("region", { name: "Workflow" });
  const openRun = async (title) => {
    await tabs.getByText("Tasks").click();
    await rows.getByText(title).click();
    await panel.waitFor();
  };
  const merges = map.getByRole("combobox", { name: "Who merges?" });
  const last = map
    .getByRole("listitem")
    .filter({ has: page.getByRole("combobox", { name: "Who merges?" }) });
  const slot = map.getByRole("listitem", {
    name: "Everything else ended",
    exact: true,
  });
  const checker = slot.getByRole("combobox");

  // Without a Chief of Staff, the page offers to create one.
  await visit("projects/browser");
  await tabs.getByText("Team").click();
  await map.locator(".row.bot").filter({ hasText: "Chief of Staff" }).click();
  await button("Delete").click();
  await button("Delete bot").click();
  await dialog.waitFor({ state: "detached" });
  await tabs.getByText("Workflow").click();
  await slot.getByText("Final check", { exact: true }).waitFor();
  await area("no-bot", slot);
  await slot.getByRole("button", { name: "Create a bot" }).click();
  await button("Create bot").waitFor();
  await button("Cancel").click();

  // Where one is, the step is empty until the owner chooses it.
  await workflowOf("recipes");
  assert.equal(await checker.inputValue(), "");
  assert.equal(await merges.inputValue(), "you");
  assert(await merges.isDisabled());
  await last.getByText("Ducky merges nothing without a final check").waitFor();
  assert.equal(await checker.locator("option").count(), 2);
  await checker.selectOption({ index: 1 });
  await said("Workflow saved");
  assert.equal(await merges.isDisabled(), false);
  assert.equal(await merges.inputValue(), "you");
  await area("chosen", slot);

  // Only a confirmation lets Ducky merge. Everything here is done with the keyboard.
  const chooseLead = async () => {
    await merges.focus();
    await keyboard.press("C");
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
  // The answers to blocked agents come with it, unless the owner says no.
  const answers = dialog.getByLabel("Let it also answer a blocked agent");
  assert(await answers.isChecked());
  await views("confirm");
  await button("Cancel").focus();
  await keyboard.press("Enter");
  await dialog.waitFor({ state: "detached" });
  assert.equal(await merges.inputValue(), "you");
  assert(await focused(merges));
  await chooseLead();
  await confirm.focus();
  await keyboard.press("Enter");
  await dialog.waitFor({ state: "detached" });
  await said("Ducky merges from now on");
  assert.equal(await merges.inputValue(), "lead");
  assert(await focused(merges));
  await last.getByText("and Ducky merges it").waitFor();
  const answerer = page.getByRole("combobox", {
    name: "Who answers a blocked agent?",
  });
  assert.equal(await answerer.inputValue(), "lead");
  // The way back asks nothing.
  await keyboard.press("Y");
  await said("You merge from now on");
  assert.equal(await dialog.count(), 0);
  assert.equal(await merges.inputValue(), "you");
  // Who answers stays, so the next question does not offer it again.
  assert.equal(await answerer.inputValue(), "lead");
  await merges.selectOption("lead");
  await confirm.waitFor();
  assert.equal(await answers.count(), 0);
  await button("Cancel").click();

  // What helps to decide: the last answers, and what always needs the owner.
  await workflowOf("plants");
  assert.equal(await merges.inputValue(), "lead");
  const history = last.getByRole("region", { name: "Last answers" });
  await history
    .getByText(
      "5 answers were Merge until now. You merged 3 of them without asking for a change.",
    )
    .waitFor();
  assert.equal(await history.locator("details").count(), 9);
  await history.getByText(/ of 9 were decided without you\./).waitFor();
  await last.getByText("It asks you only when the task itself").waitFor();
  await history.locator("summary").filter({ hasText: merged }).click();
  await history.getByText("a new column, and no plant is lost").waitFor();
  await history.getByText("Ducky merged it.").waitFor();
  await area("setting", last);
  await area("history", history);

  const guard = last.getByRole("region", { name: "Ducky always asks you" });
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
  await area("guard", guard);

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
  const step = panel
    .locator("ol > li")
    .filter({ hasText: "Final check" })
    .first();
  const checks = step.locator("details");
  const close = async () => {
    await button("Close").click();
    await dialog.waitFor({ state: "detached" });
  };
  await openRun(sentBack);
  await panel.getByText("Finishing the work").waitFor();
  await step.getByText("Send back", { exact: true }).waitFor();
  await step.getByText("Ducky sent it to").waitFor();
  assert.equal(await panel.getByLabel("Your answer").count(), 0);
  await views("sent-back");
  await close();
  await openRun(merged);
  await panel.getByText("Merged by Ducky").waitFor();
  await step.getByText("Done").waitFor();
  await panel.getByRole("link", { name: "Open #98" }).waitFor();
  // What was decided without the owner, and what only they can try.
  const decisions = panel.getByRole("region", { name: "Decisions" });
  await decisions.first().getByText("in a new column").waitFor();
  const trying = panel.getByRole("region", { name: "To try yourself" });
  await trying.getByText(toTry).waitFor();
  await views("merged");
  await trying.getByRole("button", { name: "Mark as done" }).focus();
  await keyboard.press("Enter");
  await said("Marked as done");
  await trying.waitFor({ state: "detached" });
  assert(await focused(panel));
  await decisions.first().waitFor();
  assert.equal(await panel.getByRole("button").count(), 0);
  await close();
  await openRun(mine);
  await panel.getByText("Ready to merge", { exact: true }).waitFor();
  await panel.getByText("You merge this one yourself.").waitFor();
  await panel.getByRole("button", { name: /^Merge/ }).waitFor();
  await views("ready");
  await close();

  // The owner answers the author. A new commit, a new check and the merge follow.
  await openRun(asking);
  await panel.getByText("Needs you", { exact: true }).waitFor();
  await panel.getByText(question).first().waitFor();
  assert.equal(await checks.count(), 2);
  await views("asks");
  await panel.getByText("Data would be lost.").first().waitFor();
  const send = button("Send to the author");
  const reply = panel.getByLabel("Your answer");
  // The recommendation can go as it is, or be changed before.
  assert.match(await reply.inputValue(), /^Keep the photos in the backup/);
  assert(await send.isEnabled());
  assert.match(await send.getAttribute("class"), /primary/);
  await reply.focus();
  await keyboard.press("ControlOrMeta+a");
  await keyboard.press("Backspace");
  assert(await send.isDisabled());
  await keyboard.type("Yes, remove them there too.");
  await keyboard.press("Tab");
  assert(await focused(send));
  await keyboard.press("Enter");
  await said("Answer sent");
  // The button is gone, and the focus stays in the workflow.
  await send.waitFor({ state: "detached" });
  assert(await focused(panel));
  await checks.first().getByText("“Yes, remove them there too.”").waitFor();
  await later(checks.nth(2), { within: 10_000 });
  await step.getByText("Checking", { exact: true }).waitFor();
  await views("checking");
  await later(panel.getByText("Merged by Ducky"), { within: 20_000 });
  assert.equal(await checks.count(), 3);
  await close();

  // Here the recommendation is to merge, which only the owner starts.
  await openRun(open);
  await panel.getByText("Can everyone who has the link").first().waitFor();
  await panel.getByText("It opens an access that the task").first().waitFor();
  await panel.getByText("recommends to merge it").waitFor();
  const merge = panel.getByRole("button", { name: /^Merge/ });
  assert.match(await merge.getAttribute("class"), /primary/);
  assert.equal(await reply.inputValue(), "");
  assert.match(await send.getAttribute("class"), /secondary/);
  await views("asks-merge");
  await merge.focus();
  await keyboard.press("Enter");
  await dialog.getByRole("heading", { name: /^Merge/ }).waitFor();
  await button("Merge").click();
  await panel.getByText("Merged by you").waitFor();
  await close();

  // A new check of the same commit. The owner merges this one, whatever the project says.
  await openRun(mine);
  await panel.getByText("Ask for a change, or for a new check").click();
  await panel.getByLabel("What must change").waitFor();
  await views("ready-change");
  await button("New final check").click();
  await said("A new final check starts soon");
  await later(checks.nth(1), { within: 10_000 });
  await later(panel.getByRole("button", { name: /^Merge/ }), {
    within: 20_000,
  });
  assert.equal(await checks.count(), 2);
  await panel.getByRole("button", { name: /^Merge/ }).click();
  await dialog.getByRole("heading", { name: /^Merge/ }).waitFor();
  await button("Merge").click();
  await panel.getByText("Merged by you").waitFor();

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

// The form of a start says who merges, before the start.
await proveDemo(async (demo) => {
  const { page, base, dialog, button, rows, tabs, pickBot } = demo;
  const views = viewsOf(demo);
  const { keyboard } = page;
  await page.goto("about:blank");
  await page.goto(base + "/?demo#projects/plants");
  await tabs.getByText("Tasks").click();
  await rows.getByText(fresh).click();
  await dialog
    .getByRole("button", { name: /^(New agent|Start another agent)$/ })
    .click();
  await pickBot("Gardener");
  const steps = dialog.getByRole("list", { name: "Next steps" });
  const end = async () =>
    (await steps.getByRole("listitem").last().innerText())
      .replace(/\s+/g, " ")
      .trim();
  await steps.waitFor();
  assert.equal(await end(), "Ducky merges");
  await dialog.getByText("Nobody else looks at it before.").waitFor();
  await views("form");
  const own = dialog.getByLabel("I merge this one myself");
  await own.focus();
  await keyboard.press("Space");
  assert.equal(await end(), "You merge");
  // Its prompts can be read, also those for what it sends back.
  const names = () => dialog.getByRole("tab").allTextContents();
  await button("See the full prompts").click();
  assert.deepEqual((await names()).slice(-2), [
    "Final check",
    "Sent back · Finish the work",
  ]);
  await dialog.getByRole("tab", { name: "Final check", exact: true }).click();
  const prompt = dialog.getByRole("tabpanel", { name: "Final check" });
  await prompt.getByText("You are the last one who looks").waitFor();
  assert(
    (await prompt.locator("mark").allTextContents()).includes(
      "<key of this check>",
    ),
  );
  await views("form-prompt");
  await button("Back").click();
  // Without the check, Ducky merges nothing, so the choice goes away.
  const group = dialog.getByRole("group", {
    name: "Final check for this task",
  });
  await group.getByRole("checkbox").focus();
  await keyboard.press("Space");
  assert.equal(await group.getByRole("checkbox").isChecked(), false);
  assert.equal(await end(), "You merge");
  assert.equal(await own.count(), 0);
  await button("See the full prompts").click();
  assert.equal((await names()).includes("Final check"), false);
  await button("Back").click();
  await views("form-without");
});

// A project where the Chief of Staff merged before it could answer. The offer comes once.
await prove(async (tools) => {
  const { page, base, button, map, tabs } = tools;
  const area = areaViewsOf(tools);
  const { synthetic, projectId } = await answerProject(page);
  const { sourceId } = synthetic.projects.find((p) => p.id === projectId);
  const chief = bot(sourceId, "Boss", { kind: "chief" });
  synthetic.bots = [chief];
  const since = new Date().toISOString();
  synthetic.workflows = {
    ...{ runs: [], answering: [] },
    saved: [{ sourceId, on: true, openPR: true, final: chief.id }],
    merging: [{ sourceId, by: "lead", since, guarded: [] }],
  };
  const changes = [];
  await page.route("**/api/workflows", (route) => {
    const request = route.request().postDataJSON();
    changes.push(request);
    const { by } = request;
    synthetic.workflows.answering = [{ sourceId, by }];
    return route.fulfill({ json: {} });
  });
  await page.goto(base + "/#projects/" + projectId);
  await tabs.getByText("Workflow").click();
  const offer = map.getByRole("region", { name: "Answers to blocked agents" });
  await offer.waitFor();
  await area("offer", offer);
  await button("I answer them").focus();
  await page.keyboard.press("Enter");
  await offer.waitFor({ state: "detached" });
  assert.deepEqual(changes, [{ type: "answering", sourceId, by: "you" }]);
  await page.reload();
  await map.getByRole("combobox", { name: "Who merges?" }).waitFor();
  assert.equal(await offer.count(), 0);
});

// A check that gave no answer leaves work that nobody checked.
await prove(async (tools) => {
  const { page, base, button, dialog } = tools;
  const { projectId, scoped, synthetic } = await answerProject(page);
  const views = viewsOf(tools);
  const [id, check] = [crypto.randomUUID(), crypto.randomUUID()];
  const at = new Date().toISOString();
  const reason = "The final check gave no answer. The agent failed.";
  const { url } = scoped.prs[0];
  const run = {
    ...{ id, projectId, taskId: "123", title: "Example task", createdAt: at },
    ...{ pull: { number: 42, url }, state: { kind: "ready", at, open: 0 } },
    steps: [
      { id: "code", requestId: id },
      { id: "final", requestId: check },
    ],
    checks: [
      {
        ...{ requestId: check, head: "c".repeat(40), base: "main", at },
        events: [{ kind: "asked", at, reason }],
      },
    ],
  };
  const workflows = { saved: [], runs: [run] };
  Object.assign(synthetic, { workflows });
  Object.assign(scoped, { workflows });
  const posts = [];
  await page.route("**/api/workflows", (route) => {
    posts.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto(`${base}/#projects/${projectId}/tasks/123`);
  await dialog.getByText("Nobody checked the work as it is now.").waitFor();
  assert.equal(await dialog.getByLabel("Your answer").inputValue(), "");
  const again = dialog.locator("button.primary", {
    hasText: "New final check",
  });
  assert.equal(await dialog.locator(".final-decision .primary").count(), 1);
  await views("nobody-checked");
  await again.focus();
  await page.keyboard.press("Enter");
  await button("New final check").waitFor();
  assert.deepEqual(posts, [{ type: "recheck", id, check }]);
});
