import assert from "node:assert/strict";

export const computer = { width: 1440, height: 900 };

// The address of a task of the demo.
export const addressOf = ([project, number], line = "") =>
  `projects/${project}/tasks/tasks/${encodeURIComponent(`example/${project}#${number}`)}${line}`;

// The screen of a task, as the owner sees it before and after a line is open.
export const stageTools = ({ page, dialog, now }) => {
  const summary = (name) =>
    dialog
      .locator("details.task-line > summary")
      .filter({ has: page.getByRole("heading", { name, exact: true }) });
  return {
    summary,
    focused: (target) => target.and(page.locator(":focus")).waitFor(),
    opened: () => dialog.locator("details.task-line[open] > summary h3"),
    // Whole on screen, without scrolling.
    async isInView(target) {
      const { y, height } = await target.boundingBox();
      return y >= 0 && y + height <= page.viewportSize().height;
    },
    // Only with the Tab key.
    async reach(target) {
      for (let i = 0; i < 60; i++) {
        if (await target.evaluate((el) => el === document.activeElement))
          return;
        await page.keyboard.press("Tab");
      }
      assert.fail(`The keyboard does not reach ${target}.`);
    },
    // What the owner reads before a line is open.
    async screen() {
      await now.waitFor();
      const texts = (at) => at.allTextContents();
      // The images, an explanation, the way to the proof and what else needs the owner are
      // not actions of the card.
      const buttons = await now.locator("button, a").evaluateAll((all) =>
        all
          .filter(
            (el) =>
              el.checkVisibility() &&
              !el.closest("ul, [role=group], .proof-result, .explain"),
          )
          .map((el) => ({
            name: (el.ariaLabel ?? el.textContent).trim(),
            isMain: el.classList.contains("primary"),
          })),
      );
      const names = (isMain) =>
        buttons.filter((b) => b.isMain === isMain).map((b) => b.name);
      return {
        label: await now.locator(".now-head .status").innerText(),
        path: (
          await texts(
            dialog
              .getByRole("list", { name: "Path of the task" })
              .getByRole("listitem"),
          )
        ).join(", "),
        mains: names(true),
        others: names(false),
        needs: await texts(
          now
            .getByRole("list", { name: "Also on this task" })
            .getByRole("listitem"),
        ),
        lines: await texts(dialog.locator("details.task-line > summary h3")),
      };
    },
  };
};
