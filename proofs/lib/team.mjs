// The parts of the page that are about a team, and the question about it.
export const teamOf = ({ page, map, dialog }) => {
  const question = page.getByRole("alertdialog");
  const named = (name) => page.getByText(name, { exact: true });
  const list = (name) => map.getByRole("list", { name, exact: true });
  return {
    question,
    // One of its answers.
    answer: (name) => question.getByRole("button", { name, exact: true }),
    // What changes in some projects.
    effect: (names) =>
      question.getByRole("listitem", { name: names, exact: true }),
    bots: map.locator(".row.bot"),
    bot: (name) => map.locator(".row.bot").filter({ has: named(name) }),
    followers: list("Projects that follow").getByRole("listitem"),
    all: list("All projects").getByRole("listitem"),
    following: map.getByRole("region", { name: "My team", exact: true }),
    // One project of the form that makes projects follow, and one of its bots.
    start: (name) => dialog.getByRole("region", { name, exact: true }),
    // The kind of the bot can be after its name.
    line: (area, name) =>
      area.getByRole("group", { name: new RegExp(`^${name}( · |$)`) }),
    // The card of a team, in the list of them.
    card: (name) => map.locator(".team-card").filter({ has: named(name) }),
    // Opens the page of a team as a click does.
    async openTeam(name = "My team") {
      await page
        .getByRole("button", { name: "Teams", exact: true })
        .first()
        .click();
      await map
        .locator(".team-card")
        .filter({ has: named(name) })
        .click();
      await map.getByRole("heading", { level: 1, name }).waitFor();
    },
    toast: page.locator(".toast"),
    // While the question is open, nothing below it has a role.
    async closed() {
      await question.waitFor({ state: "hidden" });
      await dialog.waitFor({ state: "hidden" });
    },
    async openTab(project, tab = "team") {
      const hash = `projects/${project}/${tab}`;
      await page.evaluate((hash) => (location.hash = hash), hash);
      await map.getByRole("heading", { level: 1, name: project }).waitFor();
    },
  };
};

// A thumb can reach each of these.
export async function touchable(targets) {
  for (const target of await targets.all()) {
    if (!(await target.isVisible())) continue;
    const { height } = await target.boundingBox();
    if (height < 42)
      throw new Error(`${height} px for ${await target.innerText()}`);
  }
}

export const isFocused = (target) =>
  target.evaluate((el) => el === document.activeElement);

// Goes to a control with one key, then uses another one.
export async function press(target, { go = "Tab", use = "Enter" } = {}) {
  const { keyboard } = target.page();
  await target.waitFor();
  for (let i = 0; i < 100 && !(await isFocused(target)); i++)
    await keyboard.press(go);
  if (!(await isFocused(target))) throw new Error(`${go} does not reach it.`);
  await keyboard.press(use);
}
