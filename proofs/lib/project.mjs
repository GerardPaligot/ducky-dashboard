import assert from "node:assert/strict";

// The parts of the page of a project, and what every tab has to respect.
export const partsOf = ({ page, map, tabs }) => {
  const area = (name) => map.getByRole("region", { name, exact: true });
  const named = (name) =>
    tabs.getByRole("button", { name: new RegExp("^" + name) });
  return {
    area,
    named,
    board: map.getByRole("button", { name: /^Board/ }),
    hash: () => new URL(page.url()).hash,
    chosen: tabs.locator("[aria-pressed=true]"),
    focused: (target) => target.and(page.locator(":focus")).waitFor(),
    // Only with the keyboard, once the page can take it.
    async enter(target) {
      await target.click({ trial: true });
      await target.focus();
      await page.keyboard.press("Enter");
    },
    height: () => map.evaluate((el) => el.scrollHeight),
    // The tabs are on one line, and the chosen one is whole on the screen.
    async onOneLine() {
      const { bar, chosen, tops } = await tabs.evaluate((el) => {
        const box = (at) => at.getBoundingClientRect().toJSON();
        const buttons = [...el.querySelectorAll("button")];
        return {
          bar: box(el),
          chosen: buttons
            .filter((b) => b.getAttribute("aria-pressed") === "true")
            .map(box)[0],
          tops: new Set(buttons.map((b) => Math.round(box(b).top))).size,
        };
      });
      assert.equal(tops, 1);
      if (!chosen) return;
      assert(chosen.left >= bar.left - 1, "The chosen tab starts too early.");
      assert(chosen.right <= bar.right + 1, "The chosen tab ends too late.");
    },
  };
};
