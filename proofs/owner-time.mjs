import assert from "node:assert/strict";
import { proveDemo, prove } from "./lib/demo.mjs";
import { answerCheck } from "./lib/final-check.mjs";
import { press, teamOf, touchable } from "./lib/team.mjs";
import { areaViewsOf, viewsOf } from "./lib/views.mjs";
import { workflowIn } from "./lib/workflow.mjs";

const both = "You, then the Chief of Staff";
const time = /The Chief of Staff decides (on \w+ )?at \d+:\d\d\./;

// A design that the owner approves first, with the time until the Chief of Staff does.
const design = proveDemo(async (demo) => {
  const { page, map, tabs, dialog, button, now, openLine, base } = demo;
  const { narrow, wide } = demo;
  const views = viewsOf(demo);
  const areas = areaViewsOf(demo);
  await page.goto("about:blank");
  await page.goto(base + "/?demo#projects/recipes");
  // The sample already has one that waits.
  await tabs.getByText("Tasks", { exact: false }).first().click();
  await map.getByText("Plan the meals of a week").click();
  await now.getByText(time).waitFor();
  await page.keyboard.press("Escape");
  await tabs.getByText("Workflow").click();
  const line = workflowIn(page).line("Design");
  await line.open();
  const approver = line.choice("Who approves the design?");
  await approver.is(both);
  await approver.value("Chief of Staff").click();
  await approver.is("Chief of Staff");
  await press(approver.value(both), { go: "Shift+Tab" });
  await approver.is(both);
  await line.says(/^You approve each design\. After 4 hours without an answer/);
  await areas("choice", line.at);
  await narrow();
  await touchable(approver.group.getByRole("button"));
  await wide();
  await tabs.getByText("Tasks", { exact: false }).first().click();
  await map.getByText("Plan the meals of a week").click();
  await now.getByText(time).waitFor();
  await views("design");
  await openLine("Design");
  await button("Approve and start Cook").click({ trial: true });
  // The time is over, and Ducky did not look yet.
  await page.clock.fastForward("05:00:00");
  await now.getByText("The Chief of Staff decides soon.").waitFor();
  // The owner can still approve it.
  await button("Approve and start Cook").click();
  await dialog.getByText(/^Design approved ·/).waitFor();
  assert.equal(await now.getByText(/The Chief of Staff decides/).count(), 0);
});

// The form says it below the steps, which stay short.
const form = proveDemo(async (demo) => {
  const { page, base, dialog, newAgent, openMore, pickBot } = demo;
  const { narrow, shot, wide } = demo;
  await page.goto("about:blank");
  await page.goto(
    base + "/?demo#projects/recipes/tasks/example%2Frecipes%2331",
  );
  await openMore();
  await newAgent.click();
  await pickBot("Cook");
  const steps = dialog.getByRole("list", { name: "Design" });
  await steps.getByText("edit and approve", { exact: true }).waitFor();
  await dialog
    .getByText("You approve first. After 4 hours, the Chief of Staff does.")
    .waitFor();
  await narrow();
  await steps.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await shot("form-phone");
  await wide();
});

// The value of a team, on its page and in the questions that end it.
const team = proveDemo(async (demo) => {
  const { page, map, dialog, button, shot } = demo;
  const { bots, closed, following, openTab, openTeam, question, toast } =
    teamOf(demo);
  const areas = areaViewsOf(demo);
  const blocked = workflowIn(page).line("Blocked agent");
  const setting = blocked.choice("Who answers a blocked agent?");
  await openTeam();
  await blocked.open();
  await press(setting.value(both));
  await dialog.getByText("You have 4 hours to answer first.").waitFor();
  await viewsOf(demo)("confirm");
  await press(button("Let it answer"));
  await dialog.waitFor({ state: "detached" });
  await toast.getByText("You answer first from now on, then the").waitFor();
  await setting.is(both);
  await areas("team", blocked.at);
  await openTab("poems", "workflow");
  await blocked.open();
  await blocked.stateIs(both);
  await blocked.at.getByText(`My team says ${both}.`).waitFor();
  // The end of the team also ends its answers.
  await openTab("poems");
  await following.getByRole("button", { name: /^Stop following/ }).click();
  await question.getByText(`because only the team says ${both}.`).waitFor();
  await shot("stop-following");
  await question.getByRole("button", { name: "Cancel" }).click();
  await openTeam();
  await button("Delete").click();
  await page.getByText(`Only the team says ${both}.`).waitFor();
  await shot("remove-team");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  // The choice stays without a bot, and so does the way back.
  while (await bots.count()) {
    const count = await bots.count();
    await bots.first().click();
    await button("Delete").click();
    await question.getByRole("button", { name: /^(Update|Save)/ }).click();
    await closed();
    assert.equal(await bots.count(), count - 1);
  }
  await map.getByRole("heading", { name: "Blocked agent" }).waitFor();
  const alone = workflowIn(page).choice("Who answers a blocked agent?");
  await alone.is(both);
  await shot("team-without-bots");
  await alone.value("You").click();
  await map
    .getByRole("heading", { name: "Blocked agent" })
    .waitFor({ state: "detached" });
});

const words = "Keep the old rows.";
const answer = {
  ...{ kind: "ask", at: new Date().toISOString(), because: "loss" },
  ...{ question: "Can the old rows go?", reason: "They are gone then." },
  recommend: { do: "send", message: words },
};
const until = new Date(Date.now() + 3 * 3_600_000).toISOString();

// A question about finished work, with the text that goes out without an answer.
const asks = prove(async (tools) => {
  const { dialog, now } = tools;
  await answerCheck(tools, { answer, later: { until } });
  await now
    .getByText(/Ducky sends the work back (on \w+ )?at \d+:\d\d\./)
    .waitFor();
  await now
    .getByText("Without your answer, the author gets the text")
    .waitFor();
  const quote = now.locator("blockquote");
  assert.equal(await quote.innerText(), words);
  // It stays, whatever the owner writes meanwhile.
  await dialog.getByLabel("Your answer").fill("Drop them.");
  assert.equal(await quote.innerText(), words);
  await viewsOf(tools)("question");
});

// Its message went out, or a new commit came first.
const went = prove(async (tools) => {
  const { dialog, openLine, page } = tools;
  const sent = {
    ...{ kind: "sent", at: new Date().toISOString(), to: "author" },
    ...{ requestId: crypto.randomUUID(), text: words, late: true },
  };
  const { run } = await answerCheck(tools, { answer, events: [sent] });
  const decisions = await openLine("Decisions");
  await decisions
    .getByText(/^Ducky sends this to the bot that wrote the code soon, because/)
    .waitFor();
  await viewsOf(tools)("late");
  run.checks[0].events.push({
    ...{ kind: "outdated", at: sent.at, unsent: true },
  });
  run.byYou = true;
  await page.reload();
  await openLine("Decisions");
  await decisions
    .getByText("A new commit came first, so Ducky sent nothing.")
    .waitFor();
  await openLine("Steps");
  await dialog
    .getByText(/You merge this one yourself\. This question had no answer/)
    .waitFor();
});

await Promise.all([design, form, team, asks, went]);
console.log("the owner sees how long they have, and what happens without them");
