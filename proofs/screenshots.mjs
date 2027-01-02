import assert from "node:assert/strict";
import { prove, proveDemo } from "./lib/demo.mjs";
import { answerOverview } from "./lib/server.mjs";
import { useTheme, viewsOf } from "./lib/views.mjs";

// What a pull request changes on screen is shown before its merge, without its branch.
const heading = "What changed on screen";
const earlier =
  "These images are from an earlier version of this pull request.";

// The focus moves just after a dialog opened or closed.
const focused = (at) => at.and(at.page().locator(":focus")).waitFor();

// The images arrive on their own time, and those far below only when they are near.
const loaded = async (images) => {
  for (const image of await images.all()) {
    await image.scrollIntoViewIfNeeded();
    await image.evaluate((el) => el.decode());
  }
};

// The parts of the image in full size. The panel below it is hidden from everyone.
const viewerOf = ({ page, dialog, button }) => {
  const image = dialog.getByRole("img");
  const area = dialog.getByRole("group", { name: "Image in full size" });
  return {
    area,
    image,
    next: button("Next pair"),
    previous: button("Previous pair"),
    async shows(side, size, place) {
      await dialog
        .getByRole("img", { name: new RegExp(`^${side}: `) })
        .waitFor();
      await dialog.getByText(new RegExp(`^${side} · ${size}`)).waitFor();
      assert.equal(await button(side).getAttribute("aria-pressed"), "true");
      if (place) await dialog.getByText(place, { exact: true }).waitFor();
      assert.equal(await image.count(), 1);
    },
    // Only the image goes, not the panel below it.
    async leaves(how = () => page.keyboard.press("Escape")) {
      await how();
      await page.locator(".screenshot-viewer").waitFor({ state: "detached" });
      assert.equal(await dialog.count(), 1);
    },
  };
};

await proveDemo(async (demo) => {
  const { page, base, map, dialog, button, narrow, wide, fits, shot } = demo;
  const { now, openLine } = demo;
  const { keyboard } = page;
  const views = viewsOf(demo);
  const viewer = viewerOf(demo);
  const region = dialog.getByRole("region", { name: heading, exact: true });
  const first = dialog.getByRole("group", { name: heading, exact: true });
  const images = region.getByRole("img");
  const open = (side, size, area = region) =>
    area.getByRole("button", {
      name: `${side}: List of the plants, ${size}`,
      exact: true,
    });
  const together = async (area) => {
    const [a, b] = await Promise.all(
      [
        open("Before", "Wide screen", area),
        open("After", "Wide screen", area),
      ].map((at) => at.boundingBox()),
    );
    return a.y === b.y && a.x + a.width <= b.x;
  };

  // The panel of the task has both pairs, side by side.
  await page.goto("about:blank");
  const task = "projects/plants/tasks/example%2Fplants%2389";
  await page.goto(base + "/?demo#" + task);
  await openLine("Screens");
  await region.getByText(/^Commit [0-9a-f]{7}$/).waitFor();
  await region.getByText("List of the plants · Wide screen").waitFor();
  await region.getByText("List of the plants · Phone").waitFor();
  assert.equal(await images.count(), 4);
  assert.equal(await region.getByText(earlier).count(), 0);
  await loaded(images);
  assert(await together(region));
  await region.scrollIntoViewIfNeeded();
  await views("task");
  // One above the other on a phone.
  await narrow();
  assert.equal(await together(region), false);
  await open("Before", "Phone").scrollIntoViewIfNeeded();
  await shot("task-phone-pair");
  await wide();

  // With the mouse. The image has its own size, and the panel stays open below it.
  await open("After", "Phone").click();
  await viewer.shows("After", "Phone", "2 of 2");
  assert.equal((await viewer.image.boundingBox()).width, 390);
  await button("Before").click();
  await viewer.shows("Before", "Phone");
  await viewer.next.click();
  await viewer.shows("Before", "Wide screen", "1 of 2");
  await loaded(viewer.image);
  await views("full-size");
  // The rest of a large image is reached by scrolling.
  await narrow();
  assert.equal((await viewer.image.boundingBox()).width, 1280);
  assert.equal(await fits(viewer.area), false);
  await wide();
  await viewer.previous.click();
  await viewer.shows("Before", "Phone", "2 of 2");
  await viewer.leaves(() => button("Close").click());
  // A click beside the image closes only the image too.
  await open("After", "Wide screen").click();
  await viewer.shows("After", "Wide screen");
  await viewer.leaves(() => page.mouse.click(4, 4));

  // With the keyboard only.
  const opener = open("Before", "Wide screen");
  await opener.focus();
  await keyboard.press("Enter");
  await focused(viewer.area);
  await viewer.shows("Before", "Wide screen", "1 of 2");
  await keyboard.press("ArrowRight");
  await viewer.shows("After", "Wide screen");
  await keyboard.press("ArrowLeft");
  await viewer.shows("Before", "Wide screen");
  await keyboard.press("ArrowRight");
  // Before, After and Previous come first.
  for (let i = 0; i < 4; i++) await keyboard.press("Tab");
  await focused(viewer.next);
  await keyboard.press("Enter");
  await viewer.shows("After", "Phone", "2 of 2");
  await keyboard.press("ArrowLeft");
  await viewer.shows("Before", "Phone");
  await viewer.leaves();
  await focused(opener);

  // Ready to merge has the first pair, and the way to the others.
  await now.getByText("Ready to merge", { exact: true }).waitFor();
  assert.equal(await first.getByRole("img").count(), 2);
  assert(await together(first));
  await first.scrollIntoViewIfNeeded();
  await loaded(first.getByRole("img"));
  await views("ready");
  const all = first.getByRole("button", { name: "See all 2 pairs" });
  await all.focus();
  await keyboard.press("Enter");
  await viewer.shows("Before", "Wide screen", "1 of 2");
  await viewer.leaves();
  await focused(all);

  // The confirmation keeps what the owner chose.
  await now.getByRole("button", { name: /^Merge/ }).click();
  await dialog.getByRole("heading", { name: "Merge plants #99" }).waitFor();
  const squash = dialog.getByRole("radio", { name: "Squash and merge" });
  assert.equal(await squash.isChecked(), false);
  await squash.check();
  await loaded(first.getByRole("img"));
  await views("confirm");
  await open("After", "Wide screen", first).focus();
  await keyboard.press("Enter");
  await viewer.shows("After", "Wide screen");
  await viewer.leaves();
  assert(await squash.isChecked());
  await focused(open("After", "Wide screen", first));
  await narrow();
  await all.click();
  await viewer.next.click();
  await viewer.shows("Before", "Phone", "2 of 2");
  await loaded(viewer.image);
  await shot("full-size-phone-pair");
  await viewer.leaves(() => button("Close").click());
  assert(await squash.isChecked());
  await wide();
  await button("Cancel").click();
  await region.waitFor();
  await button("Close").click();

  // The same in the panel of the task outside its project, and of the pull request.
  await demo.openTask("Sort the plants by room");
  await openLine("Screens");
  await region.getByText("List of the plants · Phone").waitFor();
  assert.equal(await images.count(), 4);
  await first.waitFor();
  await button("Close").click();
  await button("Pull requests").click();
  await map.locator(".pull").filter({ hasText: "plants #99" }).click();
  await dialog.getByText("Ready to merge", { exact: true }).waitFor();
  assert.equal(await images.count(), 4);
  await loaded(images);
  await region.scrollIntoViewIfNeeded();
  await views("pull");
  await open("After", "Phone").click();
  await viewer.shows("After", "Phone", "2 of 2");
  await viewer.leaves();

  // After the merge, only the panel still has them.
  await dialog.getByRole("button", { name: "Merge plants #99" }).click();
  await first.waitFor();
  await button("Merge").click();
  await page.getByText("Demo · Merged plants #99").waitFor();
  await page.evaluate((task) => {
    location.hash = task;
  }, task);
  await now.getByText("Merged by you").waitFor();
  await openLine("Screens");
  await region.getByText("List of the plants · Phone").waitFor();
  assert.equal(await images.count(), 4);
  assert.equal(await first.count(), 0);
});

