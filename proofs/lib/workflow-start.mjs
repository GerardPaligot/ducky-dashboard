import assert from "node:assert/strict";
import { later } from "./page.mjs";
import { workflowIn } from "./workflow.mjs";

export const followed = "Then the team continues";

// What the proofs of the workflows share: the project, its reviewers, and the form of a
// start with the next steps.
export function workflowTools(demo) {
  const { page, base, map, dialog, button, tabs, nav, pickBot } = demo;
  const { withoutDesign, newAgent, openMore } = demo;
  const { line } = workflowIn(page);
  const review = line("Review");
  const visit = async (hash) => {
    await page.goto("about:blank");
    await page.goto(base + "/?demo#" + hash);
  };
  const tab = async (project) => {
    await visit("projects/" + project);
    await tabs.getByText("Workflow").click();
  };
  // The bots that review, once there are as many as expected.
  const reviewers = async (...names) => {
    const slot = review.chosen();
    await slot.nth(names.length).waitFor({ state: "detached" });
    if (names.length) await slot.nth(names.length - 1).waitFor();
    assert.deepEqual(await slot.allInnerTexts(), names);
  };
  // A click adds a reviewer or takes it away. The page takes no other change of the
  // workflow until this one is saved.
  const saved = async () => {
    await page.locator(".toast").getByText("Workflow saved").waitFor();
    await later(page.locator(".toast"), { state: "hidden" });
  };
  const pick = async (name) => {
    await review.bot(name).click();
    await saved();
  };

  const another = async () => {
    await openMore();
    await newAgent.click();
  };
  // Without the switch, the form has no workflow.
  const start = async () => {
    await tabs.getByText("Tasks").click();
    await map.getByText("Scale a recipe for more people").click();
    await another();
    await writes();
  };
  // Cook starts with the code. The proof of the designs has the other start.
  const writes = async () => {
    await pickBot("Cook");
    await withoutDesign();
  };
  const follow = dialog.getByRole("switch", { name: followed });
  const steps = dialog.getByRole("list", { name: "Next steps" });
  // Each step of the team, with the words that a screen reader adds.
  const team = async () =>
    (await steps.getByRole("listitem").allInnerTexts()).map((text) =>
      text.replace(/\s+/g, " ").trim(),
    );
  const wanted = dialog.getByRole("group", { name: "Reviewers for this task" });
  const taster = wanted.getByLabel("Taster");
  const stopwatch = wanted.getByLabel("Stopwatch");
  const list = dialog.getByRole("region", { name: "Steps", exact: true });
  const planned = map
    .locator(".plan .row")
    .filter({ hasText: "Scale a recipe for more people" });
  // Ducky's overview lists it, and the form returns to the task.
  const planCook = async () => {
    await button("Plan Cook").click();
    await dialog.locator(".launch-actions").waitFor({ state: "detached" });
    await button("Close").click();
    await nav.getByRole("button", { name: "Overview" }).click();
  };
  return {
    ...{ another, follow, list, pick, planCook, planned, review, reviewers },
    ...{ saved, start, steps, stopwatch, tab, taster, team, visit, wanted },
    writes,
  };
}
