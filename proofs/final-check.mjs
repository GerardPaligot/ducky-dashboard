import assert from "node:assert/strict";
import { bot } from "./lib/bots.mjs";
import { prove, proveDemo } from "./lib/demo.mjs";
import { later } from "./lib/page.mjs";
import { answerProject } from "./lib/server.mjs";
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
const fresh = "Share a plant with a friend";
const chief = "Chief of Staff";

const focused = (at) => at.evaluate((el) => el === document.activeElement);

await proveDemo(async (demo) => {
  const { page, base, map, dialog, button, tabs, nav, card } = demo;
  const { attention, narrow, wide, fits, pickBot, shot, rows } = demo;
  const { now, openLine, openMore } = demo;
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
  // Without the box, the project still does as My team.
  await answerer.value("Same as My team").click();
  await merges.value("Chief of Staff").click();
  await answers.uncheck();
  await confirm.click();
  await dialog.waitFor({ state: "detached" });
  await merges.is("Chief of Staff");
  await answerer.is("Same as My team");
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
  await later(checks.nth(2), { within: 10_000 });
  await decisions.getByText("Checking", { exact: true }).waitFor();
  await views("checking");
  await later(now.getByText("Merged by Ducky"), { within: 20_000 });
  assert.equal(await checks.count(), 3);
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
  await later(checks.nth(2), { within: 10_000 });
  await decisions.getByText("Checking", { exact: true }).waitFor();
  await isRead();
  await views("own-text-works");
  await later(now.getByRole("button", { name: /^Merge/ }), {
    within: 20_000,
  });
  assert.equal(await checks.count(), 3);
  await checks.nth(1).locator("summary").click();
  await isRead();
  // The one that the demo began with.
  await checks.nth(2).locator("summary").click();
  await checks
    .nth(2)
    .getByText("Look at a plant without a room too.")
    .waitFor();
  assert.equal(await notSent.count(), 0);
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

// The form of a start says who merges, before the start.
await proveDemo(async (demo) => {
  const { page, base, dialog, button, rows, tabs, pickBot } = demo;
  const { newAgent, openMore } = demo;
  const views = viewsOf(demo);
  const { keyboard } = page;
  await page.goto("about:blank");
  await page.goto(base + "/?demo#projects/plants");
  await tabs.getByText("Tasks").click();
  await rows.getByText(fresh).click();
  await openMore();
  await newAgent.click();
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
  const last = workflowIn(page).line("Merge");
  await last.open();
  const offer = map.getByRole("region", { name: "Answers to blocked agents" });
  await offer.waitFor();
  await area("offer", offer);
  await button("I answer them").focus();
  await page.keyboard.press("Enter");
  await offer.waitFor({ state: "detached" });
  assert.deepEqual(changes, [{ type: "answering", sourceId, by: "you" }]);
  await page.reload();
  await last.open();
  await last.choice("Who merges?").group.waitFor();
  assert.equal(await offer.count(), 0);
});

// A page outside the demo whose task waits for the owner after this final check. A proof
// can change `run`, and what the server answers.
async function answerCheck({ page, base }, more) {
  const { projectId, scoped, synthetic } = await answerProject(page);
  // An agent with something to read would come first in the card.
  synthetic.agents = [];
  scoped.agents = [];
  const [builder] = synthetic.bots;
  const { sourceId } = builder;
  const boss = bot(sourceId, "Boss", { kind: "chief" });
  synthetic.bots.push(boss);
  const [id, check] = [crypto.randomUUID(), crypto.randomUUID()];
  const at = new Date().toISOString();
  const { url } = scoped.prs[0];
  const run = {
    ...{ id, projectId, taskId: "123", title: "Example task", createdAt: at },
    ...{ pull: { number: 42, url }, state: { kind: "ready", at, open: 0 } },
    botId: builder.id,
    steps: [
      { id: "code", by: builder.id, requestId: id },
      { id: "final", by: boss.id, requestId: check },
    ],
    checks: [
      {
        ...{ requestId: check, head: "c".repeat(40), base: "main", at },
        ...{ events: [], ...more },
      },
    ],
  };
  const workflows = {
    saved: [{ sourceId, on: true, openPR: true, final: boss.id }],
    merging: [{ sourceId, by: "lead", since: at, guarded: [] }],
    runs: [run],
  };
  Object.assign(synthetic, { workflows });
  Object.assign(scoped, { workflows });
  const posts = [];
  const server = { answer: (route) => route.fulfill({ json: { ok: true } }) };
  await page.route("**/api/workflows", (route) => {
    posts.push(route.request().postDataJSON());
    return server.answer(route);
  });
  const address = `${base}/#projects/${projectId}/tasks/123`;
  await page.goto(address);
  return { address, at, check, id, posts, run, server, workflows };
}

// A check that gave no answer leaves work that nobody checked.
await prove(async (tools) => {
  const { page, button, dialog, now } = tools;
  const views = viewsOf(tools);
  const at = new Date().toISOString();
  const reason = "The final check gave no answer. The agent failed.";
  const { check, id, posts } = await answerCheck(tools, {
    events: [{ kind: "asked", at, reason }],
  });
  await now.getByText("Nobody checked the work as it is now.").waitFor();
  assert.equal(await dialog.getByLabel("Your answer").inputValue(), "");
  const again = dialog.locator("button.primary", {
    hasText: "New final check",
  });
  assert.equal(await now.locator(".primary").count(), 1);
  await views("nobody-checked");
  await again.focus();
  await page.keyboard.press("Enter");
  await button("New final check").waitFor();
  assert.deepEqual(posts, [{ type: "recheck", id, check }]);
});

// What the owner writes stays until it is sent, whatever the server answers.
await prove(async (tools) => {
  const { page, base, button, dialog, now, openLine } = tools;
  const views = viewsOf(tools);
  const { keyboard } = page;
  const old = "Keep the old rows.";
  const { address, at, check, id, posts, run, server, workflows } =
    await answerCheck(tools, {
      answer: {
        ...{ kind: "ask", at: new Date().toISOString(), because: "loss" },
        ...{ question: "Can the old rows go?", reason: "They are gone then." },
        recommend: { do: "send", message: old },
      },
    });
  await page
    .context()
    .grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
  const field = dialog.getByLabel("Your answer");
  const again = button("New final check");
  const decisions = dialog.getByRole("region", {
    name: "Decisions",
    exact: true,
  });
  const alert = now.locator(".click-note");
  const notSent = dialog.getByRole("region", {
    name: "Text that was not sent",
  });
  const request = { type: "recheck", id, check };
  const press = async (target) => {
    await target.focus();
    await keyboard.press("Enter");
  };
  const refused = async () => {
    const sent = page.waitForRequest("**/api/workflows");
    await press(again);
    await sent;
    await alert.waitFor();
  };
  const reopen = async () => {
    await button("Close").click();
    await dialog.waitFor({ state: "detached" });
    await page.goto("about:blank");
    await page.goto(address);
    await openLine("Decisions");
  };

  // A recommendation is not a text of the owner until they change it.
  server.answer = (route) => route.abort();
  await now.getByText("Send to the author gives it to Builder.").waitFor();
  await now
    .getByText("New final check does not use it, unless you change it.")
    .waitFor();
  assert.equal(await field.inputValue(), old);
  await refused();
  assert.deepEqual(posts, [request]);
  assert.equal(await field.inputValue(), old);
  // An empty field is no text, and leaves nothing behind.
  await field.fill(" ");
  await refused();
  assert.deepEqual(posts[1], request);
  await reopen();
  assert.equal(await field.inputValue(), old);

  // Without an answer of Ducky, the text stays, also when the panel is closed.
  const text = "The old rows can go.\nLook at the new ones.";
  await field.fill(text);
  await now.getByText("New final check gives it to Boss.").waitFor();
  const suggested = now.getByText("Recommended", { exact: true });
  assert.equal(await suggested.count(), 0);
  await field.fill(old);
  await suggested.waitFor();
  await field.fill(text);
  await refused();
  assert.deepEqual(posts[2], { ...request, text });
  assert.equal(await field.inputValue(), text);
  assert.equal(await notSent.count(), 0);
  await views("not-answered");
  await reopen();
  assert.equal(await field.inputValue(), text);

  // The page is old: another check asks something else now.
  const next = crypto.randomUUID();
  const refusal = "This workflow changed. Check it again.";
  server.answer = (route) => {
    run.checks[0].events = [{ kind: "outdated", at }];
    run.checks[1] = {
      ...{ requestId: next, head: "d".repeat(40), base: "main", at },
      answer: { kind: "merge", at, reason: "All is done." },
      events: [],
    };
    return route.fulfill({ status: 409, json: { error: refusal } });
  };
  await refused();
  await alert.getByText(refusal).waitFor();
  // Beside the text, and not after all the lines.
  const { y } = await alert.boundingBox();
  assert(y < (await dialog.locator(".task-lines").boundingBox()).y);
  // The text stays in its field until the owner asks for what is new.
  await now.getByText("This changed while you were writing.").waitFor();
  assert.equal(await field.inputValue(), text);
  await views("changed-while-writing");
  await press(button("Show what is new"));
  await notSent.waitFor();
  assert.equal(await notSent.locator(".words").innerText(), text);
  await dialog.getByText("Ask for a change, or for a new check").click();
  const change = dialog.getByLabel("What must change");
  assert.equal(await change.inputValue(), "");
  await views("not-sent");
  // The next text does not take its place, and both are there again.
  await change.fill("Another text.");
  await reopen();
  assert.equal(await notSent.locator(".words").innerText(), text);
  assert(await change.isVisible());
  assert.equal(await change.inputValue(), "Another text.");
  await press(notSent.getByRole("button", { name: "Copy" }));
  await page.locator(".toast").filter({ hasText: "Text copied" }).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), text);
  await press(notSent.getByRole("button", { name: "Remove" }));
  await notSent.waitFor({ state: "detached" });
  await dialog.locator("[data-line=decisions] > summary:focus").waitFor();
  assert.equal(await change.inputValue(), "Another text.");

  // Ducky took the text, and its answer got lost.
  const wrote = { kind: "again", at, text: "Another text." };
  server.answer = (route) => {
    run.checks[1].events = [wrote];
    run.state = { kind: "waiting", step: "final" };
    return route.abort();
  };
  await press(again);
  await dialog.getByText("“Another text.”").waitFor();
  assert.equal(await notSent.count(), 0);
  // It stays on screen when its check fails, and another one starts.
  const another = (events) => ({
    ...{ requestId: crypto.randomUUID(), head: "d".repeat(40), base: "main" },
    ...{ at, events },
  });
  run.checks.push(
    another([{ kind: "again", at, failed: "Its agent failed." }]),
  );
  run.checks.push(another([]));
  await reopen();
  assert.equal(await notSent.count(), 0);
  await dialog.getByText("“Another text.”").waitFor();
  assert.equal(await decisions.locator("details").count(), 4);
  assert.equal(await decisions.locator("details[open]").count(), 2);

  // The last text to the author led to nothing. It is a text of the owner as it is.
  run.checks.splice(1);
  const asked = { kind: "asked", at, reason: "Its agent pushed nothing." };
  const sent = { kind: "sent", at, to: "author", requestId: next };
  run.checks[0].events = [
    ...[{ ...sent, text: "The first text." }, asked],
    ...[{ ...sent, text: old }, asked],
  ];
  run.state = { kind: "ready", at, open: 0 };
  delete run.botId;
  workflows.merging = [];
  server.answer = (route) => {
    run.state = { kind: "waiting", step: "final" };
    return route.fulfill({ json: { ok: true } });
  };
  await reopen();
  await now.getByText("This is your last text", { exact: true }).waitFor();
  assert.equal(await field.inputValue(), old);
  // The author had no bot, and the owner merges now.
  await dialog.getByText("gives it to the bot that wrote the code").waitFor();
  assert.equal(await dialog.getByText("Ducky merges it").count(), 0);
  // The same words as before were not sent again.
  await field.fill("The first text.");
  await reopen();
  assert.equal(await field.inputValue(), "The first text.");
  // Ducky asks something else about the same check.
  run.checks[0].events.push({ ...asked, reason: "It has conflicts." });
  await reopen();
  await notSent.getByText("The first text.").waitFor();
  assert.equal(await field.inputValue(), old);
  const answered = page.waitForResponse("**/api/workflows");
  await press(again);
  await again.waitFor({ state: "detached" });
  await answered;
  assert.deepEqual(posts.at(-1), { ...request, text: old });
});
