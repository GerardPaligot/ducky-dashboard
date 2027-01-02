import assert from "node:assert/strict";
import { prove } from "./lib/demo.mjs";
import { answerCheck } from "./lib/final-check.mjs";
import { viewsOf } from "./lib/views.mjs";

// The agent that got the work back has nothing left to do, and the owner is asked.
await prove(async (tools) => {
  const { button, dialog, now, openLine, page } = tools;
  const views = viewsOf(tools);
  const at = new Date().toISOString();
  const sent = {
    kind: "sent",
    at,
    to: "author",
    requestId: crypto.randomUUID(),
  };
  const reason = "The description names another file.";
  const known = await answerCheck(tools, {
    answer: { kind: "back", at, to: "findings", newCommit: true, reason },
    events: [sent],
  });
  const { posts, project, run, server } = known;
  const question = "Is the description right now?";
  const block = {
    ...{
      id: crypto.randomUUID(),
      step: "final",
      agentId: "one",
      updatedAt: at,
      at,
    },
    said: "It was right already.",
    why: "The agent that got the work back pushed nothing. Read its answer.",
    commit: run.checks[0].head,
    answer: {
      at,
      answers: [
        {
          ...{ answer: "ask", because: "scope", question },
          ...{ message: "Look at it again.", reason: "The task names two." },
        },
      ],
    },
    events: [],
  };
  run.blocks = [block];
  run.state = { kind: "waiting", step: "final", note: question, you: true };
  await page.reload();
  await button("Send to the agent").waitFor();
  await now.getByText("is for when nothing is left to do").waitFor();
  await views("nothing-left");
  // Without an agent tool, no new check can start.
  const { services } = project;
  project.services = { ...services, agents: { tools: [] } };
  await page.reload();
  const noTool = now
    .locator("form")
    .getByText("This project has no agent tool");
  await noTool.waitFor();
  assert(await button("New final check").isDisabled());
  assert(await button("Send to the agent").isEnabled());
  await views("nothing-left-no-tool");
  project.services = services;
  await page.reload();
  await noTool.waitFor({
    state: "detached",
  });
  server.answer = (route) => {
    block.events = [{ kind: "over", at, how: "on", check: "you" }];
    run.checks[0].events.push({ kind: "again", at, unchanged: true });
    run.state = { kind: "waiting", step: "final" };
    return route.fulfill({ json: { ok: true } });
  };
  const answered = page.waitForResponse("**/api/page/change-workflow");
  await button("New final check").focus();
  await page.keyboard.press("Enter");
  await answered;
  await button("New final check").waitFor({ state: "detached" });
  assert.deepEqual(posts, [
    { type: "nothingLeft", id: known.id, block: block.id },
  ]);
  await openLine("Decisions");
  await dialog
    .getByText("The agent changed no code. You asked for a new final check")
    .waitFor();
  await views("nothing-left-decisions");
});
