import assert from "node:assert/strict";
import { prove, proveDemo } from "./lib/demo.mjs";
import { later } from "./lib/page.mjs";
import { answerProject } from "./lib/server.mjs";
import { contrast, useTheme } from "./lib/views.mjs";

const focused = (target) =>
  target.evaluate((el) => el === document.activeElement);

// The stars of a page: the cards, the group of the sidebar and what is marked there.
function starsOf({ page, map, nav, button, fits }) {
  const group = nav.getByRole("group", { name: "Starred" });
  const aside = page.locator("aside");
  return {
    group,
    aside,
    star: (name) => button("Star " + name),
    unstar: (name) => button("Remove the star from " + name),
    names: () => map.locator(".project-card b").allInnerTexts(),
    inSidebar: () =>
      group
        .getByRole("button")
        .evaluateAll((all) => all.map((el) => el.getAttribute("aria-label"))),
    current: () =>
      nav
        .locator("[aria-current]")
        .evaluateAll((all) => all.map((el) => el.getAttribute("aria-label"))),
    // Nothing is wider than its place.
    async allFit() {
      for (const area of [page.locator("html"), map, aside])
        assert(await fits(area));
    },
  };
}

// The star on a card and on the page of a project, and the group in the sidebar.
await proveDemo(async (demo) => {
  const { page, map, nav, button, shot, wide, narrow } = demo;
  const stars = starsOf(demo);
  const { star, unstar, names, inSidebar, current, group, allFit } = stars;
  const tablets = "Improve the layout on tablets";
  const others = ["recipes", "plants"];
  const folders = ["Journal", "Sketches"];
  const title = (name) =>
    map.getByRole("heading", { level: 1, name, exact: true });
  await button("Projects").click();
  assert.deepEqual(await names(), [
    ...["notes", "Browser", tablets, ...others, ...folders],
  ]);
  assert.deepEqual(await inSidebar(), ["notes"]);
  assert.deepEqual(await current(), ["Projects"]);
  assert.equal(await map.locator(".star").count(), 5);

  // The card moves, keeps the focus on its star, and does not open.
  await star("plants").click();
  await unstar("plants").waitFor();
  assert.deepEqual(await names(), [
    ...["notes", "plants", "Browser", tablets, "recipes", ...folders],
  ]);
  assert.deepEqual(await inSidebar(), ["notes", "plants"]);
  assert(await focused(unstar("plants")));
  assert.equal(
    await unstar("plants").getAttribute("title"),
    "Remove the star from plants",
  );
  await title("Projects").waitFor();
  assert.match(page.url(), /#projects$/);

  // The same with the keyboard, with each of its two keys.
  await map
    .locator(".project-card")
    .filter({ hasText: tablets })
    .getByRole("button")
    .first()
    .focus();
  await page.keyboard.press("Tab");
  assert(await focused(star(tablets)));
  await page.keyboard.press("Enter");
  await unstar(tablets).waitFor();
  assert(await focused(unstar(tablets)));
  const three = [tablets, "notes", "plants"];
  assert.deepEqual(await inSidebar(), three);
  assert.deepEqual(await names(), [...three, "Browser", "recipes", ...folders]);
  await page.keyboard.press("Space");
  await star(tablets).waitFor();
  assert(await focused(star(tablets)));
  await page.keyboard.press("Space");
  await unstar(tablets).waitFor();

  for (const theme of ["dark", "light"]) {
    await useTheme(page, theme);
    for (const button of [unstar("notes"), star("Browser")])
      assert((await contrast(button)) >= 3);
    await shot("cards-" + theme);
    await narrow();
    await allFit();
    await shot("cards-phone-" + theme);
    await wide();
  }

  // The star is beside the name on the page of the project, and only one entry of the
  // sidebar is marked.
  await group.getByRole("button", { name: "notes" }).focus();
  await page.keyboard.press("Enter");
  await title("notes").waitFor();
  assert.match(page.url(), /#projects\/notes$/);
  assert.deepEqual(await current(), ["notes"]);
  const name = await title("notes").boundingBox();
  const beside = await unstar("notes").boundingBox();
  const gap = beside.x - name.x - name.width;
  assert(gap >= 0 && gap < 10, `${gap}`);
  for (const theme of ["dark", "light"]) {
    await useTheme(page, theme);
    await shot("project-" + theme);
    await button("Toggle sidebar").click();
    await shot("collapsed-" + theme);
    await button("Toggle sidebar").click();
    await narrow();
    await allFit();
    await shot("project-phone-" + theme);
    await wide();
  }
  await unstar("notes").click();
  await star("notes").waitFor();
  assert(await focused(star("notes")));
  assert.deepEqual(await inSidebar(), [tablets, "plants"]);
  assert.deepEqual(await current(), ["Projects"]);
  await star("notes").click();
  await unstar("notes").waitFor();
  assert.deepEqual(await current(), ["notes"]);
  await button("Settings").click();
  assert.deepEqual(await current(), ["Settings"]);

  // A narrow sidebar has the letter of each project, and its name in the label.
  const icon = group.locator(".project-icon");
  const check = async () => {
    assert.deepEqual(await icon.allInnerTexts(), ["I", "N", "P"]);
    for (const entry of await group.getByRole("button").all()) {
      assert(await entry.locator(".project-icon").isVisible());
      assert(!(await entry.locator(".truncate").isVisible()));
      assert.equal(
        await entry.getAttribute("title"),
        await entry.getAttribute("aria-label"),
      );
    }
    // In the column of the other icons, in rows of the same height.
    const page = nav.getByRole("button", { name: "Projects", exact: true });
    const middle = ({ x, width }) => x + width / 2;
    const [a, b] = [icon.first(), page.locator("svg")];
    const far = middle(await a.boundingBox()) - middle(await b.boundingBox());
    assert(Math.abs(far) <= 1, `${far}`);
  };
  await button("Toggle sidebar").click();
  await check();
  await group.getByRole("button", { name: "plants" }).click();
  await title("plants").waitFor();
  assert.deepEqual(await current(), ["plants"]);
  await button("Toggle sidebar").click();
  await narrow();
  await check();
  await group.getByRole("button", { name: "notes" }).click();
  await title("notes").waitFor();
  await wide();

  // Without a star, the sidebar only has its pages.
  await button("Projects").click();
  for (const name of ["notes", tablets, "plants"]) await unstar(name).click();
  await group.waitFor({ state: "detached" });
  assert.equal(await nav.getByText("Starred").count(), 0);
  assert.equal(await nav.locator(":scope > div").count(), 11);
  assert.equal(await nav.getByRole("button").count(), 11);
  assert.deepEqual(await names(), [
    ...["Browser", tablets, "notes", ...others, ...folders],
  ]);
  await shot("no-star");
});

// What the page shows while Ducky saves a star, and when it cannot.
await prove(async (tools) => {
  const { page, base, map, button, shot, narrow, wide } = tools;
  const { group, aside, star, unstar, ...stars } = starsOf(tools);
  const { names, inSidebar, current, allFit } = stars;
  const { synthetic, scoped } = await answerProject(page);
  const [project] = synthetic.projects;
  const [source] = synthetic.sources;
  const other = { ...project, id: crypto.randomUUID(), name: "Other project" };
  synthetic.projects = [project, other];
  const asked = [];
  // How the next requests end. Each waits for it.
  let answer = Promise.withResolvers();
  await page.route("**/api/stars", async (route) => {
    const request = route.request().postDataJSON();
    asked.push(request.starred);
    const { status, error } = await answer.promise;
    if (!status) return route.abort();
    if (status === 200)
      synthetic.starred = request.starred ? [request.projectId] : [];
    return route.fulfill({ status, json: error ? { error } : { ok: true } });
  });
  const toast = page.locator(".toast");
  await page.goto(base + "/#projects");
  await star(other.name).waitFor();
  assert.equal(await group.count(), 0);

  // At once in both places, before the answer.
  await star(other.name).click();
  await unstar(other.name).waitFor();
  assert.deepEqual(await names(), [other.name, project.name]);
  assert.deepEqual(await inSidebar(), [other.name]);
  assert.deepEqual(synthetic.starred, undefined);
  answer.resolve({ status: 200 });
  await page.waitForResponse("**/api/snapshot");
  assert.deepEqual(synthetic.starred, [other.id]);
  assert.deepEqual(await inSidebar(), [other.name]);
  assert.equal(await toast.count(), 0);

  // The last of two quick clicks wins, and the second waits for the first.
  asked.length = 0;
  answer = Promise.withResolvers();
  await unstar(other.name).click();
  await star(other.name).click();
  await unstar(other.name).waitFor();
  assert.deepEqual(asked, [false]);
  const second = page.waitForResponse(
    (r) => r.url().endsWith("/api/stars") && r.request().postDataJSON().starred,
  );
  answer.resolve({ status: 200 });
  await second;
  await page.waitForResponse("**/api/snapshot");
  assert.deepEqual(asked, [false, true]);
  assert.deepEqual(synthetic.starred, [other.id]);
  assert.deepEqual(await inSidebar(), [other.name]);

  // A failure takes the star back in both places, and says so.
  const refusal = "Add this project to Ducky first.";
  for (const [title, end, text, offline] of [
    ["refused", { status: 404, error: refusal }, refusal],
    ["aborted", {}, "The star was not saved."],
    ["offline", {}, "The star was not saved.", true],
  ]) {
    await later(toast, { state: "hidden" });
    if (offline) await page.context().setOffline(true);
    answer = Promise.withResolvers();
    await star(project.name).click();
    await unstar(project.name).waitFor();
    assert.deepEqual(await inSidebar(), [project.name, other.name]);
    answer.resolve(end);
    await toast.getByText(text, { exact: true }).waitFor();
    await star(project.name).waitFor();
    assert.deepEqual(await inSidebar(), [other.name]);
    assert.deepEqual(await names(), [other.name, project.name]);
    await shot(title);
    if (offline) await page.context().setOffline(false);
  }

  // A silent project keeps its place. An unavailable one only leaves the sidebar.
  const refresh = button("Refresh");
  const outage = { reason: "Paseo did not answer.", blocked: true };
  synthetic.projects = [project, { ...other, outage }];
  await refresh.click();
  await map.getByText("No answer for now").waitFor();
  assert.deepEqual(await inSidebar(), [other.name]);
  assert.deepEqual(await names(), [other.name, project.name]);
  synthetic.projects = [project];
  synthetic.unavailable = [
    {
      ...{ id: other.id, name: other.name, sourceId: "p1" },
      ...{ repository: other.repository, reason: "workspace", detail: "Gone." },
    },
  ];
  await refresh.click();
  await group.waitFor({ state: "detached" });
  await map.getByText("Not available").waitFor();
  assert.deepEqual(await names(), [other.name, project.name]);
  assert(await unstar(other.name).isVisible());
  await shot("unavailable");
  synthetic.projects = [project, other];
  synthetic.unavailable = [];
  await refresh.click();
  await group.waitFor();
  assert.deepEqual(await inSidebar(), [other.name]);

  // Many stars, a long name, and two projects with one name.
  const long = "A long name of a project ".repeat(6).trim();
  const many = Array.from({ length: 40 }, (_, i) => ({
    ...{ ...project, id: crypto.randomUUID(), sourceId: "s" + i },
    ...{ name: i ? "Project " + Math.max(i, 2) : long },
    repository: "example/r" + i,
  }));
  synthetic.sources = many.map(({ sourceId, repository }) => ({
    ...{ ...source, id: sourceId, repository },
  }));
  synthetic.projects = many;
  synthetic.starred = many.map((p) => p.id);
  scoped.projects = [many[0]];
  await refresh.click();
  await group.getByRole("button", { name: long }).waitFor();
  assert.deepEqual((await inSidebar()).slice(0, 4), [
    ...[long, "Project 2 in example/r1", "Project 2 in example/r2"],
    "Project 3",
  ]);
  await unstar("Project 2 in example/r1").waitFor();
  const entry = group.getByRole("button").first();
  const text = entry.locator(".truncate");
  assert(await text.evaluate((el) => el.scrollWidth > el.clientWidth));
  const height = async (target) => (await target.boundingBox()).height;
  const row = page.getByRole("navigation").getByRole("button").first();
  assert((await height(entry)) - (await height(row)) < 1);
  await entry.click();
  await map.getByRole("heading", { level: 1, name: long }).waitFor();
  assert.deepEqual(await current(), [long]);
  const last = button("Updates");
  const inside = () =>
    last.evaluate((el) => {
      const { top, bottom } = el.getBoundingClientRect();
      return top >= 0 && bottom <= innerHeight;
    });
  for (const [name, resize] of [
    ["wide", wide],
    ["phone", narrow],
  ]) {
    await resize();
    await allFit();
    await aside.evaluate((el) => el.scrollTo(0, 0));
    assert(!(await inside()));
    await shot("many-" + name);
    const box = await aside.boundingBox();
    await page.mouse.move(box.x + box.width / 2, 400);
    await page.mouse.wheel(0, 5000);
    await page.waitForFunction(() => {
      const el = document.querySelector("aside");
      return el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
    });
    assert(await inside());
    await last.click();
    await map.getByRole("heading", { level: 1, name: "Updates" }).waitFor();
    await entry.click();
  }
});
