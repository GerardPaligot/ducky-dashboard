import assert from "node:assert/strict";
import { prove, proveDemo } from "./lib/demo.mjs";
import { answerProject } from "./lib/server.mjs";
import { contrast, useTheme, viewsOf } from "./lib/views.mjs";

const focused = (target) =>
  target.evaluate((el) => el === document.activeElement);

// The page Projects: a card for each project, its menu and what it opens.
await proveDemo(async (demo) => {
  const { page, map, nav, dialog, button, shot, wide, narrow, fits } = demo;
  const views = viewsOf(demo);
  const cards = map.locator(".project-card");
  const card = (name) => cards.filter({ hasText: name });
  const open = (name) => card(name).getByRole("button").first();
  const more = (name) => button("Actions for " + name);
  const menu = map.locator(".menu");
  const item = (name) => menu.getByRole("button", { name, exact: true });
  const names = () => cards.locator("b").allInnerTexts();
  const tablets = "Improve the layout on tablets";
  await button("Projects").click();
  // The starred project comes first, then the others, then the folders without tasks.
  assert.deepEqual(await names(), [
    ...["notes", "Browser", tablets, "recipes", "plants", "songs"],
    "letters",
    ...["poems", "invoices", "clock", "Kites", "lighthouse"],
    ...["Journal", "Sketches"],
  ]);
  const count = nav.getByRole("button", { name: "Projects" }).locator("code");
  assert.equal(await count.innerText(), "14");
  const texts = await cards.allInnerTexts();
  assert.deepEqual(
    texts.map((text) => text.split(/\s*\n\s*/).filter(Boolean)),
    [
      ["N", "notes", "GitHub"],
      ["B", "Browser", "Asana"],
      ["I", tablets, "Asana"],
      ["R", "recipes", "GitHub"],
      ["P", "plants", "GitHub"],
      ["S", "songs", "GitHub"],
      ["L", "letters", "GitHub"],
      ["P", "poems", "GitHub"],
      ["I", "invoices", "GitHub"],
      ["C", "clock", "This Mac"],
      ["K", "Kites", "My own list"],
      ["L", "lighthouse", "GitHub"],
      ["J", "Journal", "Choose tasks"],
      ["S", "Sketches", "No agent tool has it"],
    ],
  );
  assert.equal(await card(tablets).locator("b").getAttribute("title"), tablets);
  // A screen reader gets the whole name and the tracker, without the letter.
  await map.getByRole("button", { name: tablets + " Asana" }).waitFor();
  for (const name of ["Journal", "Sketches"])
    assert.equal(
      await open(name).evaluate((el) => getComputedStyle(el).borderStyle),
      "dashed",
    );

  // The letter is easy to read on every color that an ID can give.
  const icon = card("Browser").locator(".project-icon");
  const hue = (value) =>
    icon.evaluate((el, v) => el.style.setProperty("--hue", v), value);
  const own = await icon.evaluate((el) => el.style.getPropertyValue("--hue"));
  for (const theme of ["dark", "light"]) {
    await useTheme(page, theme);
    for (let value = 0; value < 360; value += 5) {
      await hue(value);
      const seen = await contrast(icon);
      assert(seen >= 4.5, `${seen.toFixed(2)} at ${value} in ${theme}`);
    }
    await hue(own);
    for (const text of await cards.locator("b, small").all())
      assert((await contrast(text)) >= 4.5, await text.innerText());
    const perRow = async () => {
      const boxes = await Promise.all(
        (await cards.all()).map((c) => c.boundingBox()),
      );
      return boxes.filter(({ y }) => y === boxes[0].y).length;
    };
    assert((await perRow()) > 2);
    await shot("cards-" + theme);
    await more("Sketches").click();
    await menu.getByText("No agent tool has this folder any more.").waitFor();
    await shot("menu-" + theme);
    await page.keyboard.press("Escape");
    await narrow();
    assert.equal(await perRow(), 2);
    assert(await fits(map));
    await shot("cards-phone-" + theme);
    await more("Sketches").click();
    await item("Add it again").waitFor();
    // The card is the last one, so the page can scroll to the end of its menu.
    await menu.evaluate((el) => el.scrollIntoView({ block: "nearest" }));
    const { x, y, width, height } = await menu.boundingBox();
    assert(width >= 140 && x >= 0 && x + width <= 390);
    assert(y >= 0 && Math.floor(y + height) <= 844);
    await shot("menu-phone-" + theme);
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "hidden" });
    await wide();
  }
  // A long name takes two lines at most.
  const long = card("Browser").locator("b");
  const lines = (text) =>
    long.evaluate((el, value) => {
      const before = el.textContent;
      el.textContent = value;
      const count =
        el.clientHeight / parseFloat(getComputedStyle(el).lineHeight);
      el.textContent = before;
      return Math.round(count);
    }, text);
  assert.equal(await lines("Browser"), 1);
  assert.equal(await lines("A long name of a project ".repeat(8)), 2);
  assert.equal(await lines("x".repeat(200)), 2);

  // The keyboard reaches the menu after its card and its star, and the menu opens no project.
  await open("Browser").focus();
  await page.keyboard.press("Tab");
  assert(await focused(button("Star Browser")));
  await page.keyboard.press("Tab");
  assert(await focused(more("Browser")));
  await page.keyboard.press("Enter");
  await item("Remove from Ducky").waitFor();
  assert.deepEqual(await menu.getByRole("button").allInnerTexts(), [
    "Services",
    "Remove from Ducky",
  ]);
  assert.match(page.url(), /#projects$/);
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
  assert(await focused(more("Browser")));

  // A folder leaves with its two projects, once the owner confirms.
  await page.keyboard.press("Enter");
  await menu.locator("button:focus").waitFor();
  await page.keyboard.press("Tab");
  assert(await focused(item("Remove from Ducky")));
  await page.keyboard.press("Enter");
  await dialog.getByText("Remove Android from Ducky?").waitFor();
  await dialog.getByText("These 2 projects leave Ducky:").waitFor();
  assert.deepEqual(await dialog.getByRole("listitem").allInnerTexts(), [
    "Browser",
    tablets,
  ]);
  await views("remove");
  await button("Cancel").click();
  await dialog.waitFor({ state: "hidden" });
  await map.locator(".more:focus").waitFor();
  assert(await focused(more("Browser")));
  assert.equal(await cards.count(), 14);
  await more("Browser").click();
  await item("Remove from Ducky").click();
  await button("Confirm removal").click();
  await dialog.waitFor({ state: "hidden" });
  // The dialog can close before the list is read again.
  await more("Browser").waitFor({ state: "detached" });
  assert.deepEqual((await names()).slice(0, 2), ["notes", "recipes"]);
  assert.equal(await count.innerText(), "12");

  // A folder without tasks opens the form to choose them, from its whole card.
  await open("Journal").focus();
  await page.keyboard.press("Enter");
  await dialog.getByText("example/journal", { exact: true }).waitFor();
  await views("choose-tasks");
  await button("Close").click();
  await more("Sketches").click();
  await item("Add it again").click();
  await dialog.getByText("Ducky adds the folder to Paseo.").waitFor();
  await button("Close").click();

  // The whole card opens the page of the project.
  await card("notes").click({ position: { x: 5, y: 130 } });
  await map.getByRole("heading", { name: "notes", exact: true }).waitFor();
  assert.match(page.url(), /#projects\/notes$/);
});

// Two projects with one name, and a color that stays after a restart.
await prove(async ({ page, base, map, button, shot }) => {
  const { synthetic } = await answerProject(page);
  const [project] = synthetic.projects;
  const [source] = synthetic.sources;
  synthetic.projects = [
    { ...project, repository: "example/app" },
    { ...project, id: "other", sourceId: "p2", repository: "example/other" },
  ];
  synthetic.sources = [
    { ...source, repository: "example/app" },
    { ...source, id: "p2", name: "Other", repository: "example/other" },
  ];
  await page.goto(base + "/#projects");
  await map.getByText("example/app", { exact: true }).waitFor();
  await map.getByText("example/other", { exact: true }).waitFor();
  await button(`Actions for ${project.name} in example/other`).waitFor();
  await shot("same-name");
  const icons = map.locator(".project-icon");
  const colors = () =>
    icons.evaluateAll((all) =>
      all.map((el) => getComputedStyle(el).backgroundColor),
    );
  const before = await colors();
  assert.notEqual(before[0], before[1]);
  await page.reload();
  await icons.first().waitFor();
  assert.deepEqual(await colors(), before);
});