// What the demo does not have: old, missing and broken images.
await prove(async (tools) => {
  const { page, base, map, dialog, button } = tools;
  const views = viewsOf(tools);
  const viewer = viewerOf(tools);
  const region = dialog.getByRole("region", { name: heading, exact: true });
  const first = dialog.getByRole("group", { name: heading, exact: true });
  const synthetic = await answerOverview(page);
  const pull = (number) => ({
    ...{ number, title: "Change " + number, branch: "topic-" + number },
    url: "https://github.com/example/app/pull/" + number,
    ...{ baseRefName: "main", headRefOid: "b".repeat(40) },
    ...{ taskIds: ["123"], mine: true, unresolved: 0 },
    ...{ ci: "passed", review: "approved" },
    ...{ isCrossRepository: false, conflicts: false, mergeState: "allowed" },
  });
  const wideImage = { src: "/api/screenshots/wide", width: 800, height: 500 };
  const phoneImage = {
    ...{ src: "/api/screenshots/phone", width: 390, height: 844 },
  };
  const group = (number, more) => ({
    url: pull(number).url,
    commit: "a".repeat(40),
    outdated: false,
    takenAt: new Date().toISOString(),
    ...more,
  });
  synthetic.errors = {};
  synthetic.prs = [1, 2, 3, 4, 5].map(pull);
  synthetic.screenshots = [
    group(1, {
      outdated: true,
      pairs: [
        {
          ...{ title: "Home", size: "wide", after: wideImage },
          missing: "The page is new.",
        },
        {
          ...{ title: "Settings", size: "phone" },
          before: { ...phoneImage, src: "/api/screenshots/broken" },
          after: phoneImage,
        },
      ],
    }),
    group(2, {
      pairs: [],
      note: "The product did not start, so there are no images.",
    }),
    // Each file was refused.
    group(4, {
      pairs: [
        {
          ...{ title: "Home", size: "wide" },
          missing: "The image after the change is gone.",
        },
      ],
    }),
    group(5, {
      commit: "b".repeat(40),
      pairs: [
        { title: "Home", size: "wide", missing: "They were not taken." },
        {
          ...{ title: "Settings", size: "wide" },
          ...{ before: wideImage, after: wideImage },
        },
      ],
    }),
  ];
  await page.route("**/api/page/screenshot?*", (route) => {
    const id = new URL(route.request().url()).searchParams.get("id");
    const image = [wideImage, phoneImage].find((x) => x.src.endsWith("/" + id));
    if (!image) return route.fulfill({ status: 404, json: { error: "Proof" } });
    const { width, height } = image;
    return route.fulfill({
      contentType: "image/svg+xml",
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#7a9"/></svg>`,
    });
  });
  await page.route("**/api/page/merge-offer?**", (route) => {
    const asked = new URL(route.request().url()).searchParams.get("url");
    const {
      headRefOid: head,
      number,
      title,
      url,
    } = synthetic.prs.find((p) => p.url === asked);
    return route.fulfill({
      json: {
        ...{
          url,
          number,
          title,
          // A push that the lists do not have yet.
          head: number === 5 ? "c".repeat(40) : head,
          base: "main",
          commits: 1,
          files: 1,
          closes: [],
        },
        ...{ methods: ["squash"], preferred: "squash" },
        ...{ deletesBranch: true, unresolved: 0 },
      },
    });
  });
  await page.goto(base + "/");
  await tools.openTask("Synthetic task");
  await tools.openLine("Screens");

  // Each pull request has its name and its commit.
  await region.getByText("#1 · Commit aaaaaaa").waitFor();
  await region.getByText("#2 · Commit aaaaaaa").waitFor();
  assert.equal(await region.getByText("#3").count(), 0);
  assert.equal(await region.getByText(earlier).count(), 1);
  await region.getByText("The product did not start, so").waitFor();
  const missing = region.getByText(
    "No image before the change. The page is new.",
  );
  await missing.waitFor();
  const broken = region.getByText("This image did not load.");
  await broken.scrollIntoViewIfNeeded();
  await broken.waitFor();
  // Their places are as large as the images beside them.
  const height = async (at) => (await at.boundingBox()).height;
  const beside = (name) => region.getByRole("img", { name });
  for (const [hole, other] of [
    [missing, beside("After: Home, Wide screen")],
    [broken, beside("After: Settings, Phone")],
  ])
    assert(Math.abs((await height(hole)) - (await height(other))) <= 2);
  await views("states");
  await missing.scrollIntoViewIfNeeded();
  await views("states-top");

  // The full size says the same.
  await region
    .getByRole("button", { name: "After: Home, Wide screen" })
    .click();
  await dialog.getByText(earlier).waitFor();
  await focused(viewer.area);
  await page.keyboard.press("ArrowLeft");
  await dialog
    .getByText("No image before the change. The page is new.")
    .waitFor();
  await views("full-size-missing");
  await viewer.next.click();
  await dialog.getByText("This image did not load.").waitFor();
  await viewer.leaves();
  await button("Close").click();

  // Without images, nothing is said.
  await button("Pull requests").click();
  await map.locator(".pull").filter({ hasText: "Change 3" }).click();
  await dialog.getByText("Ready to merge", { exact: true }).waitFor();
  assert.equal(await dialog.getByText(heading).count(), 0);
  await dialog.getByRole("button", { name: /^Merge/ }).click();
  await button("Merge").and(page.locator(":enabled")).waitFor();
  assert.equal(await first.count(), 0);
  assert.equal(await dialog.getByRole("img").count(), 0);
  await button("Cancel").click();
  await button("Close").click();

  // Nor when no image could be used, but the panel says why.
  await map.locator(".pull").filter({ hasText: "Change 4" }).click();
  await region
    .getByText("The image after the change is gone.")
    .first()
    .waitFor();
  await dialog.getByRole("button", { name: /^Merge/ }).click();
  await button("Merge").and(page.locator(":enabled")).waitFor();
  assert.equal(await first.count(), 0);
  await button("Cancel").click();
  await button("Close").click();

  // The confirmation compares with the commit that it merges, and starts with a pair that
  // has an image.
  await map.locator(".pull").filter({ hasText: "Change 5" }).click();
  await region.getByText("Commit bbbbbbb").waitFor();
  assert.equal(await region.getByText(earlier).count(), 0);
  await dialog.getByRole("button", { name: /^Merge/ }).click();
  await first.getByText(earlier).waitFor();
  await first.getByText("Settings · Wide screen").waitFor();
  assert.equal(await first.getByRole("img").count(), 2);
  await button("Cancel").click();
  await button("Close").click();

  // The confirmation has the same warning as the panel.
  await map.locator(".pull").filter({ hasText: "Change 1" }).click();
  await region.getByText(earlier).waitFor();
  await dialog.getByRole("button", { name: /^Merge/ }).click();
  await first.getByText(earlier).waitFor();
  await first.getByText("No image before the change.").waitFor();
  await first.getByRole("button", { name: "See all 2 pairs" }).waitFor();
  await useTheme(page, "dark");
  await views("confirm-outdated");
});
