import assert from "node:assert/strict";
import { toast } from "./clicks.mjs";
import { openLine } from "./page.mjs";
import { partsOf } from "./project.mjs";
import { useTheme } from "./views.mjs";

// What the proofs of the plans share.
export const planTools = (demo) => {
  const { page, map, dialog, tabs, narrow, wide, fits, shot } = demo;
  const { area: card, enter, focused } = partsOf(demo);
  return {
    card,
    toApprove: card("Plan to approve"),
    atWork: card("Plan at work"),
    // The numbered steps that are not over, not the lists in them.
    stepsOf: (plan) => plan.locator(".panel > ol > li"),
    foldOf: (plan) => plan.locator(".panel > details"),
    // The panel of the task of a step, at its line about the plan.
    async lineOf(step) {
      await enter(step.locator(".task-title"));
      return openLine(dialog, "Plan");
    },
    // The first tab, once it is there. It has the small card of a plan.
    async overview() {
      await enter(tabs.getByRole("button", { name: "Overview" }));
      await card("Ready to start").waitFor();
    },
    openPlan: map.getByRole("button", { name: "Open the plan" }),
    // The numbers that the owner sees, which are also those in the texts.
    numbersIn: async (place) =>
      (await place.getByText(/^Step \d+\./).allTextContents()).map((text) =>
        Number(/^Step (\d+)\./.exec(text)[1]),
      ),
    says: (text) => dialog.getByText(text).first().waitFor(),
    toast: (text) => toast(page, text),
    enter,
    focused,
    async views(title, area, top = area) {
      await top.scrollIntoViewIfNeeded();
      await shot(title + "-dark");
      await useTheme(page, "light");
      await shot(title + "-light");
      await useTheme(page, "dark");
      await narrow();
      await top.scrollIntoViewIfNeeded();
      assert(await fits(area), title);
      await shot(title + "-phone");
      await wide();
    },
  };
};
