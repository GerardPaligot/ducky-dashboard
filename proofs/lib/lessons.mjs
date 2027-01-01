import { partsOf } from "./project.mjs";
import { workflowIn } from "./workflow.mjs";

// What the proofs of the rules from the reviews share.
export const lessonTools = (demo) => {
  const { page, map } = demo;
  const { area, board, enter, focused, named } = partsOf(demo);
  const title = "Rules from the reviews";
  const card = page.getByRole("dialog", { name: title, exact: true });
  const opened = async () => {
    await card.waitFor();
    await page.waitForFunction(
      (el) => el.contains(document.activeElement),
      await card.elementHandle(),
    );
  };
  // What needs the owner, in the first tab.
  const asked = area("Needs you")
    .locator(".attention")
    .filter({ hasText: title });
  const cross = card.getByRole("button", { name: "Close", exact: true });
  const rule = (number) =>
    card.locator("ol > li").filter({
      has: page.getByLabel("Text of rule " + number),
    });
  return {
    brought: area("What the reviewers bring"),
    learning: area(title),
    // Its line in the workflow.
    line: workflowIn(page).line(title),
    learn: area(title).getByRole("button", {
      name: "Learn from the reviews",
    }),
    card,
    rule,
    text: (number) =>
      card.getByLabel("Text of rule " + number, { exact: true }),
    choose: (answer, number) =>
      card.getByRole("button", { name: `${answer} rule ${number}` }),
    inCard: (name) => card.getByRole("button", { name, exact: true }),
    tab: (name) => named(name).click(),
    enter,
    focused,
    asked,
    opened,
    // The panel, from the first tab. Its cross leads back to what opened it.
    async openCard() {
      await enter(asked);
      await opened();
    },
    async leaveCard() {
      await enter(cross);
      await card.waitFor({ state: "detached" });
      await focused(asked);
    },
    dropped: "Close the proposals",
    board,
    needs: map.getByRole("heading", { name: /^(Needs you|Nothing needs you)/ }),
  };
};

export const sizesOf = ({ wide, narrow }) => [
  ["wide", wide],
  ["phone", narrow],
];
