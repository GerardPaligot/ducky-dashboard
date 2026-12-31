import assert from "node:assert/strict";
import { profileOf } from "../shared/schema/profiles.ts";
import { bot } from "./lib/bots.mjs";
import { prove, proveDemo } from "./lib/demo.mjs";
import { later } from "./lib/page.mjs";
import { answerProject } from "./lib/server.mjs";
import { areaViewsOf } from "./lib/views.mjs";
import { workflowIn } from "./lib/workflow.mjs";

const older = /already in the default branch, or did not say/;
const focused = (at) => at.evaluate((el) => el === document.activeElement);

// The bot that looks at the security, from its form to what it asks the owner to read.
await proveDemo(async (demo) => {
  const { page, base, map, tabs, dialog, button, field } = demo;
  const { mate, pickBot, readPrompt, newAgent, openLine, openMore } = demo;
  const views = areaViewsOf(demo);
  const visit = async (hash) => {
    await page.goto("about:blank");
    await page.goto(base + "/?demo#" + hash);
  };
  const says = (text) => dialog.getByText(text, { exact: true }).waitFor();
  const posting = dialog.getByText("Reviews are posted as sample-owner");
  const use = (name) => dialog.getByRole("radio", { name: new RegExp(name) });
  const rows = map.locator(".row.bot");

  // The keyboard alone creates one. The form has a sentence for each use.
  await visit("projects/browser");
  await tabs.getByText("Team").click();
  await rows.getByText("Guardian", { exact: true }).waitFor();
  await button("New bot").focus();
  await page.keyboard.press("Enter");
  await field("Kind").focus();
  await page.keyboard.type("Gu");
  assert.equal(await field("Kind").inputValue(), "guardian");
  assert.equal(await dialog.getByLabel("Name").inputValue(), "Red Teamer");
  const uses = dialog.getByRole("list", { name: "What Guardian means" });
  const lines = await uses.getByRole("listitem").allInnerTexts();
  assert.deepEqual(
    lines.map((text) => text.replace(/\s+/g, " ").trim()),
    [
      ["security-fixer", "Fix a security problem on a task"],
      ["security-finder", "Look for security problems on a task"],
      ["security-reviewer", "Review the security on a pull request"],
    ].map(([use, text]) => `${text} ${profileOf(use).description}`),
  );
  const allowed = dialog.getByLabel("Post the review on GitHub");
  assert.equal(await allowed.isChecked(), false);
  await allowed.check();
  await views("form", dialog, uses);
  await button("Create bot").focus();
  await page.keyboard.press("Enter");
  await rows.getByText("Red Teamer", { exact: true }).waitFor();

  // It reviews with the others, and only when the change needs it.
  await tabs.getByText("Workflow").click();
  const reviewing = workflowIn(page).line("Review");
  await reviewing.open();
  await reviewing.bot("Reviewer").click();
  // The page takes no other change of the workflow until then.
  await page.locator(".toast").getByText("Workflow saved").waitFor();
  await later(page.locator(".toast"), { state: "hidden" });
  await reviewing.bot("Guardian").focus();
  await page.keyboard.press("Enter");
  await reviewing.rule("Guardian").waitFor();
  await reviewing.bot("Guardian").and(page.locator(":focus")).waitFor();
  await later(page.locator(".toast"), { state: "hidden" });
  const rule = map.getByRole("region", { name: "When Guardian reviews" });
  await reviewing.rule("Guardian").focus();
  await page.keyboard.press("Enter");
  await rule.getByRole("button", { name: "Only when" }).focus();
  await page.keyboard.press("Enter");
  const list = rule.getByLabel("A changed file is in this list");
  await list.focus();
  await page.keyboard.type("app/");
  await rule.getByRole("button", { name: "Save", exact: true }).focus();
  await page.keyboard.press("Enter");
  await page.locator(".toast").getByText("Choice saved").waitFor();
  await reviewing.rule("Guardian").getByText("Files in its list").waitFor();
  await views("workflow", map, reviewing.at);

  // Its button on a pull request says what it does. The review leaves the code alone.
  await visit("projects/browser/tasks/1000");
  await openMore();
  const review = button("Review security").first();
  await review.waitFor();
  await views("button", dialog, review);
  await review.focus();
  await page.keyboard.press("Enter");
  await pickBot("Guardian");
  await says("Browser · #8431 · Guardian · Review the security");
  await posting.waitFor();
  const prompt = await readPrompt();
  assert.match(
    prompt,
    /pull\/8431 at a{40}[\s\S]*fix\(security\):[\s\S]*You may publish one review[\s\S]*The rules about security are in `docs\/security\.md`\./,
  );
  await views("launch", dialog);
  await button("Start Guardian").focus();
  await page.keyboard.press("Enter");
  await dialog.locator(".launch-actions").waitFor({ state: "detached" });
  await openLine("Agents");
  await dialog
    .locator(".session", { hasText: "Fix native input focus… · Guardian" })
    .filter({ hasText: "Working" })
    .waitFor();

  // On a task it fixes, or looks for problems. It posts nothing there.
  await visit("projects/browser/tasks/1007");
  await openMore();
  await newAgent.click();
  await mate("Guardian").check();
  assert(await use("^Fix a security problem").isChecked());
  assert.equal(await use("^Review the security").count(), 0);
  await use("^Look for security problems").check();
  assert.equal(await posting.count(), 0);
  assert.match(await readPrompt(), /Change nothing, create no issue/);
  await views("task-uses", dialog, use("^Look for security problems"));

  // A problem that the default branch already has waits for the owner, with the reason.
  await visit("projects/browser");
  const waiting = map.locator(".session", { hasText: "Guardian" });
  await waiting.getByText("Needs you", { exact: true }).waitFor();
  await visit("projects/browser/tasks/1004");
  const agents = await openLine("Agents");
  const agent = dialog.locator(".session", { hasText: "Guardian" });
  await agent.getByText("Needs you", { exact: true }).waitFor();
  await agents.getByText(older).waitFor();
  await views("needs-you-task", dialog, agent);
  await agent.locator(".row").focus();
  await page.keyboard.press("Enter");
  await says("Guardian · Review the security");
  await says("Needs you");
  await dialog.getByText(older).waitFor();
  await views("needs-you-agent", dialog, dialog.getByText(older));
  const answer = dialog.getByRole("heading", { name: "An older problem" });
  await answer.waitFor();
  await views("needs-you-answer", dialog, answer);
  // It leaves the list once the owner took care of it.
  await button("Mark as finished").click();
  await dialog.getByText("Mark as finished?").waitFor();
  await dialog.getByText(older).waitFor();
  await dialog
    .getByRole("button", { name: "Mark as finished", exact: true })
    .click();
  await button("Undo finished").waitFor();
  assert.equal(await dialog.getByText("Needs you").count(), 0);

  // It can be in My team too.
  await visit("my-team");
  await button("New bot").click();
  await field("Kind").selectOption({ label: "Guardian" });
  await button("Create bot").click();
  // Two projects follow My team, so they get it too.
  await button("Update 2 projects").click();
  await rows.getByText("Red Teamer", { exact: true }).waitFor();
  console.log("a Guardian has its form, its button, its place and its label");
});

