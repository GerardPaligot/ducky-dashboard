// The lines of a workflow, in the tab of a project or in My team.
export function workflowIn(page) {
  const map = page.getByRole("main");
  // One choice between a few values, by its name.
  const choice = (name, area = map) => {
    const group = area.getByRole("group", { name, exact: true });
    const value = (text) =>
      group.getByRole("button", { name: text, exact: true });
    return {
      group,
      value,
      chosen: group.locator("[aria-pressed=true]"),
      // Waits until the page shows it.
      async is(text) {
        await value(text).and(group.locator("[aria-pressed=true]")).waitFor();
      },
    };
  };
  const line = (name) => {
    const at = map.locator("details.task-line").filter({
      has: page.getByRole("heading", { name, exact: true }),
    });
    const summary = at.locator("> summary");
    const area = at.locator("> [role=region]");
    const bots = (list) =>
      list ? area.getByRole("list", { name: list, exact: true }) : area;
    return {
      ...{ at, summary, area },
      state: summary.locator("> span:last-child"),
      mark: summary.locator(".line-mark"),
      says: (text) => area.getByText(text).waitFor(),
      stateIs: (text) =>
        summary.locator("> span:last-child").getByText(text).waitFor(),
      // Opens it, if it is closed.
      async open() {
        await summary.waitFor();
        if ((await at.getAttribute("open")) === null)
          // The middle of a line can be the icon that explains it.
          await summary.locator("h3").click();
        await area.waitFor();
      },
      // A bot, or who else can do it. A list has a name where a line has several.
      bot: (name, list) =>
        bots(list)
          .locator(".bot-option")
          .filter({
            has: page.locator("b").getByText(name, { exact: true }),
          }),
      offered: (list) => bots(list).locator(".bot-option b").allTextContents(),
      chosen: (list) => bots(list).locator(".bot-option[aria-pressed=true] b"),
      choice: (name) => choice(name, area),
      // When a reviewer reviews.
      rule: (bot) => area.getByRole("button", { name: `When ${bot} reviews:` }),
    };
  };
  return {
    ...{ choice, line },
    toggle: map.getByRole("switch", { name: "Use this workflow", exact: true }),
    // What is beside the switch.
    onOff: (text) =>
      map
        .locator(".workflow-switch")
        .getByText(text, { exact: true })
        .waitFor(),
    running: map.getByLabel("Agents at the same time"),
    reviewing: map.getByLabel("Reviewers for one task"),
  };
}

// Opens the project of the recipes again, chooses who approves its designs, and goes to its
// tasks.
export const approverOf =
  ({ page, base, tabs }) =>
  async (who) => {
    await page.goto("about:blank");
    await page.goto(base + "/?demo#projects/recipes");
    await tabs.getByText("Workflow").click();
    const design = workflowIn(page).line("Design");
    await design.open();
    const approver = design.choice("Who approves the design?");
    await approver.value(who).click();
    await approver.is(who);
    await tabs.getByText("Tasks", { exact: false }).first().click();
  };
