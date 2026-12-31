import assert from "node:assert/strict";
import { bot } from "./lib/bots.mjs";
import { prove } from "./lib/demo.mjs";
import { later } from "./lib/page.mjs";
import { answerOverview } from "./lib/server.mjs";
import { teamId } from "../shared/schema/team.ts";
import { workflowIn } from "./lib/workflow.mjs";

// A message can arrive just as the timer of the one before ends, when React has not
// shown it yet. It must stay.
await prove(async ({ page, base, map, dialog, button }) => {
  const synthetic = await answerOverview(page);
  Object.assign(synthetic, {
    teams: [{ id: teamId, name: "My team" }],
    ...{ bots: [bot(teamId, "Writer")], limits: { running: 3, projects: [] } },
    workflows: {
      runs: [],
      rules: [],
      saved: [{ sourceId: teamId, on: true, openPR: true }],
    },
  });
  for (const path of ["limits", "bots"])
    await page.route("**/api/" + path, (route) =>
      route.fulfill({ json: { ok: true } }),
    );
  await page.addInitScript(() => {
    // The last message that got a timer, until the page stops it.
    const { setTimeout, clearTimeout } = window;
    let last;
    window.setTimeout = (end, ms, ...args) => {
      const id = setTimeout(end, ms, ...args);
      if (ms === 3200) last = { id, end };
      return id;
    };
    window.clearTimeout = (id) => {
      if (id === last?.id) last = undefined;
      clearTimeout(id);
    };
    // React draws after a message on its own channel, the first one of the page.
    const { postMessage } = MessagePort.prototype;
    let react, held;
    MessagePort.prototype.postMessage = function (...args) {
      react ??= this;
      if (held && this === react) held.push(args);
      else postMessage.apply(this, args);
    };
    window.hold = () => (held = []);
    // The timer ends, and only then React draws. False if there was no timer.
    window.endAndDraw = () => {
      const { end } = last ?? {};
      end?.();
      for (const args of held) postMessage.apply(react, args);
      held = undefined;
      return !!end;
    };
  });
  await page.goto(base + "/#my-team");
  const toast = page.locator(".toast");
  const reviewers = map.getByLabel("Reviewers for one task");
  await workflowIn(page).line("Review").open();
  // From here, only this proof moves the time.
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
  await reviewers.selectOption("2");
  await later(toast.getByText("Limit saved"));

  await map.getByRole("button", { name: /^Writer/ }).click();
  await button("Change").click();
  await dialog.getByLabel("Name").fill("Author");
  assert.equal(await toast.innerText(), "Limit saved");
  await page.evaluate(() => window.hold());
  const reread = page.waitForRequest("**/api/snapshot");
  await button("Save bot").click();
  // The page asked for the message just before it reads the overview again.
  await reread;
  assert.equal(await toast.innerText(), "Limit saved");
  assert(await page.evaluate(() => window.endAndDraw()));
  await toast.getByText("Bot saved").waitFor();
  await later(toast, { state: "hidden" });
});
