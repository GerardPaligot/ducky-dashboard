import assert from "node:assert/strict";
import { profileOf } from "../shared/schema/profiles.ts";
import { bot } from "./lib/bots.mjs";
import { prove, proveDemo } from "./lib/demo.mjs";
import { later } from "./lib/page.mjs";
import { answerProject } from "./lib/server.mjs";
import { areaViewsOf } from "./lib/views.mjs";

// The bot that looks at the screens, from its form to its answer.
await proveDemo(async (demo) => {
  const { page, base, map, tabs, dialog, button, field } = demo;
  const { pickBot, readPrompt, openLine, openMore } = demo;
  const views = areaViewsOf(demo);
  const visit = async (hash) => {
    await page.goto("about:blank");
    await page.goto(base + "/?demo#" + hash);
  };
  const says = (text) => dialog.getByText(text, { exact: true }).waitFor();
  const rows = map.locator(".row.bot");

  // The keyboard alone creates one. The form says that it is not the Architect.
  await visit("projects/browser");
  await tabs.getByText("Team").click();
  await rows.getByText("Designer", { exact: true }).waitFor();
  await button("New bot").focus();
  await page.keyboard.press("Enter");
  await field("Kind").focus();
  await page.keyboard.type("Des");
  assert.equal(await field("Kind").inputValue(), "designer");
  assert.equal(await dialog.getByLabel("Name").inputValue(), "Designer 2");
  const uses = dialog.getByRole("list", { name: "What Designer means" });
  const lines = await uses.getByRole("listitem").allInnerTexts();
  assert.deepEqual(
    lines.map((text) => text.replace(/\s+/g, " ").trim()),
    [
      `Review the interface on a pull request ${profileOf("interface-reviewer").description}`,
    ],
  );
  const hint = dialog.getByText(
    "It looks at the screens of the app. The technical design of a task comes from an Architect. If the project does not explain how to start the app with test data, write it here.",
    { exact: true },
  );
  await hint.waitFor();
  assert(await dialog.getByLabel("Post the review on GitHub").isChecked());
  await views("form", dialog, uses);
  await views("form-hint", dialog, hint);
  // No other bot has its first letter, so one key chooses it in the workflow.
  await dialog.getByLabel("Name").focus();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("Eye");
  await button("Create bot").focus();
  await page.keyboard.press("Enter");
  await rows.getByText("Eye", { exact: true }).waitFor();

  // It reviews with the others, and only when a file of the interface changed.
  await tabs.getByText("Workflow").click();
  const opens = map.getByRole("listitem", {
    name: "A pull request opens",
    exact: true,
  });
  const adding = opens.getByRole("combobox", { name: /^Add a bot/ });
  const chosen = opens.locator(".chosen-bot");
  await adding.selectOption({ label: "Reviewer" });
  await chosen.first().waitFor();
  // The page takes no other change of the workflow until then.
  await page.getByText("Workflow saved").waitFor();
  await adding.focus();
  await page.keyboard.press("E");
  await chosen.nth(1).waitFor();
  assert.match(await chosen.nth(1).innerText(), /^Eye · Review the interface/);
  await later(page.locator(".toast"), { state: "hidden" });
  const rule = map.getByRole("region", { name: "When Eye reviews" });
  await rule.getByLabel("When does it review?").focus();
  await page.keyboard.press("O");
  await rule.getByLabel("A changed file is in this list").focus();
  await page.keyboard.type("app/src/main/res/");
  await rule.getByRole("button", { name: "Save", exact: true }).focus();
  await page.keyboard.press("Enter");
  await page.getByText("Choice saved").waitFor();
  await rule.getByText(/It reviews only when a changed file/).waitFor();
  await views("workflow", map, opens);
  await views("workflow-rule", map, rule);

  // Its button on a pull request. The method comes before the words of the bot.
  await visit("projects/browser/tasks/1000");
  await openMore();
  const review = button("Review interface").first();
  await review.waitFor();
  await views("button", dialog, review);
  await review.focus();
  await page.keyboard.press("Enter");
  await pickBot("Designer");
  await says("Browser · #8431 · Designer · Review the interface");
  await dialog.getByText("Reviews are posted as sample-owner").waitFor();
  assert.match(
    await readPrompt(),
    /pull\/8431 at a{40}[\s\S]*Look at each changed screen[\s\S]*Use only test data[\s\S]*You may publish one review[\s\S]*If a changed screen was not seen[\s\S]*The design system is in `docs\/design-system\.md`\./,
  );
  await views("launch", dialog);
  await button("Start Designer").focus();
  await page.keyboard.press("Enter");
  await dialog.locator(".launch-actions").waitFor({ state: "detached" });
  await openLine("Agents");
  await dialog
    .locator(".session", { hasText: "Fix native input focus… · Designer" })
    .filter({ hasText: "Working" })
    .waitFor();

  // Its answer says what differs, what the owner chooses and what it did not see.
  await visit("projects/browser/tasks/1004");
  await openLine("Agents");
  const agent = dialog.locator(".session", { hasText: "Designer" });
  await agent.waitFor();
  await views("review-task", dialog, agent);
  await agent.locator(".row").focus();
  await page.keyboard.press("Enter");
  await says("Designer · Review the interface");
  await button("Show all").click();
  for (const name of [
    "Findings",
    "The design",
    "What I saw",
    "What I did not see",
  ]) {
    const heading = dialog.getByRole("heading", { name, exact: true });
    await heading.waitFor();
    await views(
      "answer-" + name.toLowerCase().replaceAll(" ", "-"),
      dialog,
      heading,
    );
  }

  // It can be in My team too.
  await visit("my-team");
  await button("New bot").click();
  await field("Kind").selectOption({ label: "Designer" });
  await button("Create bot").click();
  // Two projects follow My team, so they get it too.
  await button("Update 2 projects").click();
  await rows.getByText("Designer", { exact: true }).waitFor();
  console.log("a Designer has its form, its place, its button and its answer");
});

// Outside the demo: it runs the code of the pull request, so never the one of a fork.
await prove(async ({ page, base, button, openMore }) => {
  const { synthetic, scoped, projectId } = await answerProject(page);
  synthetic.bots.push(
    bot("p1", "Designer", { kind: "designer", picture: "snail" }),
    bot("p1", "Guardian", { kind: "guardian", picture: "shell" }),
  );
  const visit = async (fork) => {
    scoped.prs[0].isCrossRepository = fork;
    await page.goto("about:blank");
    await page.goto(`${base}/#projects/${projectId}/tasks/123`);
    await openMore();
    await button("Review security").waitFor();
  };
  await visit(false);
  await button("Review interface").waitFor();
  await visit(true);
  assert.equal(await button("Review interface").count(), 0);
  console.log("a pull request from a fork has no review of its interface");
});