// Outside the demo: a workflow that ended does not hide what its reviewer found, and a
// pull request from a fork only gets what reads it.
await prove(async (live) => {
  const { page, base, map, dialog, button, openLine, openMore } = live;
  const views = areaViewsOf(live);
  const { synthetic, scoped, projectId } = await answerProject(page);
  const guardian = bot("p1", "Guardian", {
    kind: "guardian",
    picture: "shell",
  });
  const tester = bot("p1", "Tester", { kind: "tester", picture: "rat" });
  synthetic.bots.push(guardian, tester);
  const at = "2026-01-01T12:00:00.000Z";
  const [run, launch] = [crypto.randomUUID(), crypto.randomUUID()];
  const reviewer = {
    ...synthetic.agents[1],
    ...{ id: "guardian", title: "Example task · Guardian", taskId: "123" },
    ...{ status: "done", unread: true, updatedAt: at },
    progress: {
      kind: "needs-you",
      note: "It found a security problem that is already in the default branch, or did not say if there is one.",
    },
  };
  scoped.agents.push(reviewer);
  synthetic.assignments = scoped.assignments = [
    {
      ...{ requestId: launch, projectId, taskId: "123", botId: guardian.id },
      ...{ profile: "security-reviewer", orchestrator: "paseo" },
      ...{ provider: "codex", agentId: "guardian", prNumber: 42 },
      ...{ createdAt: at, status: "started", workflow: run },
    },
  ];
  synthetic.workflows = {
    saved: [],
    runs: [
      {
        ...{ id: run, projectId, taskId: "123", title: "Example task" },
        ...{ createdAt: at, dismissed: true },
        pull: { number: 42, url: scoped.prs[0].url },
        steps: [
          { id: "code", requestId: run },
          {
            ...{ id: "review", by: guardian.id, use: "security-reviewer" },
            ...{ requestId: launch, review: "done", endedAt: at },
          },
        ],
        state: { kind: "ready", at, open: 0 },
      },
    ],
  };
  scoped.prs[0].isCrossRepository = true;
  await page.goto(base);
  const waiting = map.locator(".session, .board > div > div", {
    hasText: "Example task · Guardian",
  });
  await waiting.getByText("Needs you", { exact: true }).first().waitFor();
  await page.goto(`${base}/#projects/${projectId}/tasks/123`);
  const steps = await openLine("Steps");
  const step = steps.locator("ol > li", { hasText: "Guardian" });
  await step.getByText("Needs you", { exact: true }).waitFor();
  assert.equal(await step.getByText("Done", { exact: true }).count(), 0);
  await views("workflow-needs-you", dialog, step);
  await openMore();
  await button("Review security").waitFor();
  assert.equal(await button("Test PR").count(), 0);
  console.log("a workflow does not hide an older problem");
});
